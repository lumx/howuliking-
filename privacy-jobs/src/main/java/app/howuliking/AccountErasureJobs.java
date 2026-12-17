package app.howuliking;

import java.time.OffsetDateTime;
import java.util.UUID;

import app.howuliking.media.PrivacyMedia;
import app.howuliking.media.StagingCleanup;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;

@Component
class AccountErasureJobs {
    private static final Logger log = LoggerFactory.getLogger(AccountErasureJobs.class);
    private static final int CLEANUP_BATCH_SIZE = 10;

    private final JdbcClient jdbc;
    private final AccountDatabaseErasure database;
    private final PrivacyMedia media;
    private final StagingCleanup staging;
    private final IdentityAdmin authAdmin;
    private final PrivacyMail mail;
    private final String privacyPage;
    private final BetaTelemetry telemetry;

    AccountErasureJobs(JdbcClient jdbc, AccountDatabaseErasure database, PrivacyMedia media, StagingCleanup staging, IdentityAdmin authAdmin,
            PrivacyMail mail, BetaTelemetry telemetry, @Value("${rating.public-url}") String publicUrl) {
        this.jdbc = jdbc;
        this.database = database;
        this.media = media;
        this.staging = staging;
        this.authAdmin = authAdmin;
        this.mail = mail;
        this.privacyPage = publicUrl.replaceFirst("/+$", "") + "/privacy";
        this.telemetry = telemetry;
    }

    public void finishDeletion() {
        finishDatabaseErasure();
        for (int index = 0; index < CLEANUP_BATCH_SIZE; index++) {
            var attempt = UUID.randomUUID();
            var pending = jdbc.sql("""
                    with due as (
                        select account_id from account_deletions
                        where completed_at is null and not database_pending and next_attempt_at <= now()
                        order by next_attempt_at, created_at, account_id limit 1 for update skip locked
                    )
                    update account_deletions d set cleanup_claim = :attempt, next_attempt_at = now() + interval '5 minutes'
                    from due where d.account_id = due.account_id returning d.account_id
                    """).param("attempt", attempt).query(UUID.class).optional();
            if (pending.isEmpty()) return;
            UUID account = pending.get();
            try {
                log.info("Account deletion cleanup started (attemptId={})", attempt);
                staging.cleanDeleted(account);
                purgeDeletedUploadReceipts(account);
                if (!media.removeAccountObjectBatch(account, attempt) || !prepareIdentityDeletion(account, attempt)) {
                    defer(account, attempt, 30);
                    continue;
                }
                authAdmin.delete(account);
                if (completeDeletion(account, attempt)) {
                    telemetry.count("rating.privacy.jobs", "erasure_completed");
                    log.info("Account deletion cleanup completed (attemptId={})", attempt);
                }
            } catch (RuntimeException failure) {
                telemetry.count("rating.privacy.jobs", "erasure_failed");
                log.warn("Account deletion cleanup failed (attemptId={}, exception={})", attempt, failure.getClass().getSimpleName());
                defer(account, attempt, 300);
            }
        }
    }

    private void finishDatabaseErasure() {
        var claim = UUID.randomUUID();
        var pending = jdbc.sql("""
                with due as (
                    select account_id from account_deletions where database_pending and database_after<=now()
                    order by database_after, created_at, account_id limit 1 for update skip locked
                )
                update account_deletions d set cleanup_claim=:claim, database_after=now()+interval '5 minutes'
                from due where d.account_id=due.account_id returning d.account_id
                """).param("claim", claim).query(UUID.class).optional();
        if (pending.isEmpty()) return;
        try {
            if (database.erase(pending.get(), claim)) telemetry.count("rating.privacy.jobs", "erasure_database_completed");
        } catch (RuntimeException failure) {
            telemetry.count("rating.privacy.jobs", "erasure_database_failed");
            log.warn("Account database erasure deferred (attemptId={}, exception={})", claim, failure.getClass().getSimpleName());
        }
    }

    private void defer(UUID account, UUID attempt, int seconds) {
        jdbc.sql("""
                update account_deletions set cleanup_claim=null, next_attempt_at=now()+:seconds * interval '1 second'
                where account_id=:account and cleanup_claim=:attempt and next_attempt_at>now()
                """).param("account", account).param("attempt", attempt).param("seconds", seconds).update();
    }

