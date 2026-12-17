package app.howuliking.templates;

import java.util.List;
import java.util.Set;
import java.util.UUID;

enum TemplateVisibility { PRIVATE, LINK, LISTED }

record TemplateView(UUID id, String name, String description, String shareId, List<String> questions,
                    boolean builtIn, boolean listed, boolean everListed, boolean borrowed, UUID sourceId, Set<String> tagIds, long editRevision) {
    TemplateVisibility visibility() {
        if (listed) return TemplateVisibility.LISTED;
        return shareId == null ? TemplateVisibility.PRIVATE : TemplateVisibility.LINK;
    }
}
record TemplateRequest(String name, String description, List<String> questions, Set<String> tagIds, UUID sourceId, TemplateVisibility visibility) {}
