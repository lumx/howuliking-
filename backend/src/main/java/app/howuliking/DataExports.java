package app.howuliking;

import java.io.FilterInputStream;
import java.time.Clock;
import java.time.Duration;
import java.time.OffsetDateTime;
import java.util.List;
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
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.context.request.RequestAttributes;
import org.springframework.web.context.request.RequestContextHolder;
import software.amazon.awssdk.core.exception.SdkException;
import software.amazon.awssdk.services.s3.S3Client;

@Service
class DataExports {
    private static final Logger log = LoggerFactory.getLogger(DataExports.class);
    private static final String ZIP = "application/zip";
    private static final Pattern DOWNLOAD_TOKEN = Pattern.compile("[A-Za-z0-9_-]{43}");
    private static final String FILE_NAME = "how-u-liking-data.zip";
    private static final CacheControl PRIVATE = CacheControl.noStore().cachePrivate();

    private final JdbcClient jdbc;
    private final PrivacyRequests requests;
    private final S3Client storage;
    private final Clock clock;
    private final IdentityAdmin identityAdmin;
    private final PrivacyMail mail;
    private final String bucket;
    private final Semaphore transfers = new Semaphore(2);
    private final Set<UUID> transferring = ConcurrentHashMap.newKeySet();

    DataExports(JdbcClient jdbc, PrivacyRequests requests, S3Client storage, Clock clock, IdentityAdmin identityAdmin,
            PrivacyMail mail, @Value("${rating.data-export-bucket}") String bucket,
            @Value("${rating.storage-bucket}") String photoBucket) {
        this.jdbc = jdbc;
        this.requests = requests;
        this.storage = storage;
        this.clock = clock;
        this.identityAdmin = identityAdmin;
        this.mail = mail;
        this.bucket = PrivacyRequests.exportBucket(bucket, photoBucket);
    }

    private boolean enabled() {
        return !bucket.isEmpty() && mail.configured() && identityAdmin.configured();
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
        requests.enqueue(new PrivacyRequests.ExportRequest(owner, email));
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
        return download(id, viewer, PrivacyRequests.tokenHash(token), false);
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
            var stream = storage.getObject(get -> get.bucket(bucket).key(PrivacyRequests.archiveKey(object)));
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
        requests.setPurgeTime(published.object(), published.expires());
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

    static ApiFailure missing() {
        return new ApiFailure(HttpStatus.NOT_FOUND, "EXPORT_UNAVAILABLE", "This download is no longer available.");
    }

    static CacheControl privateResponse() {
        return PRIVATE;
    }

    private record Publication(UUID owner, UUID object, OffsetDateTime expires) {}
}
