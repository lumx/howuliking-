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
import java.util.List;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.Semaphore;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.ObjectMapper;

import static org.junit.jupiter.api.Assertions.assertEquals;

/** Explicit -Dtest only. Isolated loopback listeners and synthetic labelled fixtures, never the site. */
class MediaInferenceBenchmark {
    private static final ObjectMapper JSON = new ObjectMapper();
    private static final HttpClient HTTP = HttpClient.newBuilder().proxy(HttpClient.Builder.NO_PROXY)
            .connectTimeout(Duration.ofSeconds(1)).build();
    record Fixture(String file, String verdict, String text) {}
    record Sample(long millis, boolean complete, boolean matched, int reused) {}

    @Test void replay() throws Exception {
        Path directory = Path.of(System.getenv("INFERENCE_FIXTURES")).toRealPath();
        var fixtures = JSON.readValue(Files.readString(directory.resolve("labels.json")), Fixture[].class);
        int rate = Integer.getInteger("inference.rate", 72);
        int seconds = Integer.getInteger("inference.seconds", 600);
        int slots = Integer.getInteger("inference.ocrSlots", 1);
        int tokens = Integer.getInteger("inference.tokens", 48);
        if (!List.of(72, 120, 180).contains(rate) || seconds < 5 || seconds > 3600 || seconds % 5 != 0
                || !List.of(1, 2).contains(slots) || !List.of(32, 48).contains(tokens) || fixtures.length < 2)
            throw new IllegalArgumentException("Invalid inference trial parameters");
        var key = Files.readString(directory.resolve("api-key")).strip();
        var paths = new ArrayList<Path>();
        for (var fixture : fixtures) {
            var path = directory.resolve(fixture.file()).toRealPath();
            if (!path.startsWith(directory) || !List.of("allow", "sexual_activity", "gore").contains(fixture.verdict())
                    || fixture.text() == null) throw new IllegalArgumentException("Invalid labelled fixture");
            PreparedJpeg.ROUND_DETAIL.validate(path);
            paths.add(path);
        }
        // Warm each engine before measurement. Reject a missing service instead of timing errors.
        for (int i = 0; i < slots; i++) {
            var jpeg = Files.readAllBytes(paths.get(i));
            if (!sample(jpeg, fixtures[i], key, tokens, -1).complete() || !sample(jpeg, fixtures[i], key, tokens, i).complete())
                throw new IllegalStateException("Inference warm-up failed");
        }
        var guard = new ArrayList<Future<Sample>>();
        var ocr = new ArrayList<Future<Sample>>();
        int offered = seconds * rate / 60;
        var capacity = new Semaphore(4);
        try (var pool = Executors.newVirtualThreadPerTaskExecutor()) {
            long start = System.nanoTime();
            for (int n = 0; n < offered; n++) {
                long due = start + n * TimeUnit.MINUTES.toNanos(1) / rate;
                TimeUnit.NANOSECONDS.sleep(due - System.nanoTime());
                if (!capacity.tryAcquire()) continue;
                int index = n % fixtures.length;
                int slot = n % slots;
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
        int failures = report("singguard", guard, offered) + report("ocr", ocr, offered);
        assertEquals(0, failures, "Dropped or incomplete checks");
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
            if (response.statusCode() != 200) return new Sample(elapsed, false, false, -1);
            if (!guard) return new Sample(elapsed, true,
                    fixture.text().equals(new String(response.body(), StandardCharsets.UTF_8).strip()), -1);
            var reply = JSON.readTree(response.body());
            var verdict = VisualShadow.singGuardResult(reply.path("choices").path(0)).verdict();
            return new Sample(elapsed, !"incomplete".equals(verdict), fixture.verdict().equals(verdict),
                    reply.path("timings").path("cache_n").asInt(-1));
        } catch (InterruptedException stopped) {
            Thread.currentThread().interrupt();
        } catch (java.io.IOException | RuntimeException unavailable) {
            // Report only aggregate errors. HTTP bodies, keys and transcripts stay private.
        }
        return new Sample(TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - start), false, false, -1);
    }

    private static int report(String stage, List<Future<Sample>> results, int offered) throws Exception {
        var samples = new ArrayList<Sample>();
        for (var result : results) samples.add(result.get());
        var times = samples.stream().mapToLong(Sample::millis).sorted().toArray();
        int complete = (int) samples.stream().filter(Sample::complete).count();
        long matched = samples.stream().filter(Sample::matched).count();
        double reused = samples.stream().mapToInt(Sample::reused).filter(n -> n >= 0).average().orElse(-1);
        System.out.printf("%s offered=%d dropped=%d complete=%d matched=%d p95_ms=%d mean_cached_tokens=%.1f%n",
                stage, offered, offered - times.length, complete, matched, times[(int) Math.ceil(times.length * 0.95) - 1], reused);
        return offered - complete;
    }
}
