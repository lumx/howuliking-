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
import org.springframework.transaction.annotation.Transactional;

@Service
public class SessionRevocations {
    private final JdbcClient jdbc;

    SessionRevocations(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    public static UUID sessionId(Jwt jwt) {
        Object value = jwt.getClaims().get("sid");
        if (value instanceof String id) {
            var uuid = UUID.fromString(id);
            if (uuid.toString().equalsIgnoreCase(id)) return uuid;
        }
        throw new IllegalArgumentException("Invalid session claim");
    }

    public static OffsetDateTime sessionEnd(Jwt jwt) {
        if (jwt.getClaims().get("session_end") instanceof String end) return OffsetDateTime.parse(end);
        throw new IllegalArgumentException("Missing session end");
    }

    @Transactional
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
        revoke(CurrentAccount.id(), session, retainUntil);
    }

    @Transactional
    void revoke(UUID account, UUID session, OffsetDateTime retainUntil) {
        // Registration holds a shared account lock through its revocation check and write.
        jdbc.sql("select id from accounts where id = :account for update")
                .param("account", account).query(UUID.class).optional();
        // A registration predating session binding could belong to this departing session.
        jdbc.sql("delete from push_devices where user_id = :account and (session_id = :session or session_id is null)")
                .param("account", account).param("session", session).update();
        jdbc.sql("""
                insert into api_session_revocations(account_id, session_id, expires_at)
                values (:account, :session, :expiry)
                on conflict (account_id, session_id) do update
                    set expires_at = greatest(api_session_revocations.expires_at, excluded.expires_at)
                """).param("account", account).param("session", session).param("expiry", retainUntil).update();
    }

    @Scheduled(fixedDelay = 3_600_000, initialDelay = 3_600_000)
    void purgeExpired() {
        jdbc.sql("delete from push_devices where expires_at <= now()").update();
        jdbc.sql("delete from api_session_revocations where expires_at <= now()").update();
    }
}
