package app.howuliking;

import java.io.FilterInputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.NoSuchFileException;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.Base64;
import java.util.HexFormat;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Semaphore;
import java.util.regex.Pattern;

import app.howuliking.generated.model.DataExportReview.DecisionEnum;
import app.howuliking.generated.model.DataExportStatus;
import app.howuliking.generated.model.DataExportStatus.StateEnum;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.io.InputStreamResource;
import org.springframework.core.io.Resource;
import org.springframework.http.CacheControl;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.mail.SimpleMailMessage;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.context.request.RequestAttributes;
import org.springframework.web.context.request.RequestContextHolder;
import software.amazon.awssdk.core.exception.SdkException;
import software.amazon.awssdk.core.sync.RequestBody;
import software.amazon.awssdk.services.s3.S3Client;

@Service
class DataExports {
    private static final Logger log = LoggerFactory.getLogger(DataExports.class);
    private static final String ZIP = "application/zip";
    private static final SecureRandom RANDOM = new SecureRandom();
    private static final Pattern DOWNLOAD_TOKEN = Pattern.compile("[A-Za-z0-9_-]{43}");
    private static final String FILE_NAME = "how-u-liking-data.zip";
    private static final String TEMP_PREFIX = "howuliking-data-export-";
    private static final Duration BUILD_LEASE = Duration.ofMinutes(10);
    private static final CacheControl PRIVATE = CacheControl.noStore().cachePrivate();

    private final JdbcClient jdbc;
    private final TransactionTemplate transactions;
    private final DataExportArchive archive;
    private final S3Client storage;
    private final Clock clock;
    private final IdentityAdmin identityAdmin;
    private final JavaMailSender mail;
    private final String bucket;
    private final String from;
    private final String downloadPage;
    private final Semaphore transfers = new Semaphore(2);
    private final Set<UUID> transferring = ConcurrentHashMap.newKeySet();

    DataExports(JdbcClient jdbc, TransactionTemplate transactions, DataExportArchive archive, S3Client storage,
            Clock clock, IdentityAdmin identityAdmin, ObjectProvider<JavaMailSender> mail,
            @Value("${rating.data-export-bucket}") String bucket, @Value("${rating.storage-bucket}") String photoBucket,
            @Value("${rating.data-export-from}") String from, @Value("${rating.public-url}") String publicUrl) {
        this.jdbc = jdbc;
        this.transactions = transactions;
        this.archive = archive;
        this.storage = storage;
        this.clock = clock;
        this.identityAdmin = identityAdmin;
        this.mail = mail.getIfAvailable();
        this.bucket = bucket.strip();
        if (!this.bucket.isEmpty() && this.bucket.equals(photoBucket)) {
            throw new IllegalArgumentException("Data exports require a distinct storage bucket.");
        }
        this.from = from.strip();
        this.downloadPage = publicUrl.replaceFirst("/+$", "") + "/data-download";
    }

    private boolean enabled() {
        return !bucket.isEmpty() && !from.isEmpty() && mail != null && identityAdmin.configured();
    }

    DataExportStatus latest(UUID owner) {
        if (!enabled()) return new DataExportStatus(StateEnum.UNAVAILABLE);
        var current = jdbc.sql("""
                select id, requested_at, expires_at, case
                    when state='READY' and expires_at<=now() then 'EXPIRED'
                    when state='REVIEW' and expires_at<=now() then 'CONTACT_SUPPORT'
                    when state in ('QUEUED','REVIEW') then 'PREPARING'
                    else state end as status
                from data_exports where account_id=:owner and state<>'REVOKED'
                order by requested_at desc, id desc limit 1
                """).param("owner", owner).query((r, n) -> new DataExportStatus(StateEnum.fromValue(r.getString("status")))
                .id(r.getObject("id", UUID.class)).requestedAt(r.getObject("requested_at", OffsetDateTime.class))
                .expiresAt("READY".equals(r.getString("status")) ? r.getObject("expires_at", OffsetDateTime.class) : null))
                .optional().orElseGet(() -> new DataExportStatus(StateEnum.NONE));
        if (current.getState() == StateEnum.EXPIRED) {
            jdbc.sql("""
                    select requested_at + interval '168 hours' from data_exports
                    where account_id=:owner and state<>'REVOKED' and requested_at > now() - interval '168 hours'
                    order by requested_at desc, id desc offset 1 limit 1
                    """).param("owner", owner).query(OffsetDateTime.class).optional().ifPresent(current::setNextRequestAt);
        }
        return current;
    }

