package app.howuliking.media;

import java.nio.file.Path;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import org.springframework.mock.env.MockEnvironment;
import tools.jackson.databind.ObjectMapper;

/** Replay the labelled fixture files through the Spring application's exact model adapter. */
public class NemotronReplay {
    public static void main(String[] args) {
        var json = new ObjectMapper();
        var env = new MockEnvironment();
        env.setActiveProfiles("local");
        var client = new ShadowTextClient(json, env, true, args[0], args[1], "llama.cpp-nemotron");
        for (String file : List.of(args).subList(2, args.length)) {
            for (var row : json.readTree(Path.of(file).toFile())) {
                var fields = new LinkedHashMap<String, Object>();
                fields.put("title", row.path("title").asString());
                fields.put("questions", List.of(row.path("question").asString()));
                for (String key : List.of("detail_ocr", "thumbnail_ocr")) {
                    String value = row.path(key).asString("");
                    if (!value.isBlank()) fields.put(key, value);
                }
                long start = System.nanoTime();
                var result = "ok".equals(row.path("ocr_status").asString("ok"))
                        ? client.classify(fields) : ShadowTextClient.Result.incomplete("ocr_failed");
                System.out.println(json.writeValueAsString(Map.of("id", row.path("id").asString(),
                        "expected", row.path("expected").asString(), "reason", result.reason(),
                        "decision", result.decision(), "ms", (System.nanoTime() - start) / 1_000_000)));
            }
        }
    }
}
