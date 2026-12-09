package app.howuliking;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.NoSuchFileException;
import java.nio.file.Path;
import java.security.SecureRandom;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.Base64;
import java.util.Optional;
import java.util.UUID;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;
import software.amazon.awssdk.core.sync.RequestBody;
import software.amazon.awssdk.services.s3.S3Client;

@Component
class DataExportJobs {
    private static final Logger log = LoggerFactory.getLogger(DataExportJobs.class);
    private static final SecureRandom RANDOM = new SecureRandom();
    private static final String ZIP = "application/zip";
    private static final String TEMP_PREFIX = "howuliking-data-export-";
    private static final Duration BUILD_LEASE = Duration.ofMinutes(10);
    private static final int MAX_BUILD_ATTEMPTS = 3;
    private static final int OBJECT_CLEANUP_BATCH_SIZE = 2;

    private final JdbcClient jdbc;
    private final TransactionTemplate transactions;
    private final PrivacyRequests requests;
    private final DataExportArchive archive;
    private final S3Client storage;
    private final Clock clock;
    private final IdentityAdmin identityAdmin;
    private final PrivacyMail mail;
    private final BetaTelemetry telemetry;
    private final long uploadWindowMs;
    private final String bucket;
    private final String downloadPage;

    DataExportJobs(JdbcClient jdbc, TransactionTemplate transactions, PrivacyRequests requests, DataExportArchive archive,
            S3Client storage, Clock clock, IdentityAdmin identityAdmin, PrivacyMail mail, BetaTelemetry telemetry,
            OutboundTimeouts timeouts, @Value("${rating.data-export-bucket}") String bucket,
            @Value("${rating.storage-bucket}") String photoBucket, @Value("${rating.public-url}") String publicUrl) {
        this.jdbc = jdbc;
        this.transactions = transactions;
        this.requests = requests;
        this.archive = archive;
        this.storage = storage;
        this.clock = clock;
        this.identityAdmin = identityAdmin;
        this.mail = mail;
        this.telemetry = telemetry;
        this.uploadWindowMs = Math.max(30_000L, timeouts.storageCallMs() + 10_000L);
        this.bucket = PrivacyRequests.exportBucket(bucket, photoBucket);
        this.downloadPage = publicUrl.replaceFirst("/+$", "") + "/data-download";
    }

    private boolean enabled() {
        return !bucket.isEmpty() && mail.configured() && identityAdmin.configured();
    }

    private void purgeSoon(UUID object) {
        jdbc.sql("update data_export_objects set purge_at=now() where id=:object").param("object", object).update();
    }

    Optional<Build> claimBuild() {
        if (bucket.isEmpty()) return Optional.empty();
        UUID object = UUID.randomUUID();
        return jdbc.sql("""
                with slot as (
                    select singleton from data_export_build_slot where available_at<=now() for update skip locked
                ), due as (
                    select e.id from data_exports e join accounts a on a.id=e.account_id
                    where e.state='QUEUED' and e.build_after<=now() and e.build_attempts<:maxAttempts
                        and e.requested_at>now()-interval '72 hours' and exists (select 1 from slot)
                        and a.deleted_at is null and a.suspended_at is null
                        and not exists (select 1 from data_export_objects o where o.export_id=e.id)
                    order by e.build_after, e.requested_at, e.id limit 1 for update of e skip locked
                ), claimed as (
                    update data_exports e set object_id=:object, build_after=now()+:lease * interval '1 second',
                        build_attempts=e.build_attempts+1
                    from due where e.id=due.id returning e.id, e.account_id, e.recipient_email, e.build_attempts
                ), objects as (
                    insert into data_export_objects(id, export_id, purge_at)
                    select :object, id, now()+:lease * interval '1 second' from claimed
                ), leased as (
                    update data_export_build_slot set lease_id=:object, available_at=now()+:lease * interval '1 second'
                    where singleton and exists (select 1 from claimed)
                )
                select * from claimed
                """).param("object", object).param("lease", BUILD_LEASE.toSeconds())
                .param("maxAttempts", MAX_BUILD_ATTEMPTS).query((r, n) -> new Build(
                        r.getObject("id", UUID.class), new PrivacyRequests.ExportRequest(
                                r.getObject("account_id", UUID.class), r.getString("recipient_email")),
                        r.getInt("build_attempts"), object)).optional();
    }

