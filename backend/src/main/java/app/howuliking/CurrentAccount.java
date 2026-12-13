package app.howuliking;

import java.time.Instant;
import java.time.format.DateTimeParseException;
import java.util.List;
import java.util.UUID;

import org.springframework.http.HttpStatus;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.oauth2.jwt.Jwt;

public final class CurrentAccount {
    private CurrentAccount() {}

    public static UUID id() {
        try {
            return UUID.fromString(jwt().getSubject());
        } catch (IllegalArgumentException | NullPointerException invalidSubject) {
            throw new ApiFailure(HttpStatus.UNAUTHORIZED, "INVALID_ACCOUNT", "Sign in again.");
        }
    }

    public static Jwt jwt() {
        var authentication = SecurityContextHolder.getContext().getAuthentication();
        if (authentication != null && authentication.getPrincipal() instanceof Jwt token) {
            return token;
        }
        throw new ApiFailure(HttpStatus.UNAUTHORIZED, "SIGN_IN_REQUIRED", "Sign in to continue.");
    }

    static boolean hasFreshEmailCode(Instant now) {
        return fresh(jwt().getClaims().get("email_code_at"), now);
    }

    static boolean hasFreshAuthentication(Instant now) {
        return StoreReview.group(jwt()) == null ? hasFreshEmailCode(now)
                : fresh(jwt().getClaims().get("review_password_at"), now);
    }

    private static boolean fresh(Object claim, Instant now) {
        if (!(claim instanceof List<?> timestamps)) return false;
        Instant earliest = now.minusSeconds(300);
        Instant latest = now.plusSeconds(30);
        for (Object entry : timestamps) {
            if (entry instanceof String timestamp) {
                try {
                    Instant verified = Instant.parse(timestamp);
                    if (!verified.isBefore(earliest) && !verified.isAfter(latest)) return true;
                } catch (DateTimeParseException ignored) {
                    // A malformed claim cannot authorize a privacy action.
                }
            }
        }
        return false;
    }
}
