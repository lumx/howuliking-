package app.howuliking;

import java.nio.file.Path;

import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

final class RoundApiExamples {
    private static final JsonNode FIXTURES = new ObjectMapper()
            .readTree(Path.of("..", "scripts", "fixtures", "round-api.json").toFile());

    private RoundApiExamples() {}

    static JsonNode example(String name) {
        return FIXTURES.required(name);
    }
}
