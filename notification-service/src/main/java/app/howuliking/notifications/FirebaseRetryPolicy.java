package app.howuliking.notifications;

import java.time.Instant;
import java.time.ZonedDateTime;
import java.time.format.DateTimeFormatter;
import java.time.format.DateTimeParseException;
import java.util.List;
import java.util.Locale;

import com.google.firebase.IncomingHttpResponse;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.json.JsonMapper;

final class FirebaseRetryPolicy {
    private static final JsonMapper JSON = JsonMapper.builder().build();

    private FirebaseRetryPolicy() {}

    static Instant retryAfter(IncomingHttpResponse response, Instant now) {
        if (response == null) return null;
        Instant latest = null;
        for (var header : response.getHeaders().entrySet()) {
            if (!header.getKey().equalsIgnoreCase("Retry-After")) continue;
            if (header.getValue() instanceof List<?> values) {
                for (var value : values) latest = later(latest, parseRetryAfter(value, now));
            } else {
                latest = later(latest, parseRetryAfter(header.getValue(), now));
            }
        }
        return latest;
    }

    private static Instant parseRetryAfter(Object header, Instant now) {
        if (!(header instanceof String value)) return null;
        value = value.strip();
        try {
            int seconds = Integer.parseInt(value);
            return seconds >= 0 ? now.plusSeconds(seconds) : null;
        } catch (NumberFormatException ignored) {
            try {
                var date = ZonedDateTime.parse(value, DateTimeFormatter.RFC_1123_DATE_TIME).toInstant();
                return date.isAfter(now) ? date : null;
            } catch (DateTimeParseException invalid) {
                return null;
            }
        }
    }

    static boolean isTargetQuota(IncomingHttpResponse response) {
        if (response == null || response.getContent() == null) return false;
        try {
            boolean target = false;
            for (var detail : JSON.readTree(response.getContent()).path("error").path("details")) {
                switch (detail.path("@type").asString()) {
                    case "type.googleapis.com/google.rpc.QuotaFailure" -> {
                        for (var violation : detail.path("violations")) {
                            var subject = violation.path("subject").asString().toLowerCase(Locale.ROOT);
                            if (!subject.startsWith("registrations/") && !subject.startsWith("tokens/")
                                    && !subject.startsWith("devices/") && !subject.startsWith("topics/")) return false;
                            target = true;
                        }
                    }
                    case "type.googleapis.com/google.rpc.ErrorInfo" -> {
                        var unit = detail.path("metadata").path("quota_unit").asString();
                        if (unit.endsWith("/{project}")) return false;
                    }
                    default -> { }
                }
            }
            return target;
        } catch (JacksonException invalid) {
            return false;
        }
    }

    static Instant cooldown(Instant now, Instant retryAfter) {
        return later(now.plusSeconds(60), retryAfter);
    }

    static Instant later(Instant first, Instant second) {
        return first == null || second != null && second.isAfter(first) ? second : first;
    }
}
