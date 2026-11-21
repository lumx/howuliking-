package app.howuliking;

import java.time.DateTimeException;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.UUID;

import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.stereotype.Service;

@Service
public class SessionRevocations {
    private final JdbcClient jdbc;

    SessionRevocations(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    static UUID sessionId(Jwt jwt) {
        Object value = jwt.getClaims().get("sid");
        if (value instanceof String id) {
            var uuid = UUID.fromString(id);
            if (uuid.toString().equalsIgnoreCase(id)) return uuid;
        }
        throw new IllegalArgumentException("Invalid session claim");
    }

    static OffsetDateTime sessionEnd(Jwt jwt) {
        if (jwt.getClaims().get("session_end") instanceof String end) return OffsetDateTime.parse(end);
        throw new IllegalArgumentException("Missing session end");
    }

    public void revokeCurrentSession() {
        var token = CurrentAccount.jwt();
        UUID session;
        OffsetDateTime retainUntil;
        try {
            session = sessionId(token);
            // Retain the record beyond the provider session to cover the lifetime of JWTs minted before it ends.
            var providerEnd = sessionEnd(token).plusDays(1);
            var tokenEnd = token.getExpiresAt().atOffset(ZoneOffset.UTC).plusMinutes(1);
            retainUntil = providerEnd.isAfter(tokenEnd) ? providerEnd : tokenEnd;
        } catch (IllegalArgumentException | DateTimeException invalid) {
            throw new ApiFailure(HttpStatus.CONFLICT, "SESSION_REVOCATION_UNAVAILABLE",
                    "This access token is missing session revocation information.");
        }
        jdbc.sql("""
                insert into api_session_revocations(account_id, session_id, expires_at)
                values (:account, :session, :expiry)
                on conflict (account_id, session_id) do update
                    set expires_at = greatest(api_session_revocations.expires_at, excluded.expires_at)
                """).param("account", CurrentAccount.id()).param("session", session).param("expiry", retainUntil).update();
    }

    @Scheduled(fixedDelay = 86_400_000, initialDelay = 86_400_000)
    void purgeExpired() {
        jdbc.sql("delete from api_session_revocations where expires_at <= now()").update();
    }
}
