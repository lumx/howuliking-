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
            @Value("${rating.auth-admin-url}") String url, @Value("${rating.auth-admin-token}") String token) {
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
                .connectTimeout(Duration.ofSeconds(5)).build());
        factory.setReadTimeout(Duration.ofSeconds(10));
        var client = RestClient.builder().baseUrl(url).requestFactory(factory);
        if (!token.isBlank()) client.defaultHeaders(headers -> headers.setBearerAuth(token));
        authAdmin = client.build();
    }

    @Transactional
    public void delete(UUID account) {
        if (!hasFreshCode()) {
            throw new ApiFailure(HttpStatus.FORBIDDEN, "FRESH_CODE_REQUIRED", "Verify a new email code to delete your account.");
        }
        scheduleDeletion(account, null);
    }

    @Transactional
    void deleteVerified(UUID account, UUID operator) {
        scheduleDeletion(account, operator);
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
        update("""
                delete from activity_items
                where user_id = :account
                    or (kind in ('ROUND_INVITE', 'FIRST_BALLOT', 'ROUND_CLOSED')
                        and entity_id in (select id from rounds where owner_id = :account))
                    or (kind in ('FRIEND_REQUEST', 'FRIEND_ACCEPTED')
                        and entity_id in (select id from friend_requests
                            where sender_id = :account or recipient_id = :account))
                """, account);
        var affected = jdbc.sql("""
                select r.id from rounds r where r.owner_id <> :account and (
                    exists (select 1 from round_recipients rr where rr.round_id = r.id and rr.user_id = :account)
                    or exists (select 1 from ballots b where b.round_id = r.id and b.voter_id = :account))
                order by r.id for update
                """).param("account", account).query(UUID.class).list();
        update("delete from rounds where owner_id = :account", account);
        update("delete from ballots where voter_id = :account", account);
        update("delete from round_recipients where user_id = :account", account);
        affected.forEach(summaries::refresh);
        update("delete from friend_group_members where user_id = :account", account);
        update("delete from friend_groups where owner_id = :account", account);
        update("delete from friendships where user_id = :account or friend_id = :account", account);
        update("delete from friend_requests where sender_id = :account or recipient_id = :account", account);
        update("delete from friend_links where creator_id = :account or accepted_by = :account", account);
        update("delete from blocks where blocker_id = :account or blocked_id = :account", account);
        update("delete from templates where owner_id = :account", account);
        update("delete from push_devices where user_id = :account", account);
        update("delete from notification_preferences where user_id = :account", account);
        update("delete from media_upload_buckets where id = :account", account);
        update("update reports set reporter_id = null where reporter_id = :account", account);
        update("update reports set resolved_by = null where resolved_by = :account", account);
        jdbc.sql("insert into account_deletions(account_id, requested_by) values (:account, :operator)")
                .param("account", account).param("operator", operator).update();
    }

    @Scheduled(fixedDelay = 30_000, initialDelay = 30_000)
    public void finishDeletion() {
        var pending = jdbc.sql("""
                select account_id from account_deletions where completed_at is null and next_attempt_at <= now()
                order by next_attempt_at, created_at, account_id limit :limit
                """).param("limit", CLEANUP_BATCH_SIZE).query(UUID.class).list();
        for (UUID account : pending) {
            var attempt = UUID.randomUUID();
            try {
                Boolean completed = transactions.execute(status -> {
                    var claimed = jdbc.sql("""
                            select account_id from account_deletions where account_id = :account
                                and completed_at is null and next_attempt_at <= now() for update skip locked
                            """).param("account", account).query(UUID.class).optional();
                    if (claimed.isEmpty()) return false;
                    log.info("Account deletion cleanup started (attemptId={})", attempt);
                    removeExternalData(account);
                    return true;
                });
                if (Boolean.TRUE.equals(completed)) {
                    log.info("Account deletion cleanup completed (attemptId={})", attempt);
                }
            } catch (RuntimeException failure) {
                log.warn("Account deletion cleanup failed (attemptId={}, exception={})", attempt, failure.getClass().getSimpleName());
                update("""
                        update account_deletions set next_attempt_at = now() + interval '5 minutes'
                        where account_id = :account and completed_at is null and next_attempt_at <= now()
                        """, account);
            }
        }
    }

    private void removeExternalData(UUID account) {
        media.removeAccountObjects(account);
        if (authAdmin != null) {
            authAdmin.delete().uri("/admin/identities/{id}", account).retrieve()
                    .onStatus(status -> status.value() == 404, (request, response) -> {})
                    .toBodilessEntity();
        }
        update("delete from media_assets where owner_id = :account", account);
        update("update account_deletions set completed_at = now() where account_id = :account", account);
    }

    private int update(String sql, UUID account) {
        return jdbc.sql(sql).param("account", account).update();
    }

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
