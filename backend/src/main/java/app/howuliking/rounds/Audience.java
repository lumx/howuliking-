package app.howuliking.rounds;

import java.util.List;
import java.util.Objects;
import java.util.UUID;

import app.howuliking.ApiFailure;
import org.springframework.http.HttpStatus;

/** Canonical order keeps retries stable across clients and queued uploads. */
public record Audience(List<UUID> friendIds, List<UUID> groupIds) {
    public Audience {
        friendIds = canonical(friendIds);
        groupIds = canonical(groupIds);
    }

    private static List<UUID> canonical(List<UUID> ids) {
        if (ids == null || ids.stream().anyMatch(Objects::isNull)) throw recipientsRequired();
        return ids.stream().distinct().sorted().toList();
    }

    static ApiFailure recipientsRequired() {
        return new ApiFailure(HttpStatus.BAD_REQUEST, "RECIPIENT_REQUIRED", "Choose at least one accepted friend.");
    }
}