    void buildNext() {
        var job = claimBuild();
        if (job.isEmpty()) return;
        var build = job.get();
        UUID object = build.object();
        boolean uploadInDoubt = false;
        try {
            var snapshot = archive.snapshot(build.request().account(), build.request().verifiedEmail());
            var file = Files.createTempFile(TEMP_PREFIX, ".zip");
            try {
                archive.write(snapshot, file);
                boolean current = jdbc.sql("""
                        select exists (select 1 from data_exports where id=:id and state='QUEUED'
                            and object_id=:object and build_after>now()+:window * interval '1 millisecond')
                        """).param("id", build.id()).param("object", object)
                        .param("window", uploadWindowMs).query(Boolean.class).single();
                if (!current) {
                    purgeSoon(object);
                    return;
                }
                uploadInDoubt = true;
                storage.putObject(put -> put.bucket(bucket).key(PrivacyRequests.archiveKey(object)).contentType(ZIP), RequestBody.fromFile(file));
                uploadInDoubt = false;
                boolean published = Boolean.TRUE.equals(transactions.execute(ignored -> {
                    var expiry = jdbc.sql("""
                            update data_exports e set state='REVIEW', expires_at=now() + interval '72 hours', recipient_email=null
                            from accounts a where e.id=:id and e.object_id=:object and a.id=e.account_id
                                and e.state='QUEUED' and e.build_after>now() and a.deleted_at is null and a.suspended_at is null
                            returning e.expires_at
                            """).param("id", build.id()).param("object", object).query(OffsetDateTime.class).optional();
                    if (expiry.isPresent()) requests.setPurgeTime(object, expiry.get());
                    else purgeSoon(object);
                    return expiry.isPresent();
                }));
                if (published) telemetry.count("rating.privacy.jobs", "archive_ready");
            } finally {
                Files.deleteIfExists(file);
            }
        } catch (IOException | RuntimeException failure) {
            String next = failure instanceof DataExportArchive.NeedsSupport ? "CONTACT_SUPPORT"
                    : build.attempt() >= MAX_BUILD_ATTEMPTS ? "EXPIRED" : "QUEUED";
            log.warn("Data export generation deferred ({})", failure.getClass().getSimpleName());
            telemetry.count("rating.privacy.jobs", failure instanceof DataExportArchive.NeedsSupport
                    ? "archive_support" : "archive_failed");
            // A timed-out PUT can still commit remotely. Keep its cleanup due at lease expiry.
            boolean purgeImmediately = !uploadInDoubt;
            transactions.executeWithoutResult(ignored -> {
                jdbc.sql("""
                        update data_exports set state=:state, object_id=null, build_after=now()+interval '5 minutes',
                            expires_at=case when :state='EXPIRED' then now() end,
                            recipient_email=case when :state='QUEUED' then recipient_email end
                        where id=:id and object_id=:object and state='QUEUED'
                        """).param("id", build.id()).param("object", object).param("state", next).update();
                if (purgeImmediately) {
                    jdbc.sql("""
                            update data_export_objects o set purge_at=now() where id=:object and not exists (
                                select 1 from data_exports e where e.object_id=o.id and e.state in ('REVIEW','READY'))
                            """).param("object", object).update();
                }
            });
        } finally {
            jdbc.sql("""
                    update data_export_build_slot set lease_id=null, available_at=now()+interval '1 minute'
                    where singleton and lease_id=:object
                    """).param("object", object).update();
        }
    }

    void sendNextEmail() {
        if (!enabled()) return;
        claimReadyEmail().ifPresent(this::sendClaimedEmail);
    }

    Optional<ReadyEmail> claimReadyEmail() {
        return jdbc.sql("""
                with due as (
                    select e.id from data_exports e join accounts a on a.id=e.account_id
                    where e.state='READY' and e.expires_at>now() and e.email_after<=now() and e.email_sent_at is null
                        and a.deleted_at is null and a.suspended_at is null
                    order by e.email_after, e.id limit 1 for update of e skip locked
                )
                update data_exports e set email_after=now()+interval '5 minutes'
                from due where e.id=due.id returning e.id, e.account_id, e.email_after
                """).query((r, n) -> new ReadyEmail(r.getObject("id", UUID.class),
                        r.getObject("account_id", UUID.class), r.getObject("email_after", OffsetDateTime.class))).optional();
    }

    void sendClaimedEmail(ReadyEmail ready) {
        try {
            var recipient = identityAdmin.verifiedEmail(ready.owner());
            if (recipient.isEmpty()) return;
            byte[] secret = new byte[32];
            RANDOM.nextBytes(secret);
            String token = Base64.getUrlEncoder().withoutPadding().encodeToString(secret);
            int issued = jdbc.sql("""
                    update data_exports e set download_token_hash=:hash
                    from accounts a where e.id=:id and e.account_id=a.id and e.state='READY'
                        and e.expires_at>now() and e.email_after=:claim and e.email_after>now()
                        and e.email_sent_at is null and a.deleted_at is null and a.suspended_at is null
                    """).param("id", ready.id()).param("claim", ready.claim()).param("hash", PrivacyRequests.tokenHash(token)).update();
            if (issued == 0) return;
            mail.send(recipient.get(), "Your how u liking? data download is ready",
                    "Your requested data archive is ready. Open this link and sign in to the account that requested it. "
                    + "The download is available for 72 hours after approval.\n\n"
                    + downloadPage + "?request=" + ready.id() + "#" + token
                    + "\n\nIf you need help with your request, contact privacy support from the app or the privacy page.");
            telemetry.count("rating.privacy.jobs", "export_email_accepted");
            jdbc.sql("""
                    update data_exports set email_sent_at=now(), email_after=null
                    where id=:id and state='READY' and email_after=:claim
                    """).param("id", ready.id()).param("claim", ready.claim()).update();
        } catch (RuntimeException failure) {
            telemetry.count("rating.privacy.jobs", "export_email_failed");
            log.warn("Data export email deferred ({})", failure.getClass().getSimpleName());
        }
    }

