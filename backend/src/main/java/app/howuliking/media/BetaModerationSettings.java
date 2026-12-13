package app.howuliking.media;

import java.util.List;
import java.util.Map;
import java.util.Objects;

import app.howuliking.generated.model.ModerationImageEvidence;

/** Owner settings are part of the same immutable revision as the phrase rules. */
public record BetaModerationSettings(boolean allowSelfRating, InsultScope insultScope, Map<String, Integer> cutoffs) {
    public enum InsultScope { DISCOVER, TEMPLATES, ALL }
    public static final List<String> CATEGORIES = ImageObservation.CANONICAL_CATEGORIES.stream().sorted().toList();
    public static final BetaModerationSettings DEFAULTS = new BetaModerationSettings(true, InsultScope.DISCOVER, Map.of());

    public BetaModerationSettings {
        Objects.requireNonNull(insultScope);
        cutoffs = Map.copyOf(cutoffs);
        if (!CATEGORIES.containsAll(cutoffs.keySet()) || cutoffs.values().stream().anyMatch(n -> n < 1 || n > 100)) {
            throw new IllegalArgumentException("Invalid photo cutoff.");
        }
    }

    /** Additional thresholds are evaluated against the raw model evidence on every retry. */
    boolean blocks(ModerationImageEvidence image) {
        if ("flag".equals(image.getOutcome())) return true;
        if (!"allow".equals(image.getOutcome()) || image.getScores() == null) return false;
        for (var entry : cutoffs.entrySet()) {
            var score = image.getScores().get(entry.getKey());
            if (score != null && score.getConfidence() != null && score.getConfidence() >= entry.getValue() / 100d)
                return true;
        }
        return false;
    }
}
