package app.howuliking;

import java.net.InetSocketAddress;
import java.time.Instant;
import java.util.Date;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicReference;

import com.nimbusds.jose.JWSAlgorithm;
import com.nimbusds.jose.JWSHeader;
import com.nimbusds.jose.crypto.ECDSASigner;
import com.nimbusds.jose.crypto.RSASSASigner;
import com.nimbusds.jose.jwk.Curve;
import com.nimbusds.jose.jwk.ECKey;
import com.nimbusds.jose.jwk.JWKSet;
import com.nimbusds.jose.jwk.RSAKey;
import com.nimbusds.jose.jwk.gen.ECKeyGenerator;
import com.nimbusds.jose.jwk.gen.RSAKeyGenerator;
import com.nimbusds.jwt.JWTClaimsSet;
import com.nimbusds.jwt.SignedJWT;
import com.sun.net.httpserver.HttpServer;
import io.micrometer.core.instrument.MeterRegistry;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import org.junit.jupiter.api.Test;
import org.springframework.boot.autoconfigure.AutoConfigurations;
import org.springframework.boot.jackson.autoconfigure.JacksonAutoConfiguration;
import org.springframework.boot.security.oauth2.server.resource.autoconfigure.OAuth2ResourceServerAutoConfiguration;
import org.springframework.boot.test.context.ConfigDataApplicationContextInitializer;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.boot.test.context.runner.WebApplicationContextRunner;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.security.config.annotation.web.configuration.EnableWebSecurity;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.security.oauth2.jwt.JwtException;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.servlet.config.annotation.EnableWebMvc;

import static java.nio.charset.StandardCharsets.UTF_8;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.hamcrest.Matchers.containsString;
import static org.hamcrest.Matchers.not;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.RETURNS_DEEP_STUBS;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.springframework.security.test.web.servlet.setup.SecurityMockMvcConfigurers.springSecurity;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

