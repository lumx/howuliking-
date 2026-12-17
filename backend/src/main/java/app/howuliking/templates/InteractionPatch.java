package app.howuliking.templates;

import app.howuliking.generated.model.TemplateInteraction;
import com.fasterxml.jackson.annotation.JsonCreator;
import tools.jackson.databind.JsonNode;

/** Preserve explicit null for rating removal and reject coercion of other JSON types. */
public final class InteractionPatch extends TemplateInteraction {
    private final boolean ratingSpecified;

    @JsonCreator(mode = JsonCreator.Mode.DELEGATING)
    public InteractionPatch(JsonNode body) {
        if (!body.isObject() || body.isEmpty()) throw new IllegalArgumentException("Expected interaction fields");
        for (String key : body.propertyNames()) {
            var value = body.get(key);
            switch (key) {
                case "saved" -> {
                    if (!value.isBoolean() || !value.booleanValue()) throw new IllegalArgumentException("Cannot undo a save");
                    setSaved(true);
                }
                case "favourite" -> {
                    if (!value.isBoolean()) throw new IllegalArgumentException("Expected a boolean");
                    setFavourite(value.booleanValue());
                }
                case "stars" -> {
                    if (!value.isNull()) {
                        if (!value.isIntegralNumber() || !value.canConvertToInt()
                                || value.intValue() < 1 || value.intValue() > 5)
                            throw new IllegalArgumentException("Expected one to five stars");
                        setStars(value.intValue());
                    }
                }
                default -> throw new IllegalArgumentException("Unknown interaction");
            }
        }
        ratingSpecified = body.has("stars");
    }

    boolean ratingSpecified() {
        return ratingSpecified;
    }
}
