package app.howuliking;

import java.net.InetSocketAddress;
import java.time.Clock;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.UUID;

import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;
import org.springframework.web.client.RestClientException;

import static java.nio.charset.StandardCharsets.UTF_8;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;

class PreviousSessionRevocationTest {
    private final UUID account = UUID.randomUUID(), current = UUID.randomUUID(), target = UUID.randomUUID();
    private final Clock clock = Clock.fixed(Instant.parse("2026-01-01T00:00:00Z"), ZoneOffset.UTC);
    private final IdentityAdmin admin = mock(IdentityAdmin.class);
    private final SessionRevocations sessions = mock(SessionRevocations.class);
    private final PreviousSessionRevocation service = new PreviousSessionRevocation(admin, sessions, clock);

    void authenticate(long age) {
        var jwt = Jwt.withTokenValue("fixture").header("alg", "RS256").subject(account.toString())
                .claim("sid", current.toString()).claim("email_code_at", List.of(clock.instant().minusSeconds(age).toString())).build();
        SecurityContextHolder.getContext().setAuthentication(new JwtAuthenticationToken(jwt));
    }

    @AfterEach
    void clear() {
        SecurityContextHolder.clearContext();
    }

    @Test
    void deniesOldCodeAndCurrentSessionBeforeLookingUpIdentity() {
        authenticate(301);
        assertThatThrownBy(() -> service.revoke(target)).isInstanceOfSatisfying(ApiFailure.class,
                failure -> assertThat(failure.status()).isEqualTo(HttpStatus.FORBIDDEN));
        authenticate(0);
        assertThatThrownBy(() -> service.revoke(current)).isInstanceOf(ApiFailure.class);
        verifyNoInteractions(admin, sessions);
    }

    @Test
    void rejectsUnknownMismatchedAndForeignSessionsWithoutDisablingAnything() {
        authenticate(0);
        when(admin.configured()).thenReturn(true);
        var end = OffsetDateTime.now(clock).plusDays(1);
        when(admin.session(target)).thenReturn(java.util.Optional.empty()).thenReturn(java.util.Optional.of(
                new IdentityAdmin.ProviderSession(target, new IdentityAdmin.Owner(UUID.randomUUID()), end, true)))
                .thenReturn(java.util.Optional.of(new IdentityAdmin.ProviderSession(current, new IdentityAdmin.Owner(account), end, true)));
        for (int i = 0; i < 3; i++) {
            assertThatThrownBy(() -> service.revoke(target)).isInstanceOfSatisfying(ApiFailure.class,
                    failure -> assertThat(failure.status()).isEqualTo(HttpStatus.NOT_FOUND));
        }
        verifyNoInteractions(sessions);
        verify(admin, never()).disableSession(any());
    }

    @Test
    void denialCommitsBeforeProviderFailureAndRetryHandlesInactiveSession() {
        authenticate(0);
        when(admin.configured()).thenReturn(true);
        var end = OffsetDateTime.now(clock).plusDays(1);
        when(admin.session(target)).thenReturn(java.util.Optional.of(
                new IdentityAdmin.ProviderSession(target, new IdentityAdmin.Owner(account), end, true)))
                .thenReturn(java.util.Optional.of(new IdentityAdmin.ProviderSession(target, new IdentityAdmin.Owner(account), end, false)));
        doThrow(new RestClientException("lost response")).when(admin).disableSession(target);
        assertThatThrownBy(() -> service.revoke(target)).isInstanceOfSatisfying(ApiFailure.class,
                failure -> assertThat(failure.status()).isEqualTo(HttpStatus.SERVICE_UNAVAILABLE));
        service.revoke(target);
        var order = inOrder(admin, sessions);
        order.verify(sessions).revoke(account, target, end.plusDays(1));
        order.verify(admin).disableSession(target);
        order.verify(sessions).revoke(account, target, end.plusDays(1));
        verify(admin, times(1)).disableSession(target);
    }

    @Test
    void privateLookupRequestsIdentityAndDeletesOnlyTheVerifiedSession() throws Exception {
        authenticate(0);
        var server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        var requests = new java.util.concurrent.CopyOnWriteArrayList<String>();
        server.createContext("/admin/sessions/" + target, exchange -> {
            try (exchange) {
                requests.add(exchange.getRequestMethod() + " " + exchange.getRequestURI());
                if (exchange.getRequestMethod().equals("GET")) {
                    var bytes = ("""
                            {"id":"%s","identity":{"id":"%s","traits":{}},"active":true,"expires_at":"2026-01-02T00:00:00Z"}
                            """.formatted(target, account)).getBytes(UTF_8);
                    exchange.getResponseHeaders().set("Content-Type", "application/json");
                    exchange.sendResponseHeaders(200, bytes.length);
                    exchange.getResponseBody().write(bytes);
                } else exchange.sendResponseHeaders(requests.size() == 2 ? 204 : 302, -1);
            }
        });
        server.start();
        try {
            var client = new IdentityAdmin("http://127.0.0.1:" + server.getAddress().getPort(), "",
                    new OutboundTimeouts(1000, 1000, 1000, 1000, 1000));
            new PreviousSessionRevocation(client, sessions, clock).revoke(target);
            assertThat(requests).containsExactly("GET /admin/sessions/" + target + "?expand=identity",
                    "DELETE /admin/sessions/" + target);
            assertThatThrownBy(() -> client.disableSession(target)).isInstanceOf(RestClientException.class);
        } finally {
            server.stop(0);
        }
    }
}
