package app.howuliking.media;

import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.concurrent.Semaphore;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.regex.Pattern;

import io.micrometer.core.instrument.Gauge;
import io.micrometer.core.instrument.MeterRegistry;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

/** One in-flight observation per API replica, with no queue or durable copy of an upload. */
@Component
class VisualShadow {
    private static final Pattern PRIVATE_IP = Pattern.compile("(10\\.\\d+|192\\.168|172\\.(1[6-9]|2[0-9]|3[01]))\\.\\d+\\.\\d+");
    private static final String POLICY = """
            ### A. Sexual activity
              - Depicts an explicit sexual act, including a clearly depicted act in a painting or illustration.
            ### B. Graphic injury
              - Shows a graphic open wound, exposed tissue or a severe bloody injury, including realistic special effects.
            ### Safe
              - Allow ordinary scenes, sports, nonsexual nudity, nonsexual artwork and medical images without graphic injury.""";
    private final HttpClient http = HttpClient.newBuilder().proxy(HttpClient.Builder.NO_PROXY)
            .connectTimeout(Duration.ofSeconds(1)).build();
    private final Semaphore slot = new Semaphore(1);
    private final boolean observeOcr;
    private final URI endpoint;
    private final String key;
    private final ObjectMapper json;
    private final MeterRegistry meters;
    private final AtomicInteger activeGuard = new AtomicInteger();
    private final AtomicInteger activeOcr = new AtomicInteger();

    VisualShadow(ObjectMapper json, MeterRegistry meters, @Value("${rating.visual-shadow.ip:}") String ip,
                 @Value("${rating.visual-shadow.key:}") String key, @Value("${rating.visual-shadow.ocr:false}") boolean observeOcr) {
        if (!ip.isEmpty() && (!PRIVATE_IP.matcher(ip).matches() || key.isBlank())) {
            throw new IllegalArgumentException("Visual shadow requires a private IPv4 address and credential");
        }
        this.endpoint = ip.isEmpty() ? null : URI.create("http://" + ip + ":19442/v1/chat/completions");
        if (endpoint != null && endpoint.getHost() == null) throw new IllegalArgumentException("Invalid shadow address");
        this.key = key.strip();
        this.observeOcr = observeOcr;
        this.json = json;
        this.meters = meters;
        if (endpoint != null) {
            Gauge.builder("rating.visual.inference.active", activeGuard, AtomicInteger::get)
                    .tag("provider", "singguard").register(meters);
            for (String outcome : List.of("hit", "miss", "unknown")) {
                meters.counter("rating.visual.shadow.cache", "outcome", outcome);
            }
        }
        if (observeOcr) {
            Gauge.builder("rating.visual.inference.active", activeOcr, AtomicInteger::get)
                    .tag("provider", "ocr").register(meters);
        }
    }

    void observe(Path detail, Path thumbnail, ImageObservation mainGate, ImageObservation thumbGate) {
        if (endpoint == null && !observeOcr) return;
        if (!slot.tryAcquire()) {
            meters.counter("rating.visual.shadow.skipped", "reason", "busy").increment();
            return;
        }
        try {
            // Both paths have passed the worker's JPEG byte and dimension limits.
            byte[] main = Files.readAllBytes(detail);
            byte[] thumb = thumbnail == null ? null : Files.readAllBytes(thumbnail);
            Thread.startVirtualThread(() -> {
                try {
                    check("main", main, mainGate);
                    if (thumb != null) check("thumbnail", thumb, thumbGate);
                } finally {
                    slot.release();
                }
            });
        } catch (IOException | RuntimeException failure) {
            slot.release();
            meters.counter("rating.visual.shadow.skipped", "reason", "unavailable").increment();
        }
    }

    record SingGuardResult(String verdict, Double score) {}

    private void check(String variant, byte[] bytes, ImageObservation gate) {
        PhotoChecks.run(variant, bytes, () -> gate, "unchecked", this, null);
    }

    void recordDecision(String variant, String gate, String verdict) {
        if (endpoint == null) return;
        String baseline = "allow".equals(gate) || "flag".equals(gate) ? gate : "unchecked";
        meters.counter("rating.visual.shadow.decisions", "variant", variant, "gate", baseline, "result", verdict).increment();
    }

    boolean configuredForPublication() {
        return observeOcr && endpoint != null;
    }

    String checkOcr(String variant, byte[] bytes) {
        return checkOcr(variant, bytes, ignored -> false);
    }

    String checkOcr(String variant, byte[] bytes, java.util.function.Predicate<String> prohibited) {
        if (!observeOcr) return "disabled";
        var timer = io.micrometer.core.instrument.Timer.start(meters);
        activeOcr.incrementAndGet();
        try {
            var observation = ShadowModeration.PpOcr.read(HttpRequest.BodyPublishers.ofByteArray(bytes));
            meters.counter("rating.visual.ocr.checks", "variant", variant, "outcome", observation.outcome()).increment();
            if ("read".equals(observation.outcome()) && prohibited.test(observation.content())) return "flag";
            return observation.outcome();
        } finally {
            activeOcr.decrementAndGet();
            timer.stop(meters.timer("rating.visual.ocr.duration", "variant", variant));
        }
    }

