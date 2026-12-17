package app.howuliking.people;

import app.howuliking.generated.model.GroupChanges;
import app.howuliking.generated.model.GroupEdit;
import app.howuliking.generated.model.GroupInput;
import tools.jackson.core.JsonParser;
import tools.jackson.databind.DeserializationContext;
import tools.jackson.databind.ValueDeserializer;

/** The generated V1 models default missing arrays to empty lists. Only an explicit [] may clear a group. */
public final class GroupEditReader extends ValueDeserializer<GroupEdit> {
    @Override
    public GroupEdit deserialize(JsonParser parser, DeserializationContext context) {
        var body = context.readTree(parser);
        var replacement = body.path("replacement");
        var delta = body.path("delta");
        if (body.size() == 1 && replacement.path("memberIds").isArray()
                && !replacement.has("add") && !replacement.has("remove")) {
            return new GroupEdit().replacement(context.readTreeAsValue(replacement, GroupInput.class));
        }
        if (body.size() == 1 && delta.path("add").isArray() && delta.path("remove").isArray()
                && !delta.has("memberIds")) {
            return new GroupEdit().delta(context.readTreeAsValue(delta, GroupChanges.class));
        }
        return context.reportInputMismatch(GroupEdit.class, "Supply one complete replacement or membership delta");
    }
}
