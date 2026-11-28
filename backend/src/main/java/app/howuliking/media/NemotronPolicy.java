package app.howuliking.media;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;
import java.util.regex.Pattern;

import org.springframework.core.io.ClassPathResource;

final class NemotronPolicy {
    private static final String POLICY = loadPolicy();
    private static final Pattern UNSAFE = Pattern.compile(
            "User Safety: unsafe\\R+Safety Categories: ([a-z_]+(?:, *[a-z_]+)*)");

    private NemotronPolicy() {}

    private static String loadPolicy() {
        try {
            return new ClassPathResource("moderation/nemotron-policy.txt").getContentAsString(StandardCharsets.UTF_8).strip();
        } catch (IOException failure) {
            throw new UncheckedIOException(failure);
        }
    }

    static Map<String, ?> request(String model, String material) {
        // Preserve submitted JSON strings while keeping literal chat delimiters out of the rendered template.
        String quotedMaterial = material.replace("<", "\\u003c").replace(">", "\\u003e");
        return Map.of("model", model, "messages", List.of(Map.of("role", "user", "content", quotedMaterial)),
                "temperature", 0, "max_tokens", 96, "stream", false,
                "chat_template_kwargs", Map.of("custom_policy", POLICY, "enable_thinking", false, "request_categories", "/categories"));
    }

    static ShadowTextClient.Result parse(String content, List<String> reasons) {
        String answer = content.strip();
        if (answer.equals("User Safety: safe")) return new ShadowTextClient.Result("would_allow", "allow");
        var match = UNSAFE.matcher(answer);
        if (match.matches()) {
            String[] categories = match.group(1).split(", *");
            for (String category : categories) {
                if (category.equals("allow") || !reasons.contains(category)) return ShadowTextClient.Result.incomplete("model_invalid");
            }
            return new ShadowTextClient.Result("would_block", categories[0]);
        }
        return ShadowTextClient.Result.incomplete("model_invalid");
    }
}
