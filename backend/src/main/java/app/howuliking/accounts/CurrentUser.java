package app.howuliking.accounts;

import java.util.UUID;

import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;

import org.springframework.security.core.Authentication;

/**
 * Resolves the provider subject to the application's account row.
 */
public final class CurrentUser {
    private CurrentUser() {
    }

    public static UUID accountId(Authentication authentication, AccountService accounts) {
        if (authentication instanceof JwtAuthenticationToken token) {
            return accounts.ensureAccount(token.getToken());
        }
        if (authentication != null && authentication.getPrincipal() instanceof Jwt jwt) {
            return accounts.ensureAccount(jwt);
        }
        throw new org.springframework.security.access.AccessDeniedException("Authentication required");
    }
}
