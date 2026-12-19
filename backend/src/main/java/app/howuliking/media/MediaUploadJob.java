package app.howuliking.media;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Base64;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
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
import org.springframework.scheduling.TaskScheduler;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.transaction.event.TransactionalEventListener;
import software.amazon.awssdk.services.s3.model.S3Exception;

@Component
class MediaUploadJob {
    private static final Logger log = LoggerFactory.getLogger(MediaUploadJob.class);
    private static final Duration UPLOAD_GRACE = Duration.ofMinutes(5);
    private static final Duration WORKSPACE_TTL = Duration.ofHours(2);
    private static final String WORKSPACE_PREFIX = "howuliking-photo-";
    private static final Pattern WORKSPACE_NAME = Pattern.compile(WORKSPACE_PREFIX + "[0-9a-f-]{36}-[0-9]+");
    private static final int UPLOAD_BATCH = 8;

    private final MediaUploads uploads;
    private final ObjectStore storage;
    private final SynchronousPhotoChecks synchronous;
    private final Clock clock;
    private final BetaTelemetry telemetry;
    private final ModerationMode mode;
    private final PrePublishChecks checks;
    private final PhotoMalwareScanner scanner;
    private final TaskScheduler scheduler;
    private final Set<Long> wakeups = ConcurrentHashMap.newKeySet();
    private final AtomicBoolean pending = new AtomicBoolean();
    private final Semaphore slots;
    private final ExecutorService executor = Executors.newVirtualThreadPerTaskExecutor();