    // Check ownership and both cleanup queues in one snapshot, even when email is disabled.
    boolean prepareIdentityDeletion(UUID account, UUID attempt) {
        var ticket = jdbc.sql("""
                select completion_email is not null
                from account_deletions where account_id=:account and cleanup_claim=:attempt and next_attempt_at>now()
                    and completed_at is null and not database_pending
                    and not exists (select from media_uploads where owner_id=:account)
                    and not exists (select from data_exports e join data_export_objects o on o.export_id=e.id
                        where e.account_id=:account)
                """).param("account", account).param("attempt", attempt).query(Boolean.class).optional();
        if (ticket.isEmpty()) return false;
        if (ticket.get() || !mail.configured()) return true;
        String recipient = authAdmin.verifiedEmail(account).orElse(null);
        // Persist before deleting the identity so a crash after the provider accepts the deletion can retry.
        return jdbc.sql("""
                update account_deletions set completion_email=:recipient
                where account_id=:account and cleanup_claim=:attempt and next_attempt_at>now()
                """).param("account", account).param("attempt", attempt)
                .param("recipient", recipient, java.sql.Types.VARCHAR).update() == 1;
    }

    void purgeExpiredFriendLinks() {
        // Independent limits keep a backlog of unused links from starving measured acceptances.
        jdbc.sql("""
                with expired as (
                    select token_hash from friend_links
                    where expires_at <= now() and (not collection_enabled or accepted_at is null)
                    order by expires_at, token_hash limit 250 for update skip locked
                ), measured as (
                    select token_hash from friend_links
                    where collection_enabled and accepted_at is not null
                      and accepted_at < now() - interval '90 days' and expires_at <= now()
                    order by accepted_at, token_hash limit 250 for update skip locked
                )
                delete from friend_links where token_hash in (
                    select token_hash from expired union all select token_hash from measured
                )
                """).update();
    }

    void purgeDeletedUploadReceipts() {
        purgeDeletedUploadReceipts(null);
    }

    private void purgeDeletedUploadReceipts(UUID account) {
        // Staging cleanup needs the object keys until both variants have been swept.
        jdbc.sql("""
                with swept as (
                    select m.id from media_uploads m join account_deletions d on d.account_id = m.owner_id
                    where m.staging_purge_at is null and m.status not in ('UPLOADING', 'PROCESSING')
                        and (:account::uuid is null or m.owner_id=:account)
                    limit 500 for update of m skip locked
                )
                delete from media_uploads m using swept where m.id = swept.id
                """).param("account", account, java.sql.Types.OTHER).update();
    }

    private boolean completeDeletion(UUID account, UUID attempt) {
        return jdbc.sql("""
                update account_deletions set completed_at=now(), cleanup_claim=null,
                    email_after=case when completion_email is not null then now() end
                where account_id=:account and cleanup_claim=:attempt and next_attempt_at>now()
                """).param("account", account).param("attempt", attempt).update() == 1;
    }

    void sendCompletionEmail() {
        var receipt = jdbc.sql("""
                with due as (
                    select account_id from account_deletions where completed_at is not null
                        and completion_email is not null and email_after<=now()
                    order by email_after, account_id limit 1 for update skip locked
                )
                update account_deletions d set
                    completion_email=case when completed_at>now()-interval '72 hours' then completion_email end,
                    email_after=case when completed_at>now()-interval '72 hours' then now()+interval '30 minutes' end
                from due where d.account_id=due.account_id returning d.account_id, d.completion_email, d.email_after
                """).query((row, index) -> new CompletionEmail(row.getObject("account_id", UUID.class),
                        row.getString("completion_email"), row.getObject("email_after", OffsetDateTime.class))).optional();
        if (receipt.isEmpty() || receipt.get().recipient() == null || !mail.configured()) return;
        var email = receipt.get();
        try {
            PrivacyEmailTemplate.DELETION_COMPLETE.send(mail, email.recipient(), privacyPage);
            telemetry.count("rating.privacy.jobs", "erasure_email_accepted");
            jdbc.sql("""
                    update account_deletions set completion_email=null, email_after=null, email_sent_at=now()
                    where account_id=:account and email_after=:claim
                    """).param("account", email.account()).param("claim", email.claim()).update();
        } catch (RuntimeException failure) {
            telemetry.count("rating.privacy.jobs", "erasure_email_failed");
            log.warn("Account deletion completion email deferred ({})", failure.getClass().getSimpleName());
        }
    }

    private record CompletionEmail(UUID account, String recipient, OffsetDateTime claim) {}
}
