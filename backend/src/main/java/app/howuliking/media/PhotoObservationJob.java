package app.howuliking.media;

import java.time.OffsetDateTime;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

import app.howuliking.BetaTelemetry;
import app.howuliking.media.MediaStorageConfiguration.ObjectStore;
import jakarta.annotation.PreDestroy;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import tools.jackson.databind.ObjectMapper;

/** Observation-only beta. The publication transaction enqueues the committed asset. */
@Component
@ConditionalOnProperty(name = "rating.moderation.observe-only", havingValue = "true")
class PhotoObservationJob {
    private static final Logger log = LoggerFactory.getLogger(PhotoObservationJob.class);
    private static final int DRAIN_LIMIT = 8;

    private final JdbcClient jdbc;
    private final ObjectStore storage;
    private final OpenModerateClient images;
    private final VisualShadow visual;
    private final ObjectMapper json;
    private final BetaTelemetry telemetry;
    private final AtomicBoolean busy = new AtomicBoolean();
    private final ExecutorService worker = Executors.newVirtualThreadPerTaskExecutor();

    PhotoObservationJob(JdbcClient jdbc, ObjectStore storage, OpenModerateClient images, VisualShadow visual,
                        ObjectMapper json, BetaTelemetry telemetry) {
        this.jdbc = jdbc;
        this.storage = storage;
        this.images = images;
        this.visual = visual;
        this.json = json;
        this.telemetry = telemetry;
    }

    enum ThumbnailEvidence {
        DERIVED(Map.of("derivedFrom", "main")),
        IDENTICAL(Map.of("sameAs", "main")),
        UNCHECKED(Map.of("outcome", "not_checked"));

        private final Map<String, String> evidence;
        ThumbnailEvidence(Map<String, String> evidence) { this.evidence = evidence; }
    }

    record Claim(UUID id, boolean round, ThumbnailEvidence thumbnail, OffsetDateTime lease) {}

    static Map<String, Object> pending(boolean round) {
        var pending = Map.of("openModerate", Map.of("outcome", "pending"), "singGuard", "pending", "ocr", "pending");
        return snapshot(round, ThumbnailEvidence.DERIVED, pending);
    }

    private static Map<String, Object> snapshot(boolean round, ThumbnailEvidence thumbnail, Object main) {
        var variants = new LinkedHashMap<String, Object>();
        variants.put("main", main);
        if (round) variants.put("thumbnail", thumbnail.evidence);
        return Map.of("version", 1, "mode", "observe", "variants", variants);
    }

    @Scheduled(fixedDelayString = "${rating.photo-observation-poll-ms:500}")
    void dispatch() {
        if (!busy.compareAndSet(false, true)) return;
        try {
            var claim = claim();
            if (claim == null) {
                busy.set(false);
                return;
            }
            worker.submit(() -> {
                try {
                    drain(claim);
                } catch (RuntimeException failure) {
                    log.warn("Photo observation will retry (exception={})", failure.getClass().getSimpleName());
                } finally {
                    busy.set(false);
                }
            });
        } catch (RuntimeException failure) {
            busy.set(false);
            throw failure;
        }
    }

    void drain(Claim next) {
        for (int handled = 1; next != null; handled++) {
            record(next);
            if (handled == DRAIN_LIMIT || Thread.currentThread().isInterrupted()) return;
            next = claim();
        }
    }

    Claim claim() {
        return jdbc.sql("""
                with due as (
                    select id from media_assets where ready and moderation_due_at <= clock_timestamp()
                    order by moderation_due_at, id limit 1 for update skip locked
                )
                update media_assets m set moderation_due_at = clock_timestamp() + interval '2 minutes'
                from due where m.id = due.id returning m.id, m.kind,
                    case when m.moderation_result #>> '{variants,thumbnail,derivedFrom}' = 'main' then 'DERIVED'
                         when m.moderation_result #>> '{variants,thumbnail,sameAs}' = 'main' then 'IDENTICAL'
                         else 'UNCHECKED' end as thumbnail, m.moderation_due_at
                """).query((rs, i) -> new Claim(rs.getObject("id", UUID.class), rs.getString("kind").equals("ROUND"),
                        ThumbnailEvidence.valueOf(rs.getString("thumbnail")), rs.getObject("moderation_due_at", OffsetDateTime.class)))
                .optional().orElse(null);
    }

    record Gate(String outcome, List<String> categories, Map<String, ImageObservation.Score> scores) {}
    record Variant(Gate openModerate, String singGuard, Double singGuardVerdictScore, String ocr) {
        boolean incomplete() {
            return "unavailable".equals(openModerate.outcome()) || !List.of("allow", "gore", "sexual_activity").contains(singGuard)
                    || !List.of("empty", "read").contains(ocr);
        }
    }

    void record(Claim claim) {
        Variant main = checkMain(claim);
        if (Thread.currentThread().isInterrupted()) return; // A replacement process will reclaim the asset.
        var result = snapshot(claim.round(), claim.thumbnail(), main);
        var flagged = jdbc.sql("""
                update media_assets set moderation_result=cast(:result as jsonb), moderation_due_at=null
                where id=:id and ready and moderation_due_at=:lease and moderation_due_at > clock_timestamp()
                returning moderation_flagged
                """).param("result", json.writeValueAsString(result)).param("id", claim.id()).param("lease", claim.lease())
                .query(Boolean.class).optional();
        if (flagged.isPresent()) {
            String outcome = flagged.get() ? "flag" : main.incomplete() ? "incomplete" : "allow";
            log.atInfo().addKeyValue("surface", "PHOTO").addKeyValue("outcome", outcome).log("Moderation observation recorded");
        }
    }

    private Variant checkMain(Claim claim) {
        byte[] bytes;
        try {
            bytes = storage.observationBytes(claim.id(), false, PreparedJpeg.detail(claim.round()));
        } catch (RuntimeException failure) {
            return new Variant(new Gate("unavailable", List.of(), Map.of()), "unavailable", null, "unavailable");
        }
        ImageObservation image;
        try {
            image = telemetry.measure("photo.moderate", () -> images.observeBytes(bytes));
        } catch (RuntimeException failure) {
            image = new ImageObservation(false, false, List.of());
        }
        String outcome = !image.checked() ? "unavailable" : image.safe() ? "allow" : "flag";
        telemetry.count("rating.photo.image.checks", outcome);
        var other = visual.check("main", bytes, image);
        return new Variant(new Gate(outcome, image.categories(), image.scores()), other.singGuard().verdict(),
                other.singGuard().score(), other.ocr());
    }

    @PreDestroy
    void stop() {
        worker.shutdownNow();
    }
}