    @Transactional
    public DataExportStatus request(UUID owner) {
        if (!enabled()) throw new ApiFailure(HttpStatus.SERVICE_UNAVAILABLE, "EXPORT_DISABLED", "Contact support to request your data.");
        String email = CurrentAccount.jwt().getClaimAsString("email");
        if (!CurrentAccount.hasFreshEmailCode(clock.instant()) || email == null || email.isBlank()) {
            throw new ApiFailure(HttpStatus.FORBIDDEN, "FRESH_CODE_REQUIRED", "Verify a new email code to request your data.");
        }
        jdbc.sql("""
                select id from accounts where id=:owner and deleted_at is null and suspended_at is null for update
                """).param("owner", owner).query(UUID.class).optional().orElseThrow(DataExports::missing);
        DataExportStatus current = latest(owner);
        if (current.getState() == StateEnum.READY || current.getState() == StateEnum.PREPARING
                || current.getState() == StateEnum.CONTACT_SUPPORT) return current;
        if (current.getNextRequestAt() != null) {
            Duration remaining = Duration.between(clock.instant(), current.getNextRequestAt().toInstant());
            HttpHeaders headers = new HttpHeaders();
            headers.set(HttpHeaders.RETRY_AFTER, Long.toString(Math.max(1, remaining.toSeconds() + 1)));
            throw new ApiFailure(HttpStatus.TOO_MANY_REQUESTS, "DATA_EXPORT_LIMIT",
                    "You’ve reached the self-service download limit. Contact support if you need your data sooner.", headers);
        }
        jdbc.sql("""
                update data_exports set state='EXPIRED', recipient_email=null, email_after=null, download_token_hash=null
                where account_id=:owner and state='READY' and expires_at<=now()
                """).param("owner", owner).update();
        jdbc.sql("insert into data_exports (account_id, state, recipient_email) values (:owner, 'QUEUED', :email)")
                .param("owner", owner).param("email", email).update();
        return latest(owner);
    }

    List<DataExportStatus> reviewQueue(boolean referrals) {
        if (!enabled()) return List.of();
        return jdbc.sql("""
                select e.id, e.requested_at from data_exports e join accounts a on a.id=e.account_id
                where e.state=:state and (:referrals or e.expires_at>now())
                    and a.deleted_at is null and a.suspended_at is null
                order by e.requested_at, e.id limit 100
                """).param("state", referrals ? "CONTACT_SUPPORT" : "REVIEW").param("referrals", referrals)
                .query((r, n) -> new DataExportStatus(referrals ? StateEnum.CONTACT_SUPPORT : StateEnum.PREPARING)
                .id(r.getObject("id", UUID.class)).requestedAt(r.getObject("requested_at", OffsetDateTime.class))).list();
    }

    ResponseEntity<Resource> download(UUID id, UUID viewer, String token) {
        if (token == null || !DOWNLOAD_TOKEN.matcher(token).matches()) throw missing();
        return download(id, viewer, tokenHash(token), false);
    }

    ResponseEntity<Resource> downloadForReview(UUID id, UUID viewer) {
        return download(id, viewer, null, true);
    }

    private ResponseEntity<Resource> download(UUID id, UUID viewer, String tokenHash, boolean forReview) {
        if (!enabled()) throw missing();
        UUID object = availableObject(id, viewer, tokenHash, forReview);
        if (!transferring.add(viewer)) throw transfersBusy();
        if (!transfers.tryAcquire()) {
            transferring.remove(viewer);
            throw transfersBusy();
        }
        boolean handedOff = false;
        try {
            var stream = storage.getObject(get -> get.bucket(bucket).key(key(object)));
            try {
                if (!object.equals(availableObject(id, viewer, tokenHash, forReview))) throw missing();
                ResponseEntity<Resource> attachment = ResponseEntity.ok().cacheControl(PRIVATE)
                        .header(HttpHeaders.CONTENT_DISPOSITION, ContentDisposition.attachment().filename(FILE_NAME).build().toString())
                        .header("X-Accel-Buffering", "no")
                        .contentType(MediaType.parseMediaType(ZIP)).contentLength(stream.response().contentLength())
                        .body(new InputStreamResource(new FilterInputStream(stream) {
                            // Request completion owns the stream, including when writing the response fails.
                            @Override public void close() {}
                        }));
                RequestContextHolder.currentRequestAttributes().registerDestructionCallback("dataExportTransfer", () -> {
                    try {
                        stream.abort();
                    } finally {
                        releaseTransfer(viewer);
                    }
                }, RequestAttributes.SCOPE_REQUEST);
                handedOff = true;
                return attachment;
            } finally {
                if (!handedOff) stream.abort();
            }
        } catch (SdkException failure) {
            log.warn("Data export download unavailable ({})", failure.getClass().getSimpleName());
            throw new ApiFailure(HttpStatus.SERVICE_UNAVAILABLE, "EXPORT_STORAGE_UNAVAILABLE", "Try downloading again later.");
        } finally {
            if (!handedOff) releaseTransfer(viewer);
        }
    }

