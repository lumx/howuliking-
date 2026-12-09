package app.howuliking.media;

import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.net.http.HttpTimeoutException;
import java.time.Duration;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.FutureTask;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;

import app.howuliking.generated.model.ModerationCategoryScore;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;
import tools.jackson.databind.ObjectMapper;

@Component
class ShadowModeration {
    private static final Logger log = LoggerFactory.getLogger(ShadowModeration.class);
    private static final int OCR_BYTE_LIMIT = 2048;
    private final JdbcClient jdbc;
    private final ObjectMapper json;
    private final ShadowTextClient text;
    private final ShadowMetrics metrics;
    private final boolean shadowEnabled;

    ShadowModeration(JdbcClient jdbc, ObjectMapper json, ShadowTextClient text, ShadowMetrics metrics,
                     @Value("${rating.moderation-shadow.enabled:false}") boolean shadowEnabled) {
        this.jdbc = jdbc;
        this.json = json;
        this.text = text;
        this.metrics = metrics;
        this.shadowEnabled = shadowEnabled;
    }

    boolean enabled() { return shadowEnabled && text.enabled(); }

    private static final Set<String> SEVERE_IMAGE_LABELS = Set.of("sexual_activity", "gore", "self_harm");
    record Check(String source, String outcome, List<String> reasons, Map<String, ModerationCategoryScore> scores, Boolean providerSafe) {
        Check(String source, String outcome, List<String> reasons) { this(source, outcome, reasons, Map.of(), null); }
    }
    record Ocr(String content, String outcome) {}
    record PhotoEvaluation(String decision, String reason, List<Check> checks, boolean imageVeto, String shadowDecision) {}

    void observe(MediaUploads.Claim claim, MediaUploads.Payload payload, Path detail, Path thumbnail,
                 ImageObservation detailResult, ImageObservation thumbnailResult) {
        if (!enabled()) return;
        try {
            recordShadow(claim, evaluatePhoto(payload, detail, thumbnail, detailResult, thumbnailResult));
        } catch (RuntimeException failure) {
            metrics.observation("photo", "error");
            log.atWarn().addKeyValue("failureType", failure.getClass().getSimpleName()).log("Shadow photo decision could not be recorded");
        }
    }

    PhotoEvaluation evaluatePhoto(MediaUploads.Payload payload, Path detail, Path thumbnail,
                                  ImageObservation detailResult, ImageObservation thumbnailResult) {
        var checks = new ArrayList<Check>();
        var fields = new LinkedHashMap<String, Object>();
        var round = payload.input().getRound();
        if (round != null) {
            fields.put("title", round.getTitle());
            fields.put("questions", round.getQuestions());
        }
        Ocr detailText = metrics.check("ocr", () -> readOcr(detail), Ocr::outcome);
        addPhoto("detail", detailText, detailResult, fields, checks);
        if (thumbnail != null) {
            var submittedThumbnail = payload.input().getThumbnail();
            boolean identical = submittedThumbnail != null && payload.input().getDetail().getSha256().equals(submittedThumbnail.getSha256());
            if (identical) {
                checks.add(new Check("thumbnail_image", "reused", List.of("identical_to_detail")));
                checks.add(new Check("thumbnail_ocr", "reused", List.of("identical_to_detail")));
            } else {
                var thumbnailText = metrics.check("ocr", () -> readOcr(thumbnail), Ocr::outcome);
                addPhoto("thumbnail", thumbnailText, thumbnailResult, fields, checks);
            }
        }
        if (!fields.isEmpty()) {
            var result = metrics.check("photo_text", () -> text.classify(fields), ShadowTextClient.Result::metricOutcome);
            checks.add(new Check("text", result.decision(), List.of(result.reason())));
        }
        String shadowDecision = checks.stream().anyMatch(c -> c.outcome.equals("would_block")) ? "would_block"
                : checks.stream().anyMatch(c -> c.outcome.equals("incomplete")) ? "incomplete" : "would_allow";
        boolean imageVeto = (detailResult != null && !detailResult.safe())
                || (thumbnailResult != null && !thumbnailResult.safe());
        String reason = imageVeto ? imageReason(detailResult, thumbnailResult)
                : shadowDecision.equals("would_allow") ? "allow"
                : checks.stream().filter(c -> c.outcome().equals(shadowDecision) && !c.reasons().isEmpty())
                        .findFirst().map(c -> c.reasons().getFirst()).orElse(shadowDecision);
        String decision = imageVeto ? "would_block" : shadowDecision;
        return new PhotoEvaluation(decision, reason, List.copyOf(checks), imageVeto, shadowDecision);
    }