    void reapTemporaryArchives() {
        try {
            reapTemporaryArchives(Path.of(System.getProperty("java.io.tmpdir")), clock.instant());
        } catch (IOException failure) {
            log.warn("Data export temporary cleanup deferred ({})", failure.getClass().getSimpleName());
        }
    }

    static void reapTemporaryArchives(Path directory, Instant now) throws IOException {
        // A build cannot publish once its ten-minute lease expires.
        Instant cutoff = now.minus(BUILD_LEASE);
        try (var files = Files.newDirectoryStream(directory, TEMP_PREFIX + "*.zip")) {
            for (var file : files) {
                try {
                    if (Files.isRegularFile(file, LinkOption.NOFOLLOW_LINKS)
                            && Files.getLastModifiedTime(file, LinkOption.NOFOLLOW_LINKS).toInstant().isBefore(cutoff)) {
                        Files.deleteIfExists(file);
                    }
                } catch (NoSuchFileException alreadyRemoved) {
                    // Another process finished cleanup after the directory was listed.
                }
            }
        }
    }

    void cleanExpired() {
        if (bucket.isEmpty()) return;
        jdbc.sql("""
                with due as (
                    select id from data_exports where state='QUEUED' and build_after<=now() and
                        (build_attempts>=:maxAttempts or requested_at<=now()-interval '72 hours')
                    order by build_after, requested_at, id limit 50 for update skip locked
                )
                update data_exports e set state='EXPIRED', expires_at=now(), recipient_email=null
                from due where e.id=due.id
                """).param("maxAttempts", MAX_BUILD_ATTEMPTS).update();
        jdbc.sql("""
                with due as (
                    select id from data_exports where state in ('REVIEW','READY') and expires_at<=now()
                    order by expires_at, id limit 50 for update skip locked
                )
                update data_exports e set state=case when e.state='READY' then 'EXPIRED' else 'CONTACT_SUPPORT' end,
                    recipient_email=null, email_after=null, download_token_hash=null
                from due where e.id=due.id
                """).update();
        var due = jdbc.sql("""
                with due as (
                    select id from data_export_objects where purge_at<=now() and retry_at<=now()
                    order by purge_at, id limit :batchSize for update skip locked
                )
                update data_export_objects o set retry_at=now()+interval '5 minutes'
                from due where o.id=due.id returning o.id, o.retry_at
                """).param("batchSize", OBJECT_CLEANUP_BATCH_SIZE)
                .query((row, index) -> new ObjectCleanup(row.getObject("id", UUID.class),
                        row.getObject("retry_at", OffsetDateTime.class))).list();
        var removed = new ArrayList<UUID>(due.size());
        for (var object : due) {
            try {
                storage.deleteObject(delete -> delete.bucket(bucket).key(PrivacyRequests.archiveKey(object.id())));
                removed.add(object.id());
            } catch (RuntimeException failure) {
                telemetry.count("rating.privacy.jobs", "archive_cleanup_failed");
                log.warn("Data export storage cleanup deferred ({})", failure.getClass().getSimpleName());
            }
        }
        if (!removed.isEmpty()) {
            jdbc.sql("delete from data_export_objects where id in (:removed) and retry_at=:claim")
                    .param("removed", removed).param("claim", due.getFirst().claim()).update();
        }
        jdbc.sql("""
                with due as (
                    select e.id from data_exports e where (e.state='REVOKED'
                        or (e.state='EXPIRED' and e.expires_at<now()-interval '30 days')
                        or (e.state='CONTACT_SUPPORT' and e.requested_at<now()-interval '30 days'))
                        and not exists (select 1 from data_export_objects o where o.export_id=e.id)
                    limit 50 for update skip locked
                )
                delete from data_exports e using due where e.id=due.id
                """).update();
    }

    record Build(UUID id, PrivacyRequests.ExportRequest request, int attempt, UUID object) {}
    record ReadyEmail(UUID id, UUID owner, OffsetDateTime claim) {}
    private record ObjectCleanup(UUID id, OffsetDateTime claim) {}
}