    private void releaseTransfer(UUID viewer) {
        transferring.remove(viewer);
        transfers.release();
    }

    private static ApiFailure transfersBusy() {
        HttpHeaders headers = new HttpHeaders();
        headers.set(HttpHeaders.RETRY_AFTER, "5");
        return new ApiFailure(HttpStatus.TOO_MANY_REQUESTS, "DATA_EXPORT_TRANSFERS_BUSY",
                "Downloads are busy. Try again in a few seconds.", headers);
    }

    private UUID availableObject(UUID id, UUID viewer, String tokenHash, boolean forReview) {
        return jdbc.sql("""
                select e.object_id from data_exports e join accounts a on a.id=e.account_id
                where e.id=:id and e.expires_at>now() and a.deleted_at is null and a.suspended_at is null
                    and ((:review and e.state='REVIEW' and exists (
                        select 1 from accounts where id=:viewer and deleted_at is null and suspended_at is null))
                    or (not :review and e.account_id=:viewer and e.state='READY' and e.download_token_hash=:tokenHash))
                """).param("id", id).param("review", forReview).param("viewer", viewer).param("tokenHash", tokenHash, java.sql.Types.VARCHAR)
                .query(UUID.class).optional().orElseThrow(DataExports::missing);
    }

    @Transactional
    public void review(UUID id, UUID reviewer, DecisionEnum decision) {
        if (!enabled()) throw missing();
        if (decision == DecisionEnum.ALLOW_RETRY) {
            allowRetry(id, reviewer);
            return;
        }
        boolean approve = decision == DecisionEnum.APPROVE;
        var job = jdbc.sql("""
                update data_exports e set state=:state, reviewed_by=:reviewer, reviewed_at=now(),
                    expires_at=case when :approve then now() + interval '72 hours' else now() end,
                    email_after=case when :approve then now() end
                from accounts a where e.id=:id and e.account_id=a.id and e.state='REVIEW' and e.expires_at>now()
                    and a.deleted_at is null and a.suspended_at is null
                returning e.account_id, e.object_id, e.expires_at
                """).param("id", id).param("reviewer", reviewer).param("approve", approve)
                .param("state", approve ? "READY" : "CONTACT_SUPPORT").query((r, n) ->
                        new Publication(r.getObject("account_id", UUID.class), r.getObject("object_id", UUID.class),
                                r.getObject("expires_at", OffsetDateTime.class))).optional();
        if (job.isEmpty()) {
            boolean replay = jdbc.sql("""
                    select exists(select 1 from data_exports where id=:id and state=:state and reviewed_at is not null)
                    """).param("id", id).param("state", approve ? "READY" : "CONTACT_SUPPORT").query(Boolean.class).single();
            if (replay) return;
            throw missing();
        }
        var published = job.get();
        setPurgeTime(published.object(), published.expires());
        if (approve) {
            // Account service messages belong in Activity independently of the push pipeline.
            jdbc.sql("""
                    insert into activity_items(user_id, kind, entity_id)
                    values (:owner, 'DATA_EXPORT_READY', :id) on conflict do nothing
                    """).param("owner", published.owner()).param("id", id).update();
        }
    }

    private void allowRetry(UUID id, UUID reviewer) {
        int updated = jdbc.sql("""
                update data_exports e set state='EXPIRED', expires_at=now(), retry_allowed_by=:reviewer, retry_allowed_at=now()
                from accounts a where e.id=:id and e.account_id=a.id and e.state='CONTACT_SUPPORT'
                    and a.deleted_at is null and a.suspended_at is null
                """).param("id", id).param("reviewer", reviewer).update();
        if (updated != 0) return;
        boolean replay = jdbc.sql("""
                select exists(select 1 from data_exports where id=:id and state='EXPIRED' and retry_allowed_at is not null)
                """).param("id", id).query(Boolean.class).single();
        if (!replay) throw missing();
    }

