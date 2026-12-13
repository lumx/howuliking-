package app.howuliking;

import java.time.Instant;
import java.util.List;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;

import static org.junit.jupiter.api.Assertions.*;

class StoreReviewTest {
    private static final Instant NOW = Instant.parse("2026-01-02T03:04:05Z");
    private static final String ADDRESS = "host-123456abcdef@review.howuliking.test";

    private Jwt.Builder token() {
        return Jwt.withTokenValue("fixture").header("alg", "RS256").subject("fixture");
    }

    private Jwt review(Instant time) {
        return token().claim("store_review", ADDRESS).claim("review_password_at", List.of(time.toString())).build();
    }

    @AfterEach void clear() {
        SecurityContextHolder.clearContext();
    }

    @Test void onlySignedReviewClaimsWithPasswordProofSelectAGroup() {
        var reviewer = review(NOW);
        assertEquals("123456abcdef", StoreReview.group(reviewer));
        assertTrue(StoreReview.allowed(reviewer, true));
        assertFalse(StoreReview.allowed(reviewer, false));
        var regular = token().claim("email", ADDRESS).build();
        assertNull(StoreReview.group(regular));
        assertTrue(StoreReview.allowed(regular, false));
        assertFalse(StoreReview.allowed(token().claim("store_review", ADDRESS).build(), true));
        assertFalse(StoreReview.allowed(token().claim("store_review", ADDRESS)
                .claim("review_password_at", List.of("invalid")).build(), true));
        assertFalse(StoreReview.allowed(token().claim("review_password_at", List.of(NOW.toString())).build(), true));
        assertFalse(StoreReview.allowed(token().claim("store_review", ADDRESS + ".example")
                .claim("review_password_at", List.of(NOW.toString())).build(), true));
    }

    @Test void passwordProofIsTimeBoundAndNeverVerifiesAnEmail() {
        for (long age : new long[]{0, 300, 301, -31}) {
            SecurityContextHolder.getContext().setAuthentication(new JwtAuthenticationToken(review(NOW.minusSeconds(age))));
            assertEquals(age >= 0 && age <= 300, CurrentAccount.hasFreshAuthentication(NOW));
            assertFalse(CurrentAccount.hasFreshEmailCode(NOW));
        }
    }
}
