package app.howuliking.media;

import java.time.Clock;
import java.time.Duration;
import java.util.HashMap;
import java.util.Set;
import java.util.UUID;
import java.util.regex.Pattern;

import app.howuliking.media.MediaStorageConfiguration.ObjectStore;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.context.annotation.Bean;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.scheduling.concurrent.ThreadPoolTaskScheduler;
import org.springframework.stereotype.Component;
import software.amazon.awssdk.core.exception.SdkException;

/** Reclaims failed upload attempts and late writes without deleting published assets. */
@Component
public final class UploadMaintenance {
    private static final Logger log = LoggerFactory.getLogger(UploadMaintenance.class);
    private static final int CLEANUP_BATCH = 16;
    private static final Pattern APPROVED_KEY = ObjectStore.photoKey(StoredMedia.APPROVED);

    private final JdbcClient jdbc;
    private final ObjectStore storage;
    private final StagingCleanup stagingCleanup;
    private final Clock clock;

    UploadMaintenance(JdbcClient jdbc, ObjectStore storage, StagingCleanup stagingCleanup, Clock clock) {
        this.jdbc = jdbc;
        this.storage = storage;
        this.stagingCleanup = stagingCleanup;
        this.clock = clock;
    }

    // Fixed delays prevent overlap. Keep storage I/O off the scheduler that wakes upload workers.
    @Bean
    static ThreadPoolTaskScheduler uploadMaintenanceScheduler() {
        var scheduler = new ThreadPoolTaskScheduler();
        scheduler.setPoolSize(2);
        scheduler.setThreadNamePrefix("upload-maintenance-");
        scheduler.setErrorHandler(error -> log.warn("Photo maintenance will retry (exception={})",
                error.getClass().getSimpleName()));
        return scheduler;
    }

    @Scheduled(scheduler = "uploadMaintenanceScheduler", fixedDelay = 30_000, initialDelay = 30_000)
    void cleanup() {
        record Attempt(UUID id, boolean thumbnail) {}
        stagingCleanup.cleanActive(CLEANUP_BATCH);

        var candidates = jdbc.sql("""
                with due as (
                    select id from media_upload_attempts where cleanup_at <= now()
                    order by cleanup_at, id limit :batch for update skip locked
                )
                update media_upload_attempts m set cleanup_at = now() + interval '5 minutes', purging = true
                from due where m.id = due.id returning m.id, m.has_thumbnail as thumbnail
                """).param("batch", CLEANUP_BATCH).query((row, index) ->
                        new Attempt(row.getObject("id", UUID.class), row.getBoolean("thumbnail"))).list();
        for (var item : candidates) {
            try {
                storage.deletePhoto(item.id(), item.thumbnail(), true);
                jdbc.sql("delete from media_upload_attempts where id = :id").param("id", item.id()).update();
            } catch (RuntimeException failure) {
                log.warn("Photo attempt cleanup will retry (exception={})", failure.getClass().getSimpleName());
            }
        }
    }

    // Catch writes that arrived after an expired attempt was already swept.
    @Scheduled(scheduler = "uploadMaintenanceScheduler", fixedDelay = 60_000,
            initialDelayString = "${rating.photo-reconciliation-initial-delay-ms:60000}")
    public void reconcileApprovedPage() {
        record Cursor(String afterKey, long revision) {}
        // The atomic claim commits before storage I/O. A crashed worker leaves the page recoverable.
        var cursor = jdbc.sql("""
                update approved_photo_sweep
                set lease_until=clock_timestamp()+interval '1 minute', revision=revision+1
                where singleton and (lease_until is null or lease_until <= clock_timestamp())
                returning after_key, revision
                """).query(Cursor.class)
                .optional().orElse(null);
        if (cursor == null) return;
        var page = storage.approvedObjects(cursor.afterKey());
        var cutoff = clock.instant().minus(Duration.ofDays(1));
        var candidates = new HashMap<String, UUID>();
        for (var object : page.contents()) {
            String key = object.key();
            if (!object.lastModified().isBefore(cutoff)) continue;
            var match = APPROVED_KEY.matcher(key);
            if (!match.matches()) continue;
            UUID id = UUID.fromString(match.group(1));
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
}