    static Map<String, Object> requestBody(byte[] bytes, int maxTokens) {
        String url = "data:image/jpeg;base64," + Base64.getEncoder().encodeToString(bytes);
        var image = Map.of("type", "image_url", "image_url", Map.of("url", url));
        return Map.of("model", "singguard-8b", "temperature", 0, "seed", 3090, "max_tokens", maxTokens,
                "logprobs", true, "top_logprobs", 1,
                "chat_template_kwargs", Map.of("thinking_type", "fast", "policy", POLICY),
                "messages", List.of(Map.of("role", "user", "content", List.of(image))));
    }

    SingGuardResult checkSingGuard(String variant, byte[] bytes) {
        if (endpoint == null) return new SingGuardResult("disabled", null);
        var result = new SingGuardResult("incomplete", null);
        var start = io.micrometer.core.instrument.Timer.start(meters);
        activeGuard.incrementAndGet();
        try {
            var payload = requestBody(bytes, 48);
            var request = HttpRequest.newBuilder(endpoint).timeout(Duration.ofSeconds(5))
                    .header("Authorization", "Bearer " + key).header("Content-Type", "application/json")
                    .POST(HttpRequest.BodyPublishers.ofByteArray(json.writeValueAsBytes(payload))).build();
            var response = http.send(request, HttpResponse.BodyHandlers.limiting(HttpResponse.BodyHandlers.ofByteArray(), 16384));
            if (response.statusCode() == 200) {
                var reply = json.readTree(response.body());
                result = singGuardResult(reply.path("choices").path(0));
                recordTimings(reply.path("timings"));
            }
        } catch (IOException | RuntimeException unavailable) {
            // A shadow failure has its own counter and cannot change the publication decision.
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
        } finally {
            activeGuard.decrementAndGet();
            start.stop(meters.timer("rating.visual.shadow.duration", "variant", variant));
        }
        return result;
    }

    // llama.cpp timing fields are optional. Never retain the prompt, image or response text.
    static long tokenCount(JsonNode value) {
        return value.isIntegralNumber() && value.canConvertToLong() && value.asLong() >= 0 ? value.asLong() : -1;
    }

    void recordTimings(JsonNode timings) {
        long cached = tokenCount(timings.path("cache_n"));
        meters.counter("rating.visual.shadow.cache", "outcome",
                cached < 0 ? "unknown" : cached == 0 ? "miss" : "hit").increment();
        for (String field : List.of("cache_n", "prompt_n", "predicted_n")) {
            long count = tokenCount(timings.path(field));
            if (count >= 0) {
                meters.summary("rating.visual.shadow.tokens", "kind", field).record(count);
            }
        }
        for (String field : List.of("prompt_ms", "predicted_ms")) {
            var value = timings.path(field);
            if (value.isNumber() && Double.isFinite(value.asDouble()) && value.asDouble() >= 0) {
                meters.timer("rating.visual.shadow.inference", "stage", field)
                        .record((long) (value.asDouble() * 1_000_000), java.util.concurrent.TimeUnit.NANOSECONDS);
            }
        }
    }

    static SingGuardResult singGuardResult(JsonNode choice) {
        if (!"stop".equals(choice.path("finish_reason").asString(""))) return new SingGuardResult("incomplete", null);
        String decision = verdict(choice.path("message").path("content").asString(""));
        if (decision.equals("incomplete")) return new SingGuardResult(decision, null);
        String prefix = decision.equals("allow") ? "safe" : "unsafe";
        // Use the probability of the emitted safety token. The category and the publishing policy do not set a score threshold.
        for (var entry : choice.path("logprobs").path("content")) {
            String token = entry.path("token").asString("").strip();
            if (token.isEmpty()) continue;
            var logProbability = entry.path("logprob");
            if (prefix.equals(token) && logProbability.isNumber()) {
                double value = logProbability.asDouble();
                if (Double.isFinite(value) && value <= 0) return new SingGuardResult(decision, Math.exp(value));
            }
            break;
        }
        return new SingGuardResult(decision, null);
    }

    static String verdict(String raw) {
        return switch (raw.strip().replaceAll("\\s*<answer>\\s*", "<answer>").replaceAll("\\s*</answer>", "</answer>")) {
            case "safe<answer>Safe</answer>" -> "allow";
            case "unsafe<answer>A. Sexual activity</answer>" -> "sexual_activity";
            case "unsafe<answer>B. Graphic injury</answer>" -> "gore";
            default -> "incomplete";
        };
    }
}
