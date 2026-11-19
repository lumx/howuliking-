package app.howuliking;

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
}
