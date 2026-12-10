package app.howuliking.media;

import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

import app.howuliking.generated.model.ModerationCategoryScore;

/** Bounded, allowlisted result from the private image model. */
public record ImageObservation(boolean safe, boolean checked, List<String> categories,
                        Map<String, ModerationCategoryScore> scores) {
    static final Set<String> CANONICAL_CATEGORIES = Set.of(
            "nudity", "sexual_activity", "suggestive", "violence", "gore", "weapons", "hate_symbols",
            "drugs", "self_harm", "alcohol", "tobacco");

    public static String categoryForMetrics(String category) {
        return category != null && CANONICAL_CATEGORIES.contains(category) ? category : "unspecified";
    }

    public ImageObservation(boolean safe, boolean checked, List<String> categories) {
        this(safe, checked, categories, Map.of());
    }

    public ImageObservation {
        var canonical = new LinkedHashSet<String>();
        if (categories != null) categories.stream().filter(CANONICAL_CATEGORIES::contains).forEach(canonical::add);
        categories = List.copyOf(canonical);

        var boundedScores = new LinkedHashMap<String, ModerationCategoryScore>();
        if (scores != null) {
            scores.forEach((name, score) -> {
                if (CANONICAL_CATEGORIES.contains(name) && score != null) boundedScores.put(name, score);
            });
        }
        scores = Map.copyOf(boundedScores);
    }
}
