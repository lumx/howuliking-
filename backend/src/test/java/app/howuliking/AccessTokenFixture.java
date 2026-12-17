package app.howuliking;

import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.Date;

import com.nimbusds.jose.JOSEException;
import com.nimbusds.jose.JWSAlgorithm;
import com.nimbusds.jose.JWSHeader;
import com.nimbusds.jose.crypto.RSASSASigner;
import com.nimbusds.jose.jwk.JWKSet;
import com.nimbusds.jose.jwk.RSAKey;
import com.nimbusds.jose.jwk.gen.RSAKeyGenerator;
import com.nimbusds.jwt.JWTClaimsSet;
import com.nimbusds.jwt.SignedJWT;
import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.AfterAll;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.request.RequestPostProcessor;

abstract class AccessTokenFixture {
    private static RSAKey accessKey;
    private static HttpServer accessKeys;
    private static String issuer;
    @DynamicPropertySource
    static void connect(DynamicPropertyRegistry properties) throws Exception {
        accessKey = new RSAKeyGenerator(2048).keyID("access-fixture").generate();
        accessKeys = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        accessKeys.createContext("/cdn-cgi/access/certs", exchange -> {
            try (exchange) {
                byte[] keys = new JWKSet(accessKey.toPublicJWK()).toString().getBytes(StandardCharsets.UTF_8);
                exchange.getResponseHeaders().set("Content-Type", "application/json");
                exchange.sendResponseHeaders(200, keys.length);
                exchange.getResponseBody().write(keys);
            }
        });
        accessKeys.start();
        issuer = "http://127.0.0.1:" + accessKeys.getAddress().getPort();
        properties.add("rating.moderation.web.issuer", () -> issuer);
    }

    @AfterAll
    static void stopAccessKeys() {
        if (accessKeys != null) accessKeys.stop(0);
    }

    static RequestPostProcessor access(String email, String audience) throws JOSEException {
        var claims = new JWTClaimsSet.Builder().issuer(issuer).audience(audience).subject("access-owner-fixture")
                .claim("email", email).claim("type", "app").expirationTime(Date.from(Instant.now().plusSeconds(120))).build();
        var token = new SignedJWT(new JWSHeader.Builder(JWSAlgorithm.RS256).keyID(accessKey.getKeyID()).build(), claims);
        token.sign(new RSASSASigner(accessKey));
        return request -> {
            request.addHeader("Cf-Access-Jwt-Assertion", token.serialize());
            return request;
        };
    }
}
