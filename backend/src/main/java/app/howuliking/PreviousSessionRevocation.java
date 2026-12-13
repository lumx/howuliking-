package app.howuliking;

import java.time.Clock;
import java.time.OffsetDateTime;
import java.util.UUID;

import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.client.RestClientException;

@Service
public class PreviousSessionRevocation {
    private final IdentityAdmin identity;
    private final SessionRevocations sessions;
    private final Clock clock;

    PreviousSessionRevocation(IdentityAdmin identity, SessionRevocations sessions, Clock clock) {
        this.identity = identity;
        this.sessions = sessions;
        this.clock = clock;
    }

    public void revoke(UUID target) {
        if (!CurrentAccount.hasFreshAuthentication(clock.instant())) {
            throw new ApiFailure(HttpStatus.FORBIDDEN, "FRESH_CODE_REQUIRED", "Sign in again to finish signing out.");
        }
        UUID account = CurrentAccount.id();
        if (target == null || target.equals(SessionRevocations.sessionId(CurrentAccount.jwt()))) throw unavailable();
        if (!identity.configured()) throw retry();
        try {
            var session = identity.session(target).orElseThrow(PreviousSessionRevocation::unavailable);
            if (!target.equals(session.id()) || session.identity() == null
                    || !account.equals(session.identity().id())) throw unavailable();
            if (session.expiresAt() == null || session.active() == null) throw retry();
            // Commit denial and retire this session's push registrations before the external call.
            // A lost response can be retried even when Kratos has already disabled the session.
            var now = OffsetDateTime.now(clock);
            sessions.revoke(account, target, (session.expiresAt().isAfter(now) ? session.expiresAt() : now).plusDays(1));
            if (session.active()) identity.disableSession(target);
        } catch (RestClientException failure) {
            throw retry();
        }
    }

    private static ApiFailure unavailable() {
        return new ApiFailure(HttpStatus.NOT_FOUND, "SESSION_UNAVAILABLE", "Previous session unavailable.");
    }

    private static ApiFailure retry() {
        return new ApiFailure(HttpStatus.SERVICE_UNAVAILABLE, "SESSION_REVOCATION_UNAVAILABLE",
                "Could not confirm sign-out. Try again later.");
    }
}
