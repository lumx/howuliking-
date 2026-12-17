package app.howuliking.media;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.time.Clock;
import java.time.Duration;
import java.util.Base64;
import java.util.HashMap;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.Semaphore;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.regex.Pattern;

import app.howuliking.ApiFailure;
import app.howuliking.BetaTelemetry;
import app.howuliking.generated.model.MediaUploadFile;
import app.howuliking.generated.model.MediaUploadKind;
import app.howuliking.generated.model.ModerationPhotoEvidence;
import app.howuliking.generated.model.MediaUploadStatus.StatusEnum;
import app.howuliking.media.MediaStorageConfiguration.ObjectStore;
import app.howuliking.media.MediaUploads.Claim;
import jakarta.annotation.PreDestroy;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import software.amazon.awssdk.core.exception.SdkException;

@Component
class MediaUploadJob {
    private static final Logger log = LoggerFactory.getLogger(MediaUploadJob.class);
    private static final Duration UPLOAD_GRACE = Duration.ofMinutes(5);
    private static final Duration WORKSPACE_TTL = Duration.ofHours(2);
    private static final String WORKSPACE_PREFIX = "howuliking-photo-";
    private static final Pattern WORKSPACE_NAME = Pattern.compile(WORKSPACE_PREFIX + "[0-9a-f-]{36}-[0-9]+");
    private static final int CLEANUP_BATCH = 16;
    private static final int UPLOAD_BATCH = 8;

    private final MediaUploads uploads;
    private final ObjectStore storage;
    private final StagingCleanup stagingCleanup;
    private final ContentScreeningService screening;
    private final ShadowModeration shadow;
    private final VisualShadow visualShadow;
    private final PublicationModerationService publicationModeration;
    private final JdbcClient jdbc;
    private final Clock clock;
    private final BetaTelemetry telemetry;
    private final boolean observeOnly;
    @Value("${rating.moderation.async:false}")
    private boolean async;
    private final PrePublishChecks checks;
    private final PhotoMalwareScanner scanner;
    private final Semaphore slots;
    private final ExecutorService executor = Executors.newVirtualThreadPerTaskExecutor();
    private final AtomicBoolean cleaning = new AtomicBoolean();
    private final AtomicBoolean reconciling = new AtomicBoolean();

    MediaUploadJob(MediaUploads uploads, ObjectStore storage, StagingCleanup stagingCleanup, ContentScreeningService screening,
                   ShadowModeration shadow, VisualShadow visualShadow, PublicationModerationService publicationModeration,
                   JdbcClient jdbc, Clock clock, BetaTelemetry telemetry, PrePublishChecks checks,
                   PhotoMalwareScanner scanner, @Value("${rating.photo-workers}") int workers,
                   @Value("${rating.moderation.observe-only:false}") boolean observeOnly) {
        if (workers < 1 || workers > 64) throw new IllegalArgumentException("RATING_PHOTO_WORKERS must be 1 to 64");
        this.checks = checks;
        this.scanner = scanner;
        this.observeOnly = observeOnly;
        this.uploads = uploads;
        this.storage = storage;
        this.stagingCleanup = stagingCleanup;
        this.screening = screening;
        this.shadow = shadow;
        this.visualShadow = visualShadow;
        this.publicationModeration = publicationModeration;
        this.jdbc = jdbc;
        this.clock = clock;
        this.telemetry = telemetry;
        this.slots = new Semaphore(workers);
    }

    @PreDestroy
    void stop() {
        executor.shutdownNow();
    }

