package app.howuliking;

import java.time.Instant;
import java.time.format.DateTimeParseException;
import java.util.List;
import java.util.regex.Pattern;

import org.springframework.security.oauth2.jwt.Jwt;

/** Only the server-issued claim from the admin-only identity schema assigns a group. */
public final class StoreReview {
    private static final Pattern IDENTIFIER = Pattern.compile(
            "(?:host|voter|outsider|deletion)-([0-9a-f]{12})@review[.]howuliking[.]test");

    private StoreReview() {}

    public static String group(Jwt jwt) {
        if (!(jwt.getClaims().get("store_review") instanceof String address)) return null;
        var match = IDENTIFIER.matcher(address);
        return match.matches() ? match.group(1) : null;
    }

    static boolean allowed(Jwt jwt, boolean enabled) {
        if (!jwt.hasClaim("store_review")) return !jwt.hasClaim("review_password_at");
        if (!enabled || group(jwt) == null || jwt.hasClaim("email")
                || !(jwt.getClaims().get("review_password_at") instanceof List<?> methods) || methods.isEmpty()) {
            return false;
        }
        for (Object method : methods) {
            if (!(method instanceof String timestamp)) return false;
            try {
                Instant.parse(timestamp);
            } catch (DateTimeParseException invalid) {
                return false;
            }
        }
        return true;
    }
}
