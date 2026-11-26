package app.howuliking.media;

import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Clock;
import java.time.Duration;
import java.util.Base64;
import java.util.HashMap;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.Semaphore;
import java.util.concurrent.atomic.AtomicBoolean;

import app.howuliking.ApiFailure;
import app.howuliking.BetaTelemetry;
import app.howuliking.generated.model.MediaUploadFile;
import app.howuliking.generated.model.MediaUploadStatus.StatusEnum;
import app.howuliking.media.MediaStorageConfiguration.ObjectStore;
import app.howuliking.media.MediaUploads.Claim;
import jakarta.annotation.PreDestroy;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

@Component
class MediaUploadJob {
    private static final Logger log = LoggerFactory.getLogger(MediaUploadJob.class);
    private static final Duration UPLOAD_GRACE = Duration.ofMinutes(5);
    private static final int CLEANUP_BATCH = 16;

    private final MediaUploads uploads;
    private final ObjectStore storage;
    private final ContentScreeningService screening;
    private final JdbcClient jdbc;
    private final Clock clock;
    private final BetaTelemetry telemetry;
    private final Semaphore slots;
    private final ExecutorService executor = Executors.newVirtualThreadPerTaskExecutor();
    private final AtomicBoolean cleaning = new AtomicBoolean();
    private final AtomicBoolean reconciling = new AtomicBoolean();
    private String continuation;

    MediaUploadJob(MediaUploads uploads, ObjectStore storage, ContentScreeningService screening, JdbcClient jdbc,
                   Clock clock, BetaTelemetry telemetry, @Value("${rating.photo-workers}") int workers) {
        if (workers < 1 || workers > 64) throw new IllegalArgumentException("RATING_PHOTO_WORKERS must be 1 to 64");
        this.uploads = uploads;
        this.storage = storage;
        this.screening = screening;
        this.jdbc = jdbc;
        this.clock = clock;
        this.telemetry = telemetry;
        this.slots = new Semaphore(workers);
    }

    @PreDestroy
    void stop() {
        executor.shutdownNow();
    }

    @Scheduled(fixedDelayString = "${rating.photo-poll-ms}", initialDelayString = "${rating.photo-poll-ms}")
    void dispatch() {
        while (slots.tryAcquire()) {
            Claim claim;
            try {
                claim = uploads.claim();
                if (claim != null) {
                    executor.execute(() -> {
                        try {
                            telemetry.measure("photo.attempt", claim.traceId(), claim.spanId(), () -> {
                                process(claim);
                                return null;
                            });
                        } finally {
                            slots.release();
                        }
                    });
                    continue;
                }
            } catch (RuntimeException failure) {
                slots.release();
                throw failure;
            }
            slots.release();
            return;
        }
    }

    private void process(Claim claim) {
        try {
            if (!clock.instant().isBefore(claim.processingUntil().toInstant())) {
                telemetry.count("rating.photo.jobs", "timeout");
                uploads.terminal(claim, StatusEnum.FAILED, "PHOTO_PROCESSING_TIMEOUT");
                return;
            }
            var payload = uploads.payload(claim);
            var input = payload.input();
            boolean round = input.getThumbnail() != null;
            if (!storage.staged(claim.id(), false) || (round && !storage.staged(claim.id(), true))) {
                if (clock.instant().isBefore(claim.uploadUntil().toInstant().plus(UPLOAD_GRACE))) {
                    uploads.retry(claim, delay(claim));
                } else {
                    telemetry.count("rating.photo.jobs", "expired");
                    uploads.terminal(claim, StatusEnum.EXPIRED, "UPLOAD_EXPIRED");
                }
                return;
            }
            if (!uploads.processing(claim)) return;

            byte[] detail = readPrepared(claim.id(), input.getDetail(), PreparedJpeg.detail(round));
            byte[] thumbnail = round ? readPrepared(claim.id(), input.getThumbnail(), PreparedJpeg.ROUND_THUMBNAIL) : null;
            moderate(detail);
            if (round) moderate(thumbnail);
            if (!uploads.reserveApprovedObject(claim, round)) return;
            storage.putApproved(claim.token(), false, detail);
            if (round) storage.putApproved(claim.token(), true, thumbnail);

            telemetry.measure("photo.publish", () -> {
                uploads.publish(claim, payload);
                return null;
            });
        } catch (ApiFailure failure) {
            if (failure.status().is5xxServerError()) retry(claim, failure);
            else {
                telemetry.count("rating.photo.jobs", "rejected");
                uploads.terminal(claim, StatusEnum.FAILED, failure.code());
            }
        } catch (RuntimeException failure) {
            // If COMMIT succeeded despite a lost response, the claim was cleared in that transaction.
            // Requeue can never change the committed result. Object cleanup also checks committed ownership.
            retry(claim, failure);
        }
    }

    private void retry(Claim claim, RuntimeException failure) {
        telemetry.markCurrentError();
        telemetry.count("rating.photo.jobs", "retry");
        log.warn("Photo processing will retry (exception={})", failure.getClass().getSimpleName());
        uploads.retry(claim, delay(claim));
    }

