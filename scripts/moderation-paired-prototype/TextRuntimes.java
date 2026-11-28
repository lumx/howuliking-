package app.howuliking.media;

import java.nio.file.Path;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.springframework.mock.env.MockEnvironment;
import tools.jackson.databind.ObjectMapper;

/** A paired, text-only replay of the checked-in synthetic corpus via the two real adapters. */
public class TextRuntimes {
    public static void main(String[] args) throws Exception {
        var json = new ObjectMapper();
        var env = new MockEnvironment();
        env.setActiveProfiles("local");
        var runtimes = List.of("ollama", "llama.cpp");
        var clients = List.of(
                new ShadowTextClient(json, env, true, args[0], args[2], runtimes.get(0)),
                new ShadowTextClient(json, env, true, args[1], args[2], runtimes.get(1)));
        var cases = json.readTree(Path.of("scripts/fixtures/moderation-prototype-cases.json").toFile());
        for (var client : clients) {
            var warmup = client.classify(Map.of("title", "Warm up", "questions", List.of("How was the music?")));
            if (warmup.decision().equals("incomplete")) throw new IllegalStateException("Warm-up: " + warmup.reason());
        }
        for (int pass = 0; pass < 2; pass++) {
            for (int i = 0; i < cases.size(); i++) {
                int index = pass == 0 ? i : cases.size() - 1 - i;
                var item = cases.get(index);
                var fields = new LinkedHashMap<String, Object>();
                fields.put("title", item.get("title").asString());
                fields.put("questions", List.of(item.get("question").asString()));
                if (item.has("card")) fields.put("detail_ocr", item.get("card").asString());
                for (int j = 0; j < clients.size(); j++) {
                    int arm = (index + pass + j) % clients.size();
                    long start = System.nanoTime();
                    var result = clients.get(arm).classify(fields);
                    double milliseconds = (System.nanoTime() - start) / 1.0e6;
                    System.out.println(json.writeValueAsString(Map.of("pass", pass + 1, "runtime", runtimes.get(arm),
                            "case", item.get("id").asString(), "expected", item.get("expected").asString(),
                            "decision", result.decision(), "reason", result.reason(), "ms", milliseconds)));
                }
            }
        }
    }
}
