package app.howuliking;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.format.DateTimeParseException;
import java.util.List;
import java.util.UUID;

import app.howuliking.media.MediaService;
import app.howuliking.rounds.RoundSummaries;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.client.RestClient;

@Service
public class AccountDeletionService {
    private static final Logger log = LoggerFactory.getLogger(AccountDeletionService.class);
    private static final int CLEANUP_BATCH_SIZE = 10;

    private final JdbcClient jdbc;
    private final MediaService media;
    private final RoundSummaries summaries;
    private final Clock clock;
    private final RestClient authAdmin;
    private final TransactionTemplate transactions;

    AccountDeletionService(JdbcClient jdbc, MediaService media, RoundSummaries summaries, Clock clock, TransactionTemplate transactions,
            @Value("${rating.auth-admin-url}") String url, @Value("${rating.auth-admin-token}") String token,
            OutboundTimeouts timeouts) {
        this.jdbc = jdbc;
        this.media = media;
        this.summaries = summaries;
        this.clock = clock;
        this.transactions = transactions;
        if (url.isBlank()) {
            authAdmin = null;
            return;
        }
        var factory = new JdkClientHttpRequestFactory(java.net.http.HttpClient.newBuilder()
                .connectTimeout(Duration.ofMillis(timeouts.authAdminConnectMs())).build());
        factory.setReadTimeout(Duration.ofMillis(timeouts.authAdminReadMs()));
        var client = RestClient.builder().baseUrl(url).requestFactory(factory);
        if (!token.isBlank()) client.defaultHeaders(headers -> headers.setBearerAuth(token));
        authAdmin = client.build();
    }

    @Transactional
    public void delete(UUID account) {
        if (!hasFreshCode()) {
            throw new ApiFailure(HttpStatus.FORBIDDEN, "FRESH_CODE_REQUIRED", "Verify a new email code to delete your account.");
        }
        lockDeletion();
        scheduleDeletion(account, null);
    }

    @Transactional(propagation = Propagation.MANDATORY)
    void scheduleVerifiedDeletion(UUID account, UUID operator) {
        // Support an externally verified Kratos identity that has never used the
        // app. The tombstone supplies the local FK target for the same cleanup
        // and makes retries follow the normal deleted-account path.
        jdbc.sql("""
                insert into accounts(id, auth_subject, display_name)
                select :account, cast(:account as text), ''
                where not exists (select 1 from accounts where id = :account)
                on conflict do nothing
                """).param("account", account).update();
        scheduleDeletion(account, operator);
    }

    void lockDeletion() {
        // Concurrent deletions can touch the same rounds, group members and reports in opposite roles.
        jdbc.sql("select pg_advisory_xact_lock(81241, 1)").query((row, index) -> true).single();
    }

    private void scheduleDeletion(UUID account, UUID operator) {
        if (update("""
                update accounts set username = null, display_name = null, email = null, avatar_id = null,
                    avatar_url = null, accepted_terms_version = 0, accepted_terms_at = null,
                    deleted_at = now(), updated_at = now()
                where id = :account and deleted_at is null
                """, account) == 0) {
            return;
        }
        var affected = jdbc.sql("""
                select r.id, r.owner_id from rounds r join (
                    select id as round_id from rounds where owner_id = :account
                    union
                    select round_id from round_recipients where user_id = :account
                    union
                    select round_id from ballots where voter_id = :account
                ) affected on affected.round_id = r.id
                order by r.id for update of r
                """).param("account", account).query((rs, row) ->
                        new AffectedRound(rs.getObject("id", UUID.class), rs.getObject("owner_id", UUID.class))).list();
        update("delete from push_devices where user_id = :account", account);
        update("delete from activity_items where user_id = :account", account);
        update("""
                delete from activity_items a using rounds r
                where r.owner_id = :account and a.entity_id = r.id
                    and a.kind in ('ROUND_INVITE', 'FIRST_BALLOT', 'ALL_VOTES_IN', 'ROUND_CLOSED', 'ROUND_SENT', 'ROUND_REMINDER')
                """, account);
        update("""
                delete from activity_items a using friend_requests f
                where (f.sender_id = :account or f.recipient_id = :account) and a.entity_id = f.id
                    and a.kind in ('FRIEND_REQUEST', 'FRIEND_ACCEPTED')
                """, account);
        update("delete from rounds where owner_id = :account", account);
        update("delete from ballots where voter_id = :account", account);
        update("delete from round_recipients where user_id = :account", account);
        affected.stream().filter(round -> !round.ownerId().equals(account))
                .forEach(round -> summaries.refresh(round.id()));
        update("delete from friend_group_members where user_id = :account", account);
        update("delete from friend_groups where owner_id = :account", account);
        update("delete from friendships where user_id = :account or friend_id = :account", account);
        update("delete from friend_requests where sender_id = :account or recipient_id = :account", account);
        update("delete from friend_links where creator_id = :account or accepted_by = :account", account);
        update("delete from blocks where blocker_id = :account or blocked_id = :account", account);
        // Counter triggers and source-link cleanup also write editions owned by other people.
        // Match template deletion and consent withdrawal: editions first, in UUID order.
        jdbc.sql("""
                with owned as materialized (select id from templates where owner_id=:account),
                targets as (
                    select id from owned
                    union all select t.id from templates t join owned on owned.id=t.source_id
                    union all select template_id from template_ratings where account_id=:account
                    union all select template_id from template_favourites where account_id=:account
                    union all select c.template_id from template_use_contributions c join product_consent p using(audience_id)
                        where p.account_id=:account
                )
                select count(*) from (select t.id from templates t where t.id in (select id from targets)
                    order by t.id for no key update of t) locked
                """).param("account", account).query(Long.class).single();
        update("delete from template_ratings where account_id=:account", account);
        update("delete from template_favourites where account_id=:account", account);
        update("delete from template_saves where account_id=:account", account);
        update("delete from templates where owner_id = :account", account);
        update("delete from product_consent where account_id = :account", account);
        update("delete from mobile_diagnostics_consent where account_id = :account", account);
        update("delete from notification_preferences where user_id = :account", account);
        update("delete from account_action_budgets where account_id = :account", account);
        update("delete from media_upload_buckets where id = :account", account);
        update("""
                update media_uploads set status = 'CANCELLED', claim_id = null, payload = null
                where owner_id = :account and status in ('UPLOADING', 'PROCESSING')
                """, account);
        update("update reports set reporter_id = null, submission_key = null where reporter_id = :account", account);
        update("update report_review_access set moderator_id = null where moderator_id = :account", account);
        update("update moderation_text_rule_revisions set created_by = null where created_by = :account", account);
        update("update reports set resolved_by = null where resolved_by = :account", account);
        jdbc.sql("insert into account_deletions(account_id, requested_by) values (:account, :operator)")
                .param("account", account).param("operator", operator).update();
    }

