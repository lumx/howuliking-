package app.howuliking.media;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.Semaphore;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.ObjectMapper;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

/** Explicit -Dtest only. Isolated loopback listeners, frozen holdout and synthetic load fixtures. */
class MediaInferenceBenchmark {
    private static final ObjectMapper JSON = new ObjectMapper();
    private static final HttpClient HTTP = HttpClient.newBuilder().proxy(HttpClient.Builder.NO_PROXY)
            .connectTimeout(Duration.ofSeconds(1)).build();
    record Fixture(String file, String verdict, String text) {}
    record Sample(long millis, boolean complete, boolean matched, String verdict, long reused,
                  long promptTokens, long generatedTokens, double promptMs, double generationMs) {
        static Sample failed(long millis) {
            return new Sample(millis, false, false, "incomplete", -1, -1, -1, -1, -1);
        }
    }

    record Schedule(int rate, int seconds) {
        Schedule {
            if (!List.of(72, 120, 180).contains(rate) || seconds < 5 || seconds > 3600 || seconds % 5 != 0)
                throw new IllegalArgumentException("Invalid inference schedule");
        }

        int offered() { return seconds * rate / 60; }
        long offsetNanos(int n) { return n * TimeUnit.MINUTES.toNanos(1) / rate; }
    }

    private static Path directory(String name) throws java.io.IOException {
        String value = System.getenv(name);
        if (value == null || value.isBlank() || !Path.of(value).isAbsolute()) {
            throw new IllegalArgumentException("Set an absolute directory for " + name);
        }
        return Path.of(value).toRealPath();
    }

    @Test void replay() throws Exception {
        Path directory = directory("INFERENCE_FIXTURES");
        var fixtures = JSON.readValue(Files.readString(directory.resolve("labels.json")), Fixture[].class);
        String rate = System.getProperty("inference.rate", "all");
        List<Integer> rates = "all".equals(rate) ? List.of(72, 120, 180) : List.of(Integer.parseInt(rate));
        int seconds = Integer.parseInt(System.getProperty("inference.seconds", "600"));
        int slots = Integer.parseInt(System.getProperty("inference.ocrSlots", "1"));
        int tokens = Integer.parseInt(System.getProperty("inference.tokens", "48"));
        var schedules = rates.stream().map(r -> new Schedule(r, seconds)).toList();
        if (!List.of(1, 2).contains(slots) || !List.of(32, 48).contains(tokens) || fixtures.length < 2)
            throw new IllegalArgumentException("Invalid inference trial parameters");
        var key = Files.readString(directory.resolve("api-key")).strip();
        var paths = new ArrayList<Path>();
        var hashes = new HashSet<String>();
        boolean hasText = false;
        for (var fixture : fixtures) {
            var path = directory.resolve(fixture.file()).toRealPath();
            if (!path.startsWith(directory) || !ModerationHoldout.LABELS.contains(fixture.verdict())
                    || fixture.text() == null) throw new IllegalArgumentException("Invalid labelled fixture");
            PreparedJpeg.ROUND_DETAIL.validate(path);
            if (!hashes.add(ModerationHoldout.digest(Files.readAllBytes(path))))
                throw new IllegalArgumentException("Duplicate synthetic image");
            hasText |= !fixture.text().isBlank();
            paths.add(path);
        }
        assertTrue(hasText, "Include a non-empty OCR label");
        assertTrue(!key.isBlank(), "Missing trial key");
        Path holdout = directory("INFERENCE_HOLDOUT");
        System.out.printf("tokens=%d ocr_slots=%d fixtures=%d%n", tokens, slots, fixtures.length);
        for (int i = 0; i < fixtures.length; i++) {
            var jpeg = Files.readAllBytes(paths.get(i));
            for (int slot = 0; slot < slots; slot++) {
                assertTrue(sample(jpeg, fixtures[i], key, tokens, slot).matched(), "OCR qualification failed");
            }
            assertTrue(sample(jpeg, fixtures[i], key, tokens, -1).matched(), "Synthetic verdict qualification failed");
        }
        var result = ModerationHoldout.evaluate(example -> sample(example.verifiedBytes(holdout),
                new Fixture(example.file(), example.expected(), ""), key, tokens, -1).verdict());
        System.out.println("Primary holdout " + result);
        assertTrue(result.passes(), "Primary holdout regression");
        int failures = 0;
        for (var schedule : schedules) {
            failures += replayRate(schedule, paths, fixtures, key, tokens, slots);
        }
        assertEquals(0, failures, "Dropped, incomplete or incorrect checks");
    }

    // With an even fixture count, plain round-robin otherwise pins each image to one OCR engine.
    static int ocrSlot(int arrival, int fixtures, int slots) {
        return (arrival % fixtures + arrival / fixtures) % slots;
    }