    private void recordShadow(MediaUploads.Claim claim, PhotoEvaluation evaluation) {
        int written = jdbc.sql("""
                insert into photo_shadow_decisions(upload_id, policy_version, text_model, decision, checks)
                select id, :policy, :model, :decision, cast(:checks as jsonb)
                from (select id from media_uploads where id=:id and claim_id=:token
                      and status='PROCESSING' and next_attempt_at > clock_timestamp() for update) held
                on conflict (upload_id, policy_version) do update set
                    text_model=excluded.text_model, decision=excluded.decision, checks=excluded.checks, recorded_at=clock_timestamp()
                """).param("id", claim.id()).param("token", claim.token()).param("policy", text.policyVersion())
                .param("model", text.model()).param("decision", evaluation.shadowDecision())
                .param("checks", json.writeValueAsString(evaluation.checks())).update();
        metrics.observation("photo", written == 1 ? evaluation.shadowDecision() : "lease_lost");
    }

    private static String imageReason(ImageObservation detail, ImageObservation thumbnail) {
        if (detail != null && !detail.safe()) return detail.categories().isEmpty() ? "unspecified_image_veto" : detail.categories().getFirst();
        if (thumbnail != null && !thumbnail.safe()) return thumbnail.categories().isEmpty() ? "unspecified_image_veto" : thumbnail.categories().getFirst();
        return "unspecified_image_veto";
    }

    private void addPhoto(String variant, Ocr result, ImageObservation image, Map<String, Object> fields, List<Check> checks) {
        String outcome;
        if (!image.checked() || (!image.safe() && image.categories().isEmpty())) outcome = "incomplete";
        else if (image.categories().stream().anyMatch(SEVERE_IMAGE_LABELS::contains)) outcome = "would_block";
        else outcome = "would_allow";
        List<String> reasons = !image.checked() ? List.of("image_unchecked")
                : !image.safe() && image.categories().isEmpty() ? List.of("unspecified_image_veto") : image.categories();
        checks.add(new Check(variant + "_image", outcome, reasons, image.scores(), image.checked() ? image.safe() : null));
        if (!result.content().isEmpty()) fields.put(variant + "_ocr", result.content());
        boolean completed = result.outcome().equals("read") || result.outcome().equals("empty");
        checks.add(new Check(variant + "_ocr", completed ? "checked" : "incomplete", List.of(result.outcome())));
    }

    static final class PpOcr {
        static final HttpClient HTTP = HttpClient.newBuilder().proxy(HttpClient.Builder.NO_PROXY)
                .connectTimeout(Duration.ofSeconds(2)).build();

        static Ocr read(Path path) {
            try {
                return read(HttpRequest.BodyPublishers.ofFile(path));
            } catch (IOException failure) {
                return new Ocr("", "ocr_failed");
            }
        }

        static Ocr read(HttpRequest.BodyPublisher jpeg) {
            try {
                var request = HttpRequest.newBuilder(URI.create("http://ppocr:8090/v1/text"))
                        .timeout(Duration.ofSeconds(5)).header("Content-Type", "image/jpeg")
                        .POST(jpeg).build();
                var response = HTTP.send(request, HttpResponse.BodyHandlers.limiting(
                        HttpResponse.BodyHandlers.ofByteArray(), OCR_BYTE_LIMIT));
                if (response.statusCode() == 422) return new Ocr("", "input_limit");
                if (response.statusCode() != 200 || !response.headers().firstValue("Content-Type")
                        .orElse("").equalsIgnoreCase("text/plain; charset=utf-8")) return new Ocr("", "ocr_failed");
                String value = new String(response.body(), StandardCharsets.UTF_8).strip();
                return new Ocr(value, value.isEmpty() ? "empty" : "read");
            } catch (HttpTimeoutException timeout) {
                return new Ocr("", "ocr_timeout");
            } catch (IOException failure) {
                return new Ocr("", "ocr_failed");
            } catch (InterruptedException interrupted) {
                Thread.currentThread().interrupt();
                return new Ocr("", "interrupted");
            }
        }
    }

    Ocr readOcr(Path path) {
        if (text.usesPpOcr()) return PpOcr.read(path);
        Process process = null;
        try {
            var builder = new ProcessBuilder("tesseract", path.toString(), "stdout", "-l", "eng")
                    .redirectError(ProcessBuilder.Redirect.DISCARD);
            builder.environment().clear();
            builder.environment().put("OMP_THREAD_LIMIT", "1");
            process = builder.start();
            process.getOutputStream().close();
            var stream = process.getInputStream();
            var reader = new FutureTask<>(() -> {
                try (stream) { return stream.readNBytes(OCR_BYTE_LIMIT + 1); }
            });
            Thread.startVirtualThread(reader);
            if (!process.waitFor(4, TimeUnit.SECONDS)) return new Ocr("", "ocr_timeout");
            byte[] bytes = reader.get(1, TimeUnit.SECONDS);
            if (bytes.length > OCR_BYTE_LIMIT) return new Ocr("", "input_limit");
            if (process.exitValue() != 0) return new Ocr("", "ocr_failed");
            String value = new String(bytes, StandardCharsets.UTF_8).strip();
            return new Ocr(value, value.isEmpty() ? "empty" : "read");
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            return new Ocr("", "interrupted");
        } catch (IOException | ExecutionException | TimeoutException failure) {
            return new Ocr("", "ocr_failed");
        } finally {
            if (process != null && process.isAlive()) process.destroyForcibly();
        }
    }
}