    void revoke(UUID owner) {
        jdbc.sql("select id from data_exports where account_id=:owner for update")
                .param("owner", owner).query(UUID.class).list();
        jdbc.sql("""
                update data_export_objects o set purge_at=now(), retry_at=now()
                from data_exports e where o.export_id=e.id and e.account_id=:owner and e.object_id=o.id
                    and e.state<>'QUEUED'
                """).param("owner", owner).update();
        jdbc.sql("""
                update data_exports set state='REVOKED', recipient_email=null, email_after=null, download_token_hash=null
                where account_id=:owner
                """).param("owner", owner).update();
    }

    @Scheduled(scheduler = "dataExportScheduler", fixedDelayString = "${rating.data-export-build-poll-ms:60000}",
            initialDelayString = "${rating.data-export-build-poll-ms:60000}")
    void buildNext() {
        if (!enabled()) return;
        UUID object = UUID.randomUUID();
        var job = jdbc.sql("""
                with slot as (
                    select singleton from data_export_build_slot where available_at<=now() for update skip locked
                ), due as (
                    select e.id from data_exports e join accounts a on a.id=e.account_id
                    where e.state='QUEUED' and e.build_after<=now() and e.build_attempts<3
                        and e.requested_at>now()-interval '72 hours' and exists (select 1 from slot)
                        and a.deleted_at is null and a.suspended_at is null
                    order by e.requested_at, e.id limit 1 for update of e skip locked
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
                """).param("object", object).param("lease", BUILD_LEASE.toSeconds()).query((r, n) -> new Build(
                        r.getObject("id", UUID.class), r.getObject("account_id", UUID.class), r.getString("recipient_email"),
                        r.getInt("build_attempts"))).optional();
        if (job.isEmpty()) return;
        var build = job.get();
        try {
            var snapshot = archive.snapshot(build.owner(), build.email());
            var file = Files.createTempFile(TEMP_PREFIX, ".zip");
            try {
                archive.write(build.owner(), snapshot, file);
                boolean current = jdbc.sql("""
                        select exists (select 1 from data_exports where id=:id and state='QUEUED'
                            and object_id=:object and build_after>now()+interval '30 seconds')
                        """).param("id", build.id()).param("object", object).query(Boolean.class).single();
                if (!current) return;
                storage.putObject(put -> put.bucket(bucket).key(key(object)).contentType(ZIP), RequestBody.fromFile(file));
                transactions.executeWithoutResult(ignored -> {
                    var expiry = jdbc.sql("""
                            update data_exports e set state='REVIEW', expires_at=now() + interval '72 hours', recipient_email=null
                            from accounts a where e.id=:id and e.object_id=:object and a.id=e.account_id
                                and e.state='QUEUED' and e.build_after>now() and a.deleted_at is null and a.suspended_at is null
                            returning e.expires_at
                            """).param("id", build.id()).param("object", object).query(OffsetDateTime.class).optional();
                    if (expiry.isPresent()) setPurgeTime(object, expiry.get());
                    else purgeSoon(object);
                });
            } finally {
                Files.deleteIfExists(file);
            }
        } catch (IOException | RuntimeException failure) {
            String next = failure instanceof DataExportArchive.NeedsSupport ? "CONTACT_SUPPORT"
                    : build.attempts() >= 3 ? "EXPIRED" : "QUEUED";
            log.warn("Data export generation deferred ({})", failure.getClass().getSimpleName());
            transactions.executeWithoutResult(ignored -> {
                jdbc.sql("""
                        update data_exports set state=:state, object_id=null, build_after=now()+interval '5 minutes',
                            expires_at=case when :state='EXPIRED' then now() end,
                            recipient_email=case when :state='QUEUED' then recipient_email end
                        where id=:id and object_id=:object and state='QUEUED'
                        """).param("id", build.id()).param("object", object).param("state", next).update();
                jdbc.sql("""
                        update data_export_objects o set purge_at=now() where id=:object and not exists (
                            select 1 from data_exports e where e.object_id=o.id and e.state in ('REVIEW','READY'))
                        """).param("object", object).update();
            });
        } finally {
            jdbc.sql("""
                    update data_export_build_slot set lease_id=null, available_at=now()+interval '1 minute'
                    where singleton and lease_id=:object
                    """).param("object", object).update();
        }
    }