    @Scheduled(fixedDelay = 3_600_000)
    void cleanAbandonedWorkspaces() {
        Path temporaryRoot = Path.of(System.getProperty("java.io.tmpdir"));
        var cutoff = clock.instant().minus(WORKSPACE_TTL);
        try (var entries = Files.list(temporaryRoot)) {
            entries.filter(path -> WORKSPACE_NAME.matcher(path.getFileName().toString()).matches())
                    .filter(path -> Files.isDirectory(path, LinkOption.NOFOLLOW_LINKS)).filter(path -> {
                        try {
                            return Files.getLastModifiedTime(path, LinkOption.NOFOLLOW_LINKS).toInstant().isBefore(cutoff);
                        } catch (IOException ignored) {
                            return false;
                        }
                    }).limit(128).forEach(MediaUploadJob::deleteWorkTree);
        } catch (IOException ignored) {
            log.debug("Abandoned photo workspace scan unavailable");
        }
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
                            drain(claim);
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

    // Keep a busy slot productive without pre-claiming leases or increasing concurrency.
    void drain(Claim next) {
        for (int handled = 1; next != null; handled++) {
            var claim = next;
            telemetry.measure("photo.attempt", claim.traceId(), claim.spanId(), () -> {
                process(claim);
                return null;
            });
            if (handled == UPLOAD_BATCH || Thread.currentThread().isInterrupted()) return;
            next = uploads.claim();
        }
    }

    private void process(Claim claim) {
        Path work = null;
        try {
            if (!clock.instant().isBefore(claim.processingUntil().toInstant())) {
                telemetry.count("rating.photo.jobs", "timeout");
                uploads.terminal(claim, StatusEnum.FAILED, "PHOTO_PROCESSING_TIMEOUT");
                return;
            }
            var payload = uploads.payload(claim);
            var input = payload.input();
            boolean round = input.getKind() == MediaUploadKind.ROUND;
            boolean hasSubmittedThumbnail = input.getThumbnail() != null;
            if (!storage.staged(claim.id(), false) || (hasSubmittedThumbnail && !storage.staged(claim.id(), true))) {
                if (clock.instant().isBefore(claim.uploadUntil().toInstant().plus(UPLOAD_GRACE))) {
                    uploads.retry(claim, delay(claim));
                } else {
                    telemetry.count("rating.photo.jobs", "expired");
                    uploads.terminal(claim, StatusEnum.EXPIRED, "UPLOAD_EXPIRED");
                }
                return;
            }
            if (!uploads.processing(claim)) return;

            try {
                work = Files.createTempDirectory(WORKSPACE_PREFIX + claim.token() + "-");
            } catch (IOException failure) {
                throw new IllegalStateException("Unable to create private photo workspace", failure);
            }
            boolean deriveThumbnail = round && (checks.enabled() || async || observeOnly || input.getThumbnailCrop() != null);
            Path detail = work.resolve("detail.jpg");
            Path thumbnail = round ? work.resolve("thumbnail.jpg") : null;
            var detailLimit = PreparedJpeg.detail(round);
            stage(claim.id(), input.getDetail(), detailLimit, detail, false);
            if (hasSubmittedThumbnail) {
                var submitted = deriveThumbnail ? work.resolve("submitted-thumbnail.jpg") : thumbnail;
                stage(claim.id(), input.getThumbnail(), PreparedJpeg.ROUND_THUMBNAIL, submitted, true);
                PreparedJpeg.ROUND_THUMBNAIL.validate(submitted);
            }
            if (deriveThumbnail) {
                RoundThumbnail.write(detailLimit.readForThumbnail(detail), input.getThumbnailCrop(), thumbnail);
                scan(thumbnail);
            } else {
                detailLimit.validate(detail);
            }
            boolean sameImage = hasSubmittedThumbnail && !deriveThumbnail && sameDescriptor(input.getDetail(), input.getThumbnail());
            ModerationPhotoEvidence evidence;
            if (checks.enabled()) {
                var progress = checks.check(detail, thumbnail, payload.progress());
                evidence = progress.approval(round);
                if (evidence == null) {
                    telemetry.count("rating.photo.jobs", "retry");
                    uploads.retryChecks(claim, delay(claim), progress);
                    return;
                }
            } else {
                if (!async && !observeOnly && !passesRequiredChecks(claim, payload, detail, thumbnail, sameImage)) return;
                evidence = async || observeOnly ? PhotoObservationJob.pending(round) : null;
            }
            if (!uploads.reserveApprovedObject(claim, round)) return;
            storage.putApproved(claim.token(), false, detail);
            if (round) storage.putApproved(claim.token(), true, thumbnail);

            telemetry.measure("photo.publish", () -> {
                uploads.publish(claim, payload, evidence);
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
        } finally {
            deleteWorkTree(work);
        }
    }

    private boolean passesRequiredChecks(Claim claim, MediaUploads.Payload payload, Path detail,
                                         Path thumbnail, boolean sameImage) {
        ImageObservation detailObservation = moderate(detail);
        ImageObservation thumbnailObservation = null;
        if (thumbnail != null) {
            if (sameImage) thumbnailObservation = detailObservation;
            else if (detailObservation.safe()) thumbnailObservation = moderate(thumbnail);
            else thumbnailObservation = new ImageObservation(false, false, List.of());
        }
        visualShadow.observe(detail, sameImage ? null : thumbnail,
                detailObservation, thumbnailObservation);
        if (publicationModeration.enabled()) {
            var evaluation = shadow.evaluatePhoto(payload, detail, thumbnail, detailObservation, thumbnailObservation);
            if (!publicationModeration.recordPhoto(claim.id(), claim.token(), evaluation, payload.input().getRound())) return false;
            publicationModeration.requirePhotoTextAllowed(evaluation);
        } else if (shadow.enabled()) {
            shadow.observe(claim, payload, detail, thumbnail, detailObservation, thumbnailObservation);
        }
        screening.rejectPhoto(detailObservation);
        if (thumbnailObservation != null) screening.rejectPhoto(thumbnailObservation);
        return true;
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

    private void stage(UUID id, MediaUploadFile file, PreparedJpeg variant, Path destination, boolean thumbnail) {
        int length = file.getByteLength();
        variant.validateLength(length);
        byte[] expected;
        try {
            expected = Base64.getDecoder().decode(file.getSha256());
        } catch (IllegalArgumentException malformedDigest) {
            throw PreparedJpeg.invalid();
        }
        byte[] actual = storage.readStaging(id, thumbnail, length, destination);
        if (!MessageDigest.isEqual(actual, expected)) throw PreparedJpeg.invalid();
        scan(destination);
    }

    private void scan(Path path) {
        if (!checks.enabled()) return;
        var verdict = telemetry.measure("photo.malware", () -> scanner.scan(path));
        switch (verdict) {
            case CLEAN -> telemetry.count("rating.photo.malware", "clean");
            case FLAGGED -> {
                telemetry.count("rating.photo.malware", "flagged");
                throw new ApiFailure(HttpStatus.UNPROCESSABLE_CONTENT, "PHOTO_FLAGGED", "Choose a different photo.");
            }
            case UNAVAILABLE -> {
                telemetry.count("rating.photo.malware", "unavailable");
                throw new IllegalStateException("Private photo scanner unavailable");
            }
        }
    }

    private ImageObservation moderate(Path path) {
        var image = telemetry.measure("photo.moderate", () -> screening.checkPhoto(path));
        String outcome = !image.checked() ? "unchecked" : image.safe() ? "allow" : "veto";
        telemetry.count("rating.photo.image.checks", outcome);
        return image;
    }

    private static boolean sameDescriptor(MediaUploadFile first, MediaUploadFile second) {
        return first.getByteLength().equals(second.getByteLength())
                && first.getSha256().equals(second.getSha256());
    }

    private static void deleteWorkTree(Path work) {
        if (work == null || !Files.isDirectory(work, LinkOption.NOFOLLOW_LINKS)) return;
        try {
            Files.deleteIfExists(work.resolve("detail.jpg"));
            Files.deleteIfExists(work.resolve("thumbnail.jpg"));
            Files.deleteIfExists(work.resolve("submitted-thumbnail.jpg"));
            Files.deleteIfExists(work);
        } catch (IOException failure) {
            log.warn("Photo workspace cleanup will retry (exception={})", failure.getClass().getSimpleName());
        }
    }

    private record Garbage(UUID id, boolean thumbnail) {}

    @Scheduled(fixedDelay = 30_000, initialDelay = 30_000)
    void scheduleCleanup() {
        runMaintenance(cleaning, this::cleanup);
    }

    @Scheduled(fixedDelay = 60_000, initialDelayString = "${rating.photo-reconciliation-initial-delay-ms:60000}")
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
        stagingCleanup.cleanActive(CLEANUP_BATCH);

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
        record Cursor(String afterKey, long revision) {}
        // The atomic claim commits before storage I/O. A crashed worker leaves the page recoverable.
        var cursor = jdbc.sql("""
                update approved_photo_sweep
                set lease_until=clock_timestamp()+interval '1 minute', revision=revision+1
                where singleton and (lease_until is null or lease_until <= clock_timestamp())
                returning after_key, revision
                """).query((row, index) -> new Cursor(row.getString("after_key"), row.getLong("revision")))
                .optional().orElse(null);
        if (cursor == null) return;
        var page = storage.approvedObjects(cursor.afterKey());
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
                if (retained.contains(id)) return;
                try {
                    storage.deleteKey(key);
                } catch (SdkException failure) {
                    log.warn("Orphan photo deletion deferred until next scan (exception={})", failure.getClass().getSimpleName());
                }
            });
        }
        String next = Boolean.TRUE.equals(page.isTruncated()) ? page.contents().getLast().key() : "";
        // Release even on an empty page, but never overwrite another replica's claim.
        jdbc.sql("""
                update approved_photo_sweep set after_key=:next, lease_until=null
                where singleton and revision=:revision
                """).param("next", next).param("revision", cursor.revision()).update();
    }

    private static Garbage garbage(java.sql.ResultSet row, int index) throws java.sql.SQLException {
        return new Garbage(row.getObject("id", UUID.class), row.getBoolean("thumbnail"));
    }
}