    private static int delay(Claim claim) {
        return Math.min(30, 2 << Math.min(claim.retries(), 4));
    }

    private byte[] readPrepared(UUID id, MediaUploadFile file, PreparedJpeg variant) {
        int length = file.getByteLength();
        variant.validateLength(length);
        byte[] bytes = storage.readStaging(id, variant == PreparedJpeg.ROUND_THUMBNAIL, length);
        try {
            var hash = MessageDigest.getInstance("SHA-256").digest(bytes);
            if (!MessageDigest.isEqual(hash, Base64.getDecoder().decode(file.getSha256()))) throw PreparedJpeg.invalid();
        } catch (NoSuchAlgorithmException failure) {
            throw new IllegalStateException(failure);
        }
        variant.validate(bytes);
        return bytes;
    }

    private void moderate(byte[] bytes) {
        telemetry.measure("photo.moderate", () -> {
            screening.checkPhoto(bytes);
            return null;
        });
    }

    private record Garbage(UUID id, boolean thumbnail) {}

    @Scheduled(fixedDelay = 30_000, initialDelay = 30_000)
    void scheduleCleanup() {
        runMaintenance(cleaning, this::cleanup);
    }

    @Scheduled(fixedDelay = 60_000, initialDelay = 60_000)
    void scheduleReconciliation() {
        runMaintenance(reconciling, this::reconcileApprovedPage);
    }

    private void runMaintenance(AtomicBoolean running, Runnable task) {
        if (!running.compareAndSet(false, true)) return;
        try {
            executor.execute(() -> {
                try {
                    task.run();
                } catch (RuntimeException failure) {
                    log.warn("Photo maintenance will retry (exception={})", failure.getClass().getSimpleName());
                } finally {
                    running.set(false);
                }
            });
        } catch (RejectedExecutionException shuttingDown) {
            running.set(false);
        }
    }

    private void cleanup() {
        var staging = jdbc.sql("""
                with due as (
                    select id from media_uploads where status not in ('UPLOADING', 'PROCESSING') and staging_purge_at <= now()
                    order by staging_purge_at, id limit :batch for update skip locked
                )
                update media_uploads m set staging_purge_at = now() + interval '5 minutes'
                from due where m.id = due.id returning m.id, m.kind = 'ROUND' as thumbnail
                """).param("batch", CLEANUP_BATCH).query(MediaUploadJob::garbage).list();
        for (var item : staging) {
            try {
                storage.deleteStaging(item.id(), false);
                if (item.thumbnail()) storage.deleteStaging(item.id(), true);
                jdbc.sql("update media_uploads set staging_purge_at = null where id = :id").param("id", item.id()).update();
            } catch (RuntimeException failure) {
                log.warn("Photo staging cleanup will retry (exception={})", failure.getClass().getSimpleName());
            }
        }

        var candidates = jdbc.sql("""
                with due as (
                    select id from media_upload_attempts where cleanup_at <= now()
                    order by cleanup_at, id limit :batch for update skip locked
                )
                update media_upload_attempts m set cleanup_at = now() + interval '5 minutes', purging = true
                from due where m.id = due.id returning m.id, m.has_thumbnail as thumbnail
                """).param("batch", CLEANUP_BATCH).query(MediaUploadJob::garbage).list();
        for (var item : candidates) {
            try {
                storage.delete(item.id(), false, true);
                if (item.thumbnail()) storage.delete(item.id(), true, true);
                jdbc.sql("delete from media_upload_attempts where id = :id").param("id", item.id()).update();
            } catch (RuntimeException failure) {
                log.warn("Photo attempt cleanup will retry (exception={})", failure.getClass().getSimpleName());
            }
        }
    }

    // Catch writes that arrived after an expired attempt was already swept.
    private void reconcileApprovedPage() {
        var page = storage.approvedObjects(continuation);
        var cutoff = clock.instant().minus(Duration.ofDays(1));
        var candidates = new HashMap<String, UUID>();
        for (var object : page.contents()) {
            String key = object.key();
            if (!object.lastModified().isBefore(cutoff) || key.length() < 49) continue;
            UUID id;
            try {
                id = UUID.fromString(key.substring("approved/".length(), "approved/".length() + 36));
            } catch (IllegalArgumentException malformed) {
                continue;
            }
            if (!key.equals("approved/" + id + ".jpg") && !key.equals("approved/" + id + "-thumbnail.jpg")) continue;
            candidates.put(key, id);
        }
        if (!candidates.isEmpty()) {
            var retained = Set.copyOf(jdbc.sql("""
                    select id from media_assets where id in (:ids)
                    union select id from media_upload_attempts where id in (:ids)
                    """).param("ids", Set.copyOf(candidates.values())).query(UUID.class).list());
            candidates.forEach((key, id) -> {
                if (!retained.contains(id)) storage.deleteKey(key);
            });
        }
        continuation = page.nextContinuationToken();
    }

    private static Garbage garbage(java.sql.ResultSet row, int index) throws java.sql.SQLException {
        return new Garbage(row.getObject("id", UUID.class), row.getBoolean("thumbnail"));
    }
}