    @Scheduled(fixedDelay = 30_000, initialDelay = 30_000)
    public void finishDeletion() {
        purgeDeletedUploadReceipts();
        for (int index = 0; index < CLEANUP_BATCH_SIZE; index++) {
            var attempt = UUID.randomUUID();
            var pending = jdbc.sql("""
                    with due as (
                        select account_id from account_deletions
                        where completed_at is null and next_attempt_at <= now()
                        order by next_attempt_at, created_at, account_id limit 1 for update skip locked
                    )
                    update account_deletions d set cleanup_claim = :attempt, next_attempt_at = now() + interval '5 minutes'
                    from due where d.account_id = due.account_id returning d.account_id
                    """).param("attempt", attempt).query(UUID.class).optional();
            if (pending.isEmpty()) return;
            UUID account = pending.get();
            try {
                log.info("Account deletion cleanup started (attemptId={})", attempt);
                removeExternalData(account);
                if (completeDeletion(account, attempt)) {
                    log.info("Account deletion cleanup completed (attemptId={})", attempt);
                }
            } catch (RuntimeException failure) {
                log.warn("Account deletion cleanup failed (attemptId={}, exception={})", attempt, failure.getClass().getSimpleName());
                jdbc.sql("""
                        update account_deletions set cleanup_claim = null, next_attempt_at = now() + interval '5 minutes'
                        where account_id = :account and cleanup_claim = :attempt
                        """).param("account", account).param("attempt", attempt).update();
            }
        }
    }

    void purgeDeletedUploadReceipts() {
        // Staging cleanup needs the object keys until both variants have been swept.
        jdbc.sql("""
                with swept as (
                    select m.id from media_uploads m join account_deletions d on d.account_id = m.owner_id
                    where m.staging_purge_at is null and m.status not in ('UPLOADING', 'PROCESSING')
                    limit 500 for update of m skip locked
                )
                delete from media_uploads m using swept where m.id = swept.id
                """).update();
    }

    private boolean completeDeletion(UUID account, UUID attempt) {
        return Boolean.TRUE.equals(transactions.execute(status -> {
            int completed = jdbc.sql("""
                    update account_deletions set completed_at = now(), cleanup_claim = null
                    where account_id = :account and cleanup_claim = :attempt
                    """).param("account", account).param("attempt", attempt).update();
            if (completed == 0) return false;
            update("delete from media_assets where owner_id = :account", account);
            return true;
        }));
    }

    private void removeExternalData(UUID account) {
        media.removeAccountObjects(account);
        if (authAdmin != null) {
            authAdmin.delete().uri("/admin/identities/{id}", account).retrieve()
                    .onStatus(status -> status.value() == 404, (request, response) -> {})
                    .toBodilessEntity();
        }
    }

    private int update(String sql, UUID account) {
        return jdbc.sql(sql).param("account", account).update();
    }

    private record AffectedRound(UUID id, UUID ownerId) {}

    private boolean hasFreshCode() {
        Object claim = CurrentAccount.jwt().getClaims().get("email_code_at");
        if (!(claim instanceof List<?> timestamps)) {
            return false;
        }
        Instant now = clock.instant();
        Instant earliest = now.minusSeconds(300);
        Instant latest = now.plusSeconds(30);
        for (Object entry : timestamps) {
            if (entry instanceof String timestamp) {
                try {
                    Instant verified = Instant.parse(timestamp);
                    if (!verified.isBefore(earliest) && !verified.isAfter(latest)) return true;
                } catch (DateTimeParseException ignored) {
                    // A malformed timestamp cannot authorize deletion.
                }
            }
        }
        return false;
    }
}
