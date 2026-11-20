package app.howuliking;

import java.time.OffsetDateTime;
import java.util.UUID;

public record PageAnchor(OffsetDateTime time, UUID id) {
    public static PageAnchor parse(String value) {
        var fields = value.split("~", -1);
        if (fields.length != 2) {
            throw new IllegalArgumentException("Invalid page anchor");
        }
        return new PageAnchor(OffsetDateTime.parse(fields[0]), UUID.fromString(fields[1]));
    }

    public String encode() {
        return time + "~" + id;
    }
}
