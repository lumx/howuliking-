package app.howuliking;

import java.io.FilterInputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.time.Clock;
import java.time.Duration;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Semaphore;
import java.util.regex.Pattern;

import app.howuliking.generated.model.DataExportDeliveryState;
import app.howuliking.generated.model.DataExportFailureReason;
import app.howuliking.generated.model.DataExportStatus;
import app.howuliking.generated.model.DataExportStatus.StateEnum;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.io.InputStreamResource;
import org.springframework.core.io.Resource;
import org.springframework.dao.DataAccessException;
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
import org.springframework.web.context.request.ServletRequestAttributes;
import software.amazon.awssdk.core.exception.SdkException;
import software.amazon.awssdk.services.s3.S3Client;

@Service
class DataExports {
    private static final Logger log = LoggerFactory.getLogger(DataExports.class);
    private static final String ZIP = "application/zip";
    private static final Pattern DOWNLOAD_TOKEN = Pattern.compile("[A-Za-z0-9_-]{43}");
    private static final String FILE_NAME = "how-u-liking-data.zip";
    private static final CacheControl PRIVATE = CacheControl.noStore().cachePrivate();
    private static final int CONSOLE_PAGE_SIZE = 25;
    private static final int RESEND_COOLDOWN_MINUTES = 5;
    private static final String VALID_DOWNLOAD_TOKEN = """
            (e.download_token_hash=:tokenHash or exists (
                select 1 from data_export_download_tokens t
                where t.export_id=e.id and t.token_hash=:tokenHash))
            """;
    private static final String DELIVERY_STATE = """
            case when e.state='READY' and e.expires_at>now() then
                case when e.email_after is not null then coalesce(e.delivery_issue, 'QUEUED')
                    when e.email_sent_at is not null then 'ACCEPTED' end
            end
            """;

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
                select id, requested_at, expires_at, email_after, failure_reason, case
                    when state='READY' and expires_at<=now() then 'EXPIRED'
                    when state='REVIEW' and expires_at<=now() then 'CONTACT_SUPPORT'
                    when state in ('QUEUED','REVIEW') then 'PREPARING'
                    else state end as status,
                    %s as delivery_state,
                    case when cooldown.next_at>now() then cooldown.next_at end as next_resend_at
                from data_exports e cross join lateral (
                    select greatest(e.resend_after, e.email_sent_at + :cooldown * interval '1 minute') as next_at
                ) cooldown
                where account_id=:owner and state<>'REVOKED'
                order by requested_at desc, id desc limit 1
                """.formatted(DELIVERY_STATE)).param("owner", owner).param("cooldown", RESEND_COOLDOWN_MINUTES)
                .query((r, n) -> {
                    var state = StateEnum.fromValue(r.getString("status"));
                    var status = new DataExportStatus(state).id(r.getObject("id", UUID.class))
                            .requestedAt(r.getObject("requested_at", OffsetDateTime.class));
                    String delivery = r.getString("delivery_state");
                    if (delivery != null) status.setDeliveryState(DataExportDeliveryState.fromValue(delivery));
                    String failure = r.getString("failure_reason");
                    if (failure != null) status.setFailureReason(DataExportFailureReason.fromValue(failure));
                    if (state == StateEnum.READY) {
                        status.setExpiresAt(r.getObject("expires_at", OffsetDateTime.class));
                        status.setNextDeliveryAttemptAt(r.getObject("email_after", OffsetDateTime.class));
                        status.setNextResendAt(r.getObject("next_resend_at", OffsetDateTime.class));
                    }
                    return status;
                }).optional().orElseGet(() -> new DataExportStatus(StateEnum.NONE));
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
                with expired as (
                    update data_exports set state='EXPIRED', recipient_email=null, email_after=null,
                        download_token_hash=null, delivery_issue=null
                    where account_id=:owner and state='READY' and expires_at<=now()
                    returning id
                )
                delete from data_export_download_tokens t using expired x where t.export_id=x.id
                """).param("owner", owner).update();
        requests.enqueue(new PrivacyRequests.ExportRequest(owner, email));
        return latest(owner);
    }

    @Transactional
    public DataExportStatus resend(UUID owner, UUID id) {
        if (!enabled()) throw missing();
        var mailState = jdbc.sql("""
                select e.email_after is not null as queued,
                    case when cooldown.next_at>now() then cooldown.next_at end as next_resend_at
                from data_exports e join accounts a on a.id=e.account_id
                cross join lateral (
                    select greatest(e.resend_after, e.email_sent_at + :cooldown * interval '1 minute') as next_at
                ) cooldown
                where e.id=:id and e.account_id=:owner and e.state='READY' and e.expires_at>now()
                    and a.deleted_at is null and a.suspended_at is null
                for update of e
                """).param("id", id).param("owner", owner).param("cooldown", RESEND_COOLDOWN_MINUTES)
                .query((r, n) -> new ResendEligibility(r.getBoolean("queued"),
                        r.getObject("next_resend_at", OffsetDateTime.class))).optional().orElseThrow(DataExports::missing);
        if (mailState.nextResendAt() != null) {
            long seconds = Duration.between(clock.instant(), mailState.nextResendAt().toInstant()).toSeconds();
            HttpHeaders headers = new HttpHeaders();
            headers.set(HttpHeaders.RETRY_AFTER, Long.toString(Math.max(1, seconds + 1)));
            throw new ApiFailure(HttpStatus.TOO_MANY_REQUESTS, "DATA_EXPORT_RESEND_LIMIT",
                    "Wait a few minutes before requesting another download email.", headers);
        }
        if (!mailState.queued()) {
            jdbc.sql("""
                    update data_exports set email_after=now(), delivery_issue=null,
                        resend_after=now()+:cooldown * interval '1 minute'
                    where id=:id
                    """).param("id", id).param("cooldown", RESEND_COOLDOWN_MINUTES).update();
        }
        return latest(owner);
    }

    private record ResendEligibility(boolean queued, OffsetDateTime nextResendAt) {}

    List<DataExportStatus> supportReferrals() {
        if (!enabled()) return List.of();
        return jdbc.sql("""
                select e.id, e.requested_at from data_exports e join accounts a on a.id=e.account_id
                where e.state='CONTACT_SUPPORT'
                    and a.deleted_at is null and a.suspended_at is null
                order by e.requested_at, e.id limit 100
                """).query((r, n) -> new DataExportStatus(StateEnum.CONTACT_SUPPORT)
                .id(r.getObject("id", UUID.class)).requestedAt(r.getObject("requested_at", OffsetDateTime.class))).list();
    }

    ConsolePage consolePage(ConsoleFilter filter, UUID reference, PageAnchor anchor) {
        var rows = jdbc.sql("""
                select e.id, e.requested_at, e.expires_at, e.receipt_sent_at, e.email_sent_at, e.first_link_opened_at,
                    e.completed_downloads, e.last_downloaded_at, e.failure_reason, e.email_after, e.receipt_after,
                    e.build_attempts, e.build_after, %s as delivery_state,
                    case when e.receipt_sent_at is not null then 'ACCEPTED'
                        when e.receipt_after is not null then coalesce(e.receipt_issue, 'QUEUED')
                        else e.receipt_issue end as receipt_state, case
                        when e.support_revoked_at is not null then 'REVOKED_BY_SUPPORT'
                        when e.state='REVIEW' and e.expires_at<=now() then 'CONTACT_SUPPORT'
                        when e.state='REVIEW' then 'QUEUED'
                        when e.state='READY' and e.expires_at<=now() then 'EXPIRED'
                        else e.state end as status
                from data_exports e join accounts a on a.id=e.account_id
                where e.state<>'REVOKED' and a.deleted_at is null and a.suspended_at is null
                    and (cast(:reference as uuid) is null or e.id=:reference)
                    and (:filter='ALL'
                        or (:filter='PREPARING' and (e.state='QUEUED' or (e.state='REVIEW' and e.expires_at>now())))
                        or (:filter='ATTENTION' and (e.failure_reason is not null
                            or (e.state='READY' and e.expires_at>now() and e.email_after is not null and e.delivery_issue is not null)
                            or (e.receipt_after is not null and e.receipt_issue is not null)))
                        or (:filter in ('SUPPORT','ATTENTION') and (e.state='CONTACT_SUPPORT' or (e.state='REVIEW' and e.expires_at<=now()))))
                    and (cast(:time as timestamptz) is null or (e.requested_at,e.id) < (:time,:cursor))
                order by e.requested_at desc, e.id desc limit :limit
                """.formatted(DELIVERY_STATE)).param("reference", reference, java.sql.Types.OTHER).param("filter", filter.name())
                .param("time", anchor == null ? null : anchor.time()).param("cursor", anchor == null ? null : anchor.id())
                .param("limit", CONSOLE_PAGE_SIZE + 1).query((r, n) -> new ConsoleExport(
                        r.getObject("id", UUID.class), r.getObject("requested_at", OffsetDateTime.class),
                        r.getObject("expires_at", OffsetDateTime.class), r.getObject("receipt_sent_at", OffsetDateTime.class),
                        r.getObject("email_sent_at", OffsetDateTime.class), r.getObject("first_link_opened_at", OffsetDateTime.class),
                        r.getLong("completed_downloads"), r.getObject("last_downloaded_at", OffsetDateTime.class),
                        ConsoleState.valueOf(r.getString("status")), r.getString("delivery_state"),
                        r.getString("failure_reason"), r.getObject("email_after", OffsetDateTime.class),
                        r.getString("receipt_state"), r.getObject("receipt_after", OffsetDateTime.class),
                        r.getInt("build_attempts"), r.getObject("build_after", OffsetDateTime.class))).list();
        if (rows.size() <= CONSOLE_PAGE_SIZE) return new ConsolePage(rows, null);
        var last = rows.get(CONSOLE_PAGE_SIZE - 1);
        return new ConsolePage(rows.subList(0, CONSOLE_PAGE_SIZE), new PageAnchor(last.requestedAt(), last.id()).encode());
    }

    void recordLinkOpen(UUID id, UUID viewer, String token) {
        if (!enabled()) throw missing();
        String hash = downloadTokenHash(token);
        int updated = jdbc.sql("""
                update data_exports e set first_link_opened_at=now()
                from accounts a
                where e.id=:id and e.account_id=:viewer and a.id=e.account_id
                    and a.deleted_at is null and a.suspended_at is null
                    and e.state='READY' and e.expires_at>now() and %s
                    and e.first_link_opened_at is null
                """.formatted(VALID_DOWNLOAD_TOKEN)).param("id", id).param("viewer", viewer).param("tokenHash", hash).update();
        if (updated == 0) availableObject(id, viewer, hash);
    }

    ResponseEntity<Resource> download(UUID id, UUID viewer, String token) {
        if (!enabled()) throw missing();
        String hash = downloadTokenHash(token);
        UUID object = availableObject(id, viewer, hash);
        if (!transferring.add(viewer)) throw transfersBusy();
        if (!transfers.tryAcquire()) {
            transferring.remove(viewer);
            throw transfersBusy();
        }
        boolean handedOff = false;
        try {
            var stream = storage.getObject(get -> get.bucket(bucket).key(PrivacyRequests.archiveKey(object)));
            try {
                if (!object.equals(availableObject(id, viewer, hash))) throw missing();
                var request = (ServletRequestAttributes) RequestContextHolder.currentRequestAttributes();
                boolean countDownload = "GET".equals(request.getRequest().getMethod());
                long length = stream.response().contentLength();
                ResponseEntity<Resource> attachment = ResponseEntity.ok().cacheControl(PRIVATE)
                        .header(HttpHeaders.CONTENT_DISPOSITION, ContentDisposition.attachment().filename(FILE_NAME).build().toString())
                        .header("X-Accel-Buffering", "no")
                        .contentType(MediaType.parseMediaType(ZIP)).contentLength(length)
                        .body(new InputStreamResource(new FilterInputStream(stream) {
                            @Override public long transferTo(OutputStream output) throws IOException {
                                long transferred = super.transferTo(output);
                                if (countDownload && length > 0 && transferred == length) {
                                    output.flush();
                                    recordDownload(id, object);
                                }
                                return transferred;
                            }

                            // Request completion owns the stream, including when writing the response fails.
                            @Override public void close() {}
                        }));
                request.registerDestructionCallback("dataExportTransfer", () -> {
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

    private void recordDownload(UUID id, UUID object) {
        try {
            jdbc.sql("""
                    update data_exports set completed_downloads=completed_downloads+1,
                        last_downloaded_at=greatest(last_downloaded_at,now())
                    where id=:id and object_id=:object and state in ('READY','EXPIRED')
                    """).param("id", id).param("object", object).update();
        } catch (DataAccessException failure) {
            log.warn("Data export download count unavailable ({})", failure.getClass().getSimpleName());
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

    private static String downloadTokenHash(String token) {
        if (token == null || !DOWNLOAD_TOKEN.matcher(token).matches()) throw missing();
        return PrivacyRequests.tokenHash(token);
    }

    private UUID availableObject(UUID id, UUID viewer, String tokenHash) {
        return jdbc.sql("""
                select e.object_id from data_exports e join accounts a on a.id=e.account_id
                where e.id=:id and e.expires_at>now() and a.deleted_at is null and a.suspended_at is null
                    and e.account_id=:viewer and e.state='READY' and %s
                """.formatted(VALID_DOWNLOAD_TOKEN)).param("id", id).param("viewer", viewer).param("tokenHash", tokenHash)
                .query(UUID.class).optional().orElseThrow(DataExports::missing);
    }

    void allowRetry(UUID id, UUID reviewer) {
        if (!enabled()) throw missing();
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

    enum ConsoleFilter { ALL, PREPARING, ATTENTION, SUPPORT }

    enum ConsoleState {
        QUEUED("Preparing"), READY("Ready"), EXPIRED("Closed"), CONTACT_SUPPORT("Referred to support"),
        REVOKED_BY_SUPPORT("Revoked by support");

        private final String label;

        ConsoleState(String label) {
            this.label = label;
        }

        public String label() {
            return label;
        }
    }

    record ConsoleExport(UUID id, OffsetDateTime requestedAt, OffsetDateTime expiresAt,
                         OffsetDateTime receiptSentAt, OffsetDateTime emailSentAt, OffsetDateTime firstLinkOpenedAt, long completedDownloads,
                         OffsetDateTime lastDownloadedAt, ConsoleState state, String deliveryState, String failureReason,
                         OffsetDateTime nextDeliveryAttemptAt, String receiptState, OffsetDateTime nextReceiptAttemptAt,
                         int buildAttempts, OffsetDateTime nextBuildAttemptAt) {}

    record ConsolePage(List<ConsoleExport> items, String nextCursor) {}

}
