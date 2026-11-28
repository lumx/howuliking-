package app.howuliking.media;

import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/** Bounded, allowlisted result from the private image model. */
public record ImageObservation(boolean safe, boolean checked, List<String> categories,
                        Map<String, Score> scores) {
    static final Set<String> CANONICAL_CATEGORIES = Set.of(
            "nudity", "sexual_activity", "suggestive", "violence", "gore", "weapons", "hate_symbols",
            "drugs", "self_harm", "alcohol", "tobacco");

    public record Score(double confidence, double threshold) {
        public Score {
            if (!Double.isFinite(confidence) || confidence < 0 || confidence > 1
                    || !Double.isFinite(threshold) || threshold < 0 || threshold > 1) {
                throw new IllegalArgumentException("Image moderation score is outside [0, 1]");
            }
        }
    }

    public ImageObservation(boolean safe, boolean checked, List<String> categories) {
        this(safe, checked, categories, Map.of());
    }

    public ImageObservation {
        var canonical = new LinkedHashSet<String>();
        if (categories != null) categories.stream().filter(CANONICAL_CATEGORIES::contains).forEach(canonical::add);
        categories = List.copyOf(canonical);

        var boundedScores = new LinkedHashMap<String, Score>();
        if (scores != null) {
            scores.forEach((name, score) -> {
                if (CANONICAL_CATEGORIES.contains(name) && score != null) boundedScores.put(name, score);
            });
        }
        scores = Map.copyOf(boundedScores);
    }
}