    @Scheduled(scheduler = "dataExportScheduler", fixedDelayString = "${rating.data-export-poll-ms:15000}",
            initialDelayString = "${rating.data-export-poll-ms:15000}")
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
            var message = new SimpleMailMessage();
            message.setFrom(from);
            message.setTo(recipient.get());
            message.setSubject("Your data download is ready");
            message.setText("Open this link and sign in to how u liking? to view the expiry date and download your data.\n\n"
                    + downloadPage + "?request=" + ready.id() + "#" + token);
            int issued = jdbc.sql("""
                    update data_exports e set download_token_hash=:hash
                    from accounts a where e.id=:id and e.account_id=a.id and e.state='READY'
                        and e.expires_at>now() and e.email_after=:claim and e.email_after>now()
                        and e.email_sent_at is null and a.deleted_at is null and a.suspended_at is null
                    """).param("id", ready.id()).param("claim", ready.claim()).param("hash", tokenHash(token)).update();
            if (issued == 0) return;
            mail.send(message);
            jdbc.sql("""
                    update data_exports set email_sent_at=now(), email_after=null
                    where id=:id and state='READY' and email_after=:claim
                    """).param("id", ready.id()).param("claim", ready.claim()).update();
        } catch (RuntimeException failure) {
            log.warn("Data export email deferred ({})", failure.getClass().getSimpleName());
        }
    }

    @Scheduled(scheduler = "dataExportScheduler", fixedDelay = 60_000)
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

    @Scheduled(scheduler = "dataExportScheduler", fixedDelayString = "${rating.data-export-poll-ms:15000}",
            initialDelayString = "${rating.data-export-poll-ms:15000}")
    void cleanExpired() {
        if (bucket.isEmpty()) return;
        jdbc.sql("""
                update data_exports set state='EXPIRED', expires_at=now(), recipient_email=null
                where state='QUEUED' and build_after<=now() and
                    (build_attempts>=3 or requested_at<=now()-interval '72 hours')
                """).update();
        jdbc.sql("""
                update data_exports set state=case when state='READY' then 'EXPIRED' else 'CONTACT_SUPPORT' end,
                    recipient_email=null, email_after=null, download_token_hash=null
                where state in ('REVIEW','READY') and expires_at<=now()
                """).update();
        for (int count = 0; count < 10; count++) {
            var due = jdbc.sql("""
                    with due as (
                        select id from data_export_objects where purge_at<=now() and retry_at<=now()
                        order by purge_at, id limit 1 for update skip locked
                    )
                    update data_export_objects o set retry_at=now()+interval '5 minutes'
                    from due where o.id=due.id returning o.id
                    """).query(UUID.class).optional();
            if (due.isEmpty()) break;
            UUID object = due.get();
            try {
                storage.deleteObject(delete -> delete.bucket(bucket).key(key(object)));
                jdbc.sql("delete from data_export_objects where id=:object").param("object", object).update();
            } catch (RuntimeException failure) {
                log.warn("Data export storage cleanup deferred ({})", failure.getClass().getSimpleName());
            }
        }
        jdbc.sql("""
                delete from data_exports e where (e.state='REVOKED'
                    or (e.state='EXPIRED' and e.expires_at<now()-interval '30 days')
                    or (e.state='CONTACT_SUPPORT' and e.requested_at<now()-interval '30 days'))
                    and not exists (select 1 from data_export_objects o where o.export_id=e.id)
                """).update();
    }

    private void setPurgeTime(UUID object, OffsetDateTime expires) {
        jdbc.sql("update data_export_objects set purge_at=:expires, retry_at=now() where id=:object")
                .param("expires", expires).param("object", object).update();
    }

    private void purgeSoon(UUID object) {
        jdbc.sql("update data_export_objects set purge_at=now() where id=:object").param("object", object).update();
    }

    private static String key(UUID object) {
        return object + ".zip";
    }

    private static String tokenHash(String token) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
                    .digest(token.getBytes(StandardCharsets.US_ASCII)));
        } catch (NoSuchAlgorithmException unavailable) {
            throw new IllegalStateException(unavailable);
        }
    }

    static ApiFailure missing() {
        return new ApiFailure(HttpStatus.NOT_FOUND, "EXPORT_UNAVAILABLE", "This download is no longer available.");
    }

    static CacheControl privateResponse() {
        return PRIVATE;
    }

    private record Publication(UUID owner, UUID object, OffsetDateTime expires) {}
    private record Build(UUID id, UUID owner, String email, int attempts) {}
    record ReadyEmail(UUID id, UUID owner, OffsetDateTime claim) {}
}