    MediaUploadJob(MediaUploads uploads, ObjectStore storage, SynchronousPhotoChecks synchronous,
                   Clock clock, BetaTelemetry telemetry, PrePublishChecks checks,
                   PhotoMalwareScanner scanner, TaskScheduler scheduler, @Value("${rating.photo-workers}") int workers,
                   ModerationMode mode) {
        if (workers < 1 || workers > 64) throw new IllegalArgumentException("RATING_PHOTO_WORKERS must be 1 to 64");
        this.checks = checks;
        this.scanner = scanner;
        this.scheduler = scheduler;
        this.mode = mode;
        this.uploads = uploads;
        this.storage = storage;
        this.synchronous = synchronous;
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

    // Coalesce nearby deadlines. Hints contain no job data and cannot override database lease checks.
    @TransactionalEventListener(fallbackExecution = true)
    void wake(MediaUploads.Wake hint) {
        long due = Math.ceilDiv(clock.millis() + hint.delayMillis(), 50L) * 50L;
        if (!wakeups.add(due)) return;
        try {
            scheduler.schedule(() -> {
                wakeups.remove(due);
                if (!executor.isShutdown()) dispatch();
            }, Instant.ofEpochMilli(due));
        } catch (RejectedExecutionException shuttingDown) {
            wakeups.remove(due);
        }
    }

    // Recover durable work on startup, after a lost hint or when another replica goes away.
    @Scheduled(fixedDelayString = "${rating.photo-poll-ms}", initialDelayString = "${rating.photo-poll-ms}")
    void dispatch() {
        pending.set(true);
        while (slots.tryAcquire()) {
            pending.set(false);
            if (!startAttempt(null)) return;
        }
    }

    boolean transferReady(UUID id) {
        // With spare capacity claim in one statement. Busy workers drain the durable queue in due order.
        if (!slots.tryAcquire()) return uploads.queueTransfer(id);
        return startAttempt(id);
    }

    private boolean startAttempt(UUID ready) {
        boolean submitted = false;
        try {
            var claim = ready == null ? uploads.claim() : uploads.claim(ready);
            if (claim == null) return false;
            executor.execute(() -> {
                try {
                    if (drain(claim)) pending.set(true);
                } finally {
                    releaseSlot();
                }
            });
            submitted = true;
            return true;
        } finally {
            if (!submitted) releaseSlot();
        }
    }

    private void releaseSlot() {
        slots.release();
        if (pending.getAndSet(false) && !executor.isShutdown()) wake(new MediaUploads.Wake(0));
    }

    // Return true at the batch limit so another slot can continue without waiting for recovery.
    boolean drain(Claim next) {
        for (int handled = 1; next != null; handled++) {
            var claim = next;
            telemetry.measure("photo.attempt", claim.traceId(), claim.spanId(), () -> {
                process(claim);
                return null;
            });
            if (Thread.currentThread().isInterrupted()) return false;
            if (handled == UPLOAD_BATCH) return true;
            next = uploads.claim();
        }
        return false;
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
            // Older clients transfer two files. Avoid fetching the main JPEG while the second is absent.
            if (hasSubmittedThumbnail && !storage.staged(claim.id(), true)) {
                awaitTransfer(claim);
                return;
            }
            try {
                work = Files.createTempDirectory(WORKSPACE_PREFIX + claim.token() + "-");
            } catch (IOException failure) {
                throw new IllegalStateException("Unable to create private photo workspace", failure);
            }
            boolean deriveThumbnail = round && (mode != ModerationMode.SYNCHRONOUS || input.getThumbnailCrop() != null);
            Path detail = work.resolve("detail.jpg");
            Path thumbnail = round ? work.resolve("thumbnail.jpg") : null;
            var detailLimit = PreparedJpeg.detail(round);
            // The bounded, checksum-verified GET is also the readiness check for the main file.
            try {
                stage(claim.id(), input.getDetail(), detailLimit, detail, false);
            } catch (S3Exception missing) {
                if (missing.statusCode() != 404) throw missing;
                awaitTransfer(claim);
                return;
            }
            if (!uploads.processing(claim)) return;
            scan(detail);
            if (hasSubmittedThumbnail) {
                var submitted = deriveThumbnail ? work.resolve("submitted-thumbnail.jpg") : thumbnail;
                stage(claim.id(), input.getThumbnail(), PreparedJpeg.ROUND_THUMBNAIL, submitted, true);
                scan(submitted);
                PreparedJpeg.ROUND_THUMBNAIL.validate(submitted);
            }
            if (deriveThumbnail) {
                RoundThumbnail.write(detailLimit.readForThumbnail(detail), input.getThumbnailCrop(), thumbnail);
                scan(thumbnail);
            } else {
                detailLimit.validate(detail);
            }
            ModerationPhotoEvidence evidence;
            if (mode == ModerationMode.PRE_PUBLISH) {
                var progress = telemetry.measure("photo.pre_publish",
                        () -> checks.check(detail, thumbnail, payload.progress()));
                evidence = progress.approval(round);
                telemetry.count("rating.photo.prepublish.checks", evidence == null ? "incomplete" : "passed");
                if (evidence == null) {
                    telemetry.count("rating.photo.jobs", "retry");
                    uploads.retry(claim, delay(claim), progress);
                    return;
                }
            } else if (mode.deferred()) {
                evidence = PhotoObservationJob.pending(round);
            } else {
                if (!synchronous.passes(claim, payload, detail, thumbnail)) return;
                evidence = null;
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

    private void awaitTransfer(Claim claim) {
        if (clock.instant().isBefore(claim.uploadUntil().toInstant().plus(UPLOAD_GRACE))) {
            uploads.waitForTransfer(claim);
            telemetry.count("rating.photo.jobs", "waiting_for_transfer");
        } else {
            telemetry.count("rating.photo.jobs", "expired");
            uploads.terminal(claim, StatusEnum.EXPIRED, "UPLOAD_EXPIRED");
        }
    }

    private void retry(Claim claim, RuntimeException failure) {
        telemetry.markCurrentError();
        telemetry.count("rating.photo.jobs", "retry");
        log.warn("Photo processing will retry (exception={})", failure.getClass().getSimpleName());
        uploads.retry(claim, delay(claim), null);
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
    }

    private void scan(Path path) {
        if (mode != ModerationMode.PRE_PUBLISH) return;
        var verdict = telemetry.measure("photo.malware", () -> scanner.scan(path));
        switch (verdict) {
            case CLEAN -> telemetry.count("rating.photo.malware", "clean");
            case FLAGGED -> {
                telemetry.count("rating.photo.malware", "flagged");
                throw MediaService.flagged();
            }
            case UNAVAILABLE -> {
                telemetry.count("rating.photo.malware", "unavailable");
                throw new IllegalStateException("Private photo scanner unavailable");
            }
        }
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
}
