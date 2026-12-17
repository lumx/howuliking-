package app.howuliking;

import java.time.OffsetDateTime;
import java.util.UUID;

public record PageAnchor(OffsetDateTime time, UUID id) {
    static PageAnchor optional(String value, String message) {
        try {
            return value == null ? null : parse(value);
        } catch (IllegalArgumentException | java.time.DateTimeException invalid) {
            throw new ApiFailure(org.springframework.http.HttpStatus.BAD_REQUEST, "INVALID_CURSOR", message);
        }
    }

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
