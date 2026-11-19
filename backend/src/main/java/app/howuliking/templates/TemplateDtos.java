package app.howuliking.templates;

import java.time.OffsetDateTime;
import java.util.List;
import java.util.UUID;

record TemplateView(UUID id, String name, String description, String visibility,
                    String shareId, List<String> questions, OffsetDateTime createdAt,
                    OffsetDateTime updatedAt, boolean builtIn) {
    TemplateView(UUID id, String name, String description, String visibility,
                 String shareId, List<String> questions, OffsetDateTime createdAt,
                 OffsetDateTime updatedAt) {
        this(id, name, description, visibility, shareId, questions, createdAt, updatedAt, false);
    }
}
record TemplateRequest(String name, String description, List<String> questions) {}