class JwtVerificationTest {
    @Test
    void validatesSignedTokensAndPicksUpNewKeysWithoutRestarting() throws Exception {
        ECKey current = new ECKeyGenerator(Curve.P_256).keyID("current").generate();
        ECKey next = new ECKeyGenerator(Curve.P_256).keyID("next").generate();
        ECKey untrusted = new ECKeyGenerator(Curve.P_256).keyID(current.getKeyID()).generate();
        var keys = new AtomicReference<>(new JWKSet(current.toPublicJWK()));
        var server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/auth/v1/.well-known/jwks.json", exchange -> {
            try (exchange) {
                JWKSet served = keys.get();
                if (served == null) {
                    exchange.sendResponseHeaders(503, -1);
                    return;
                }
                byte[] body = served.toString().getBytes(UTF_8);
                exchange.getResponseHeaders().set("Content-Type", "application/json");
                exchange.sendResponseHeaders(200, body.length);
                exchange.getResponseBody().write(body);
            }
        });
        server.start();
        try {
            String issuer = "http://127.0.0.1:" + server.getAddress().getPort() + "/auth/v1";
            String subject = UUID.randomUUID().toString();
            Instant now = Instant.now();
            Instant expiry = now.plusSeconds(300);
            String original = token(current, issuer, "authenticated", subject, expiry);
            var jdbc = mock(JdbcClient.class, RETURNS_DEEP_STUBS);
            when(jdbc.sql(anyString()).param(eq("reviewGroup"), (String) isNull())
                    .param(eq("requiresAccount"), eq(false))
                    .param(eq("account"), any(UUID.class)).param(eq("session"), any(UUID.class))
                    .param(eq("deletion"), eq(false)).query(Boolean.class).single())
                    .thenReturn(true);

            var verifier = new WebApplicationContextRunner()
                    .withConfiguration(AutoConfigurations.of(OAuth2ResourceServerAutoConfiguration.class, JacksonAutoConfiguration.class))
                    .withInitializer(new ConfigDataApplicationContextInitializer())
                    .withPropertyValues(
                            "RATING_JWT_ISSUER=" + issuer,
                            "RATING_JWT_JWKS=" + issuer + "/.well-known/jwks.json",
                            "RATING_JWT_SIGNING_ALGORITHMS=ES256")
                    .withUserConfiguration(JwtValidationConfiguration.class, SecurityConfiguration.class, ServletFixture.class)
                    .withBean(JdbcClient.class, () -> jdbc)
                    .withBean(MeterRegistry.class, SimpleMeterRegistry::new);
            verifier.run(context -> {
                JwtDecoder decoder = context.getBean(JwtDecoder.class);
                assertThat(decoder.decode(original).getSubject()).isEqualTo(subject);
                assertThatThrownBy(() -> decoder.decode(token(untrusted, issuer, "authenticated", subject, expiry)))
                        .isInstanceOf(JwtException.class);
                assertThatThrownBy(() -> decoder.decode(token(current, issuer + "/other", "authenticated", subject, expiry)))
                        .isInstanceOf(JwtException.class);
                assertThatThrownBy(() -> decoder.decode(token(current, issuer, "anon", subject, expiry)))
                        .isInstanceOf(JwtException.class);
                assertThatThrownBy(() -> decoder.decode(token(current, issuer, "authenticated", subject, now.minusSeconds(300))))
                        .isInstanceOf(JwtException.class);
                assertThatThrownBy(() -> decoder.decode(token(current, issuer, "authenticated", subject, null)))
                        .isInstanceOf(JwtException.class);
                assertThatThrownBy(() -> decoder.decode(token(current, issuer, "authenticated", subject,
                        expiry, now.plusSeconds(300))))
                        .isInstanceOf(JwtException.class);
                assertThatThrownBy(() -> decoder.decode(token(current, issuer, "authenticated", "not-a-uuid", expiry)))
                        .isInstanceOf(JwtException.class);
                assertThatThrownBy(() -> decoder.decode(token(current, issuer, "authenticated", null, expiry)))
                        .isInstanceOf(JwtException.class);

                RSAKey disallowed = new RSAKeyGenerator(2048).keyID("disallowed").generate();
                keys.set(new JWKSet(List.of(current.toPublicJWK(), disallowed.toPublicJWK())));
                assertThatThrownBy(() -> decoder.decode(token(disallowed, issuer, "authenticated", subject, expiry)))
                        .isInstanceOf(JwtException.class);

                keys.set(new JWKSet(List.of(current.toPublicJWK(), next.toPublicJWK())));
                assertThat(decoder.decode(token(next, issuer, "authenticated", subject, expiry)).getSubject()).isEqualTo(subject);
                assertThat(decoder.decode(original).getSubject()).isEqualTo(subject);

                var http = MockMvcBuilders.webAppContextSetup(context).addFilters(new RequestDiagnostics())
                        .apply(springSecurity()).build();
                String wrongIssuer = token(current, issuer + "/other", "authenticated", subject, expiry);
                http.perform(get("/v1/me").header("Authorization", "Bearer " + wrongIssuer))
                        .andExpect(status().isUnauthorized())
                        .andExpect(header().string("WWW-Authenticate", containsString("error=\"invalid_token\"")))
                        .andExpect(header().string("WWW-Authenticate", not(containsString(issuer))))
                        .andExpect(header().exists("X-Request-ID"))
                        .andExpect(jsonPath("$.code").value("AUTH_REQUIRED"));
                http.perform(get("/v1/me").header("Authorization", "Bearer " + original))
                        .andExpect(status().isForbidden())
                        .andExpect(jsonPath("$.code").value("ACCESS_DENIED"));

                keys.set(null);
                ECKey unpublished = new ECKeyGenerator(Curve.P_256).keyID("unpublished").generate();
                String needsJwks = token(unpublished, issuer, "authenticated", subject, expiry);
                http.perform(get("/v1/me").header("Authorization", "Bearer " + needsJwks))
                        .andExpect(status().isServiceUnavailable())
                        .andExpect(header().exists("X-Request-ID"))
                        .andExpect(jsonPath("$.code").value("SERVER_ERROR"));
            });
            keys.set(new JWKSet(next.toPublicJWK()));
            verifier.run(context -> {
                var http = MockMvcBuilders.webAppContextSetup(context).addFilters(new RequestDiagnostics())
                        .apply(springSecurity()).build();
                http.perform(get("/v1/me").header("Authorization", "Bearer " + original))
                        .andExpect(status().isUnauthorized());
                http.perform(get("/v1/me").header("Authorization",
                                "Bearer " + token(next, issuer, "authenticated", subject, expiry)))
                        .andExpect(status().isForbidden());
            });
        } finally {
            server.stop(0);
        }
    }

    @Test
    void requiresUsableRevocationClaims() {
        var validator = new JwtValidationConfiguration().revocableSessionValidator();
        var builder = org.springframework.security.oauth2.jwt.Jwt.withTokenValue("fixture")
                .header("alg", "ES256").subject(UUID.randomUUID().toString());
        assertThat(validator.validate(builder.build()).hasErrors()).isTrue();
        builder.claim("sid", UUID.randomUUID().toString());
        assertThat(validator.validate(builder.build()).hasErrors()).isTrue();
        builder.claim("session_end", "invalid");
        assertThat(validator.validate(builder.build()).hasErrors()).isTrue();
        builder.claim("session_end", Instant.now().plusSeconds(3600).toString());
        assertThat(validator.validate(builder.build()).hasErrors()).isFalse();
        builder.claim("sid", "1-2-3-4-5");
        assertThat(validator.validate(builder.build()).hasErrors()).isTrue();
    }

    @TestConfiguration(proxyBeanMethods = false)
    @EnableWebMvc
    @EnableWebSecurity
    static class ServletFixture {
    }

    private static String token(ECKey key, String issuer, String audience, String subject, Instant expiry) throws Exception {
        return token(key, JWSAlgorithm.ES256, issuer, audience, subject, expiry, null);
    }

    private static String token(ECKey key, String issuer, String audience, String subject, Instant expiry,
            Instant notBefore) throws Exception {
        return token(key, JWSAlgorithm.ES256, issuer, audience, subject, expiry, notBefore);
    }

    private static String token(RSAKey key, String issuer, String audience, String subject, Instant expiry)
            throws Exception {
        return token(key, JWSAlgorithm.RS256, issuer, audience, subject, expiry, null);
    }

    private static String token(com.nimbusds.jose.jwk.JWK key, JWSAlgorithm algorithm, String issuer,
            String audience, String subject, Instant expiry, Instant notBefore) throws Exception {
        var builder = new JWTClaimsSet.Builder().issuer(issuer).audience(audience)
                .claim("sid", UUID.randomUUID().toString())
                .claim("session_end", Instant.now().plusSeconds(3600).toString());
        if (subject != null) {
            builder.subject(subject);
        }
        if (expiry != null) {
            builder.expirationTime(Date.from(expiry));
        }
        if (notBefore != null) {
            builder.notBeforeTime(Date.from(notBefore));
        }
        var claims = builder.build();
        var jwt = new SignedJWT(new JWSHeader.Builder(algorithm).keyID(key.getKeyID()).build(), claims);
        if (key instanceof ECKey ecKey) {
            jwt.sign(new ECDSASigner(ecKey));
        } else if (key instanceof RSAKey rsaKey) {
            jwt.sign(new RSASSASigner(rsaKey));
        } else {
            throw new IllegalArgumentException("Unsupported test key type");
        }
        return jwt.serialize();
    }
}
