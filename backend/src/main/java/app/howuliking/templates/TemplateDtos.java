package app.howuliking.templates;

import java.util.List;
import java.util.Set;
import java.util.UUID;

record TemplateView(UUID id, String name, String description, String shareId, List<String> questions,
                    boolean builtIn, boolean listed, boolean everListed, boolean borrowed, UUID sourceId, Set<String> tagIds, long editRevision, UUID coverId) {}
record TemplateRequest(String name, String description, List<String> questions, Set<String> tagIds, UUID sourceId,
                       String visibility, UUID coverId, boolean removeCover) {
    TemplateRequest(String name, String description, List<String> questions, Set<String> tags, UUID source, String visibility) {
        this(name, description, questions, tags, source, visibility, null, false);
    }
}
