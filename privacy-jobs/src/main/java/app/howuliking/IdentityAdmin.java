package app.howuliking;

import java.time.Duration;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.fasterxml.jackson.annotation.JsonProperty;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.stereotype.Component;
import org.springframework.web.client.HttpClientErrorException;
import org.springframework.web.client.RestClient;

@Component
class IdentityAdmin {
    private static final String IDENTITY = "/admin/identities/{id}";

    private final RestClient client;

    IdentityAdmin(@Value("${rating.auth-admin-url}") String url, @Value("${rating.auth-admin-token}") String token,
            OutboundTimeouts timeouts) {
        if (url.isBlank()) {
            client = null;
            return;
        }
        var factory = new JdkClientHttpRequestFactory(java.net.http.HttpClient.newBuilder()
                .connectTimeout(Duration.ofMillis(timeouts.authAdminConnectMs())).build());
        factory.setReadTimeout(Duration.ofMillis(timeouts.authAdminReadMs()));
        var builder = RestClient.builder().baseUrl(url).requestFactory(factory);
        if (!token.isBlank()) builder.defaultHeaders(headers -> headers.setBearerAuth(token));
        client = builder.build();
    }

    boolean configured() {
        return client != null;
    }

    void delete(UUID account) {
        if (!configured()) return;
        client.delete().uri(IDENTITY, account).retrieve()
                .onStatus(status -> status.value() == 404, (request, response) -> {})
                .toBodilessEntity();
    }

    Optional<String> verifiedEmail(UUID account) {
        if (!configured()) return Optional.empty();
        Identity identity;
        try {
            identity = client.get().uri(IDENTITY, account).retrieve().body(Identity.class);
        } catch (HttpClientErrorException.NotFound missing) {
            return Optional.empty();
        }
        if (identity == null || !account.equals(identity.id()) || identity.traits() == null
                || identity.addresses() == null) return Optional.empty();
        String email = identity.traits().email();
        if (email == null || email.isBlank()) return Optional.empty();
        return identity.addresses().stream().anyMatch(a -> a != null && a.verified()
                && "email".equals(a.via()) && email.equals(a.value())) ? Optional.of(email) : Optional.empty();
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    private record Identity(UUID id, Traits traits, @JsonProperty("verifiable_addresses") List<Address> addresses) {}

    @JsonIgnoreProperties(ignoreUnknown = true)
    private record Traits(String email) {}

    @JsonIgnoreProperties(ignoreUnknown = true)
    private record Address(String value, String via, boolean verified) {}
}
