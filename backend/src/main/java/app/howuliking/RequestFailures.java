package app.howuliking;

import org.springframework.http.HttpStatus;

public final class RequestFailures {
    private RequestFailures() {}

    public static ApiFailure profileRequired() {
        return new ApiFailure(HttpStatus.NOT_FOUND, "PROFILE_REQUIRED", "Finish setting up your profile.");
    }

    public static void requireKey(String key, String message) {
        if (key == null || key.isBlank()) {
            throw new ApiFailure(HttpStatus.BAD_REQUEST, "IDEMPOTENCY_KEY_REQUIRED", message);
        }
    }
}