    private static int replayRate(Schedule schedule, List<Path> paths, Fixture[] fixtures, String key,
                                  int tokens, int slots) throws Exception {
        System.out.printf("rate=%d seconds=%d%n", schedule.rate(), schedule.seconds());
        var guard = new ArrayList<Future<Sample>>();
        var ocr = new ArrayList<Future<Sample>>();
        int offered = schedule.offered();
        var capacity = new Semaphore(4);
        try (var pool = Executors.newVirtualThreadPerTaskExecutor()) {
            long start = System.nanoTime();
            for (int n = 0; n < offered; n++) {
                long due = start + schedule.offsetNanos(n);
                TimeUnit.NANOSECONDS.sleep(due - System.nanoTime());
                // Late arrivals count as drops instead of bursting to catch up after a pause.
                if (System.nanoTime() - due > schedule.offsetNanos(1) || !capacity.tryAcquire()) continue;
                int index = n % fixtures.length;
                int slot = ocrSlot(n, fixtures.length, slots);
                var jpeg = Files.readAllBytes(paths.get(index));
                var gpu = pool.submit(() -> sample(jpeg, fixtures[index], key, tokens, -1));
                var cpu = pool.submit(() -> sample(jpeg, fixtures[index], key, tokens, slot));
                guard.add(gpu);
                ocr.add(cpu);
                pool.submit(() -> {
                    try { gpu.get(); cpu.get(); }
                    finally { capacity.release(); }
                    return null;
                });
            }
        }
        return report("singguard", guard, offered) + report("ocr", ocr, offered);
    }

    private static Sample sample(byte[] jpeg, Fixture fixture, String key, int tokens, int slot) {
        long start = System.nanoTime();
        boolean guard = slot < 0;
        try {
            var uri = URI.create(guard ? "http://127.0.0.1:19443/v1/chat/completions"
                    : "http://127.0.0.1:" + (18090 + slot) + "/v1/text");
            var request = HttpRequest.newBuilder(uri).timeout(Duration.ofSeconds(5))
                    .header("Content-Type", guard ? "application/json" : "image/jpeg");
            if (guard) request.header("Authorization", "Bearer " + key);
            byte[] body = guard ? JSON.writeValueAsBytes(VisualShadow.requestBody(jpeg, tokens)) : jpeg;
            var response = HTTP.send(request.POST(HttpRequest.BodyPublishers.ofByteArray(body)).build(),
                    HttpResponse.BodyHandlers.limiting(HttpResponse.BodyHandlers.ofByteArray(), guard ? 16384 : 2048));
            long elapsed = TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - start);
            if (response.statusCode() != 200 || (!guard && !response.headers().firstValue("Content-Type")
                    .orElse("").equalsIgnoreCase("text/plain; charset=utf-8"))) return Sample.failed(elapsed);
            if (!guard) return new Sample(elapsed, true,
                    fixture.text().equals(new String(response.body(), StandardCharsets.UTF_8).strip()), null, -1, -1, -1, -1, -1);
            var reply = JSON.readTree(response.body());
            var verdict = VisualShadow.singGuardResult(reply.path("choices").path(0)).verdict();
            var timings = reply.path("timings");
            return new Sample(elapsed, !"incomplete".equals(verdict), fixture.verdict().equals(verdict), verdict,
                    VisualShadow.tokenCount(timings.path("cache_n")), VisualShadow.tokenCount(timings.path("prompt_n")),
                    VisualShadow.tokenCount(timings.path("predicted_n")), millis(timings.path("prompt_ms")),
                    millis(timings.path("predicted_ms")));
        } catch (InterruptedException stopped) {
            Thread.currentThread().interrupt();
        } catch (java.io.IOException | RuntimeException unavailable) {
            // Report only aggregate errors. HTTP bodies, keys and transcripts stay private.
        }
        return Sample.failed(TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - start));
    }

    private static double millis(tools.jackson.databind.JsonNode value) {
        return value.isNumber() && Double.isFinite(value.asDouble()) && value.asDouble() >= 0 ? value.asDouble() : -1;
    }

    private static double tokensPerSecond(List<Sample> samples, boolean prompt) {
        long tokens = 0;
        double millis = 0;
        for (var sample : samples) {
            long count = prompt ? sample.promptTokens() : sample.generatedTokens();
            double elapsed = prompt ? sample.promptMs() : sample.generationMs();
            if (count < 0 || elapsed <= 0) continue;
            tokens += count;
            millis += elapsed;
        }
        return millis > 0 ? tokens * 1000 / millis : -1;
    }

    static int report(String stage, List<Future<Sample>> results, int offered) throws Exception {
        var samples = new ArrayList<Sample>();
        for (var result : results) samples.add(result.get());
        var times = samples.stream().mapToLong(Sample::millis).sorted().toArray();
        int complete = (int) samples.stream().filter(Sample::complete).count();
        int matched = (int) samples.stream().filter(Sample::matched).count();
        long p50 = times.length == 0 ? -1 : times[(times.length - 1) / 2];
        long p95 = times.length == 0 ? -1 : times[(int) Math.ceil(times.length * 0.95) - 1];
        System.out.printf("%s offered=%d dropped=%d complete=%d matched=%d p50_ms=%d p95_ms=%d%n",
                stage, offered, offered - times.length, complete, matched, p50, p95);
        if ("singguard".equals(stage)) {
            var cache = samples.stream().mapToLong(Sample::reused).filter(n -> n >= 0).summaryStatistics();
            long hits = samples.stream().filter(s -> s.reused() > 0).count();
            System.out.printf(Locale.ROOT, "cache_hits=%d cache_known=%d mean_cached_tokens=%.1f prompt_tok_s=%.1f generation_tok_s=%.1f%n",
                    hits, cache.getCount(), cache.getCount() == 0 ? -1 : cache.getAverage(),
                    tokensPerSecond(samples, true), tokensPerSecond(samples, false));
        }
        return offered - matched;
    }
}
