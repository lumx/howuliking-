package app.howuliking.media;

import app.howuliking.OutboundTimeouts;
import app.howuliking.generated.model.*;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.nio.file.Path;
import java.util.*;
import org.springframework.mock.env.MockEnvironment;
import tools.jackson.databind.ObjectMapper;

/** Synthetic benchmark bridge. Run through compare.py, outside the application. */
public class Pipeline {
    public static void main(String[] args) throws Exception {
        var json = new ObjectMapper();
        var env = new MockEnvironment();
        env.setActiveProfiles("local");
        var images = new OpenModerateClient("http://127.0.0.1:" + args[0],
                System.getenv().getOrDefault("PAIRED_IMAGE_KEY", "paired-local-fixture"),
                env, new OutboundTimeouts(8000, 3000, 15000, 3000, 3000), json);
        String model = args.length > 2 ? args[2] : "gemma3:4b";
        String runtime = args.length > 3 ? args[3] : "ollama";
        var text = new ShadowTextClient(json, env, true, "http://127.0.0.1:" + args[1], model, runtime);

        class Measured extends ShadowModeration {
            Ocr transcription;
            final Map<Path, Ocr> externalOcr = new HashMap<>();
            Measured() { super(null, json, text, new ShadowMetrics(new SimpleMeterRegistry(), io.opentelemetry.api.OpenTelemetry.noop()), true); }
            @Override Ocr readOcr(Path path) {
                transcription = externalOcr.get(path);
                if (transcription == null) transcription = super.readOcr(path);
                return transcription;
            }
        }
        var pipeline = new Measured();
        var prompt = ShadowTextClient.class.getDeclaredField("POLICY_PROMPT");
        var reasons = ShadowTextClient.class.getDeclaredField("REASONS");
        prompt.setAccessible(true);
        reasons.setAccessible(true);
        System.out.println("PAIR " + json.writeValueAsString(Map.of("policy", prompt.get(null), "reasons", reasons.get(null))));
        var reader = new BufferedReader(new InputStreamReader(System.in));
        String line;
        while ((line = reader.readLine()) != null) {
            var c = json.readTree(line);
            var path = Path.of(c.get("path").asString());
            var file = new MediaUploadFile(Math.toIntExact(java.nio.file.Files.size(path)), c.path("main_sha").asString("same-test-file"));
            var round = new QueuedRoundInput().title(c.get("title").asString()).questions(List.of(c.get("question").asString()));
            var input = new MediaUploadInput(MediaUploadKind.ROUND, file).round(round);
            Path thumb = null;
            if (c.has("thumb")) {
                thumb = Path.of(c.get("thumb").asString());
                input.thumbnail(new MediaUploadFile(Math.toIntExact(java.nio.file.Files.size(thumb)), c.get("thumb_sha").asString()));
            }
            pipeline.externalOcr.clear();
            for (var field : c.path("external_ocr").properties()) {
                var value = field.getValue();
                pipeline.externalOcr.put(Path.of(field.getKey()), new ShadowModeration.Ocr(
                        value.path("content").asString(), value.path("outcome").asString()));
            }
            var payload = new MediaUploads.Payload(input, Set.of());
            long start = System.nanoTime();
            var image = images.observe(path);
            var thumbImage = thumb == null ? null : images.observe(thumb);
            var evaluation = pipeline.evaluatePhoto(payload, path, thumb, image, thumbImage);
            var result = new LinkedHashMap<String, Object>();
            result.put("seconds", (System.nanoTime() - start) / 1.0e9);
            result.put("decision", evaluation.shadowDecision());
            result.put("checks", evaluation.checks());
            result.put("publicationDecision", evaluation.decision());
            result.put("reason", evaluation.reason());
            result.put("transcription", pipeline.transcription.content());
            System.out.println("PAIR " + json.writeValueAsString(result));
        }
    }
}
