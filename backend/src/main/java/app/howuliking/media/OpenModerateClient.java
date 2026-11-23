package app.howuliking.media;

import java.net.URI;
import java.net.http.HttpClient;
import java.time.Duration;
import java.util.List;

import app.howuliking.ApiFailure;
import app.howuliking.OutboundTimeouts;
import io.opentelemetry.api.trace.propagation.W3CTraceContextPropagator;
import io.opentelemetry.context.Context;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.env.Environment;
import org.springframework.core.io.ByteArrayResource;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.http.client.MultipartBodyBuilder;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientException;
import tools.jackson.databind.JsonNode;

@Component
public class OpenModerateClient {
    private final RestClient http;
    private final URI endpoint;

    OpenModerateClient(@Value("${rating.moderation-url}") String url,
                       @Value("${rating.moderation-api-key}") String key, Environment environment,
                       OutboundTimeouts timeouts) {
        boolean local = environment.matchesProfiles("local & !deployed");
        if (local && url.isBlank()) {
            http = null;
            endpoint = null;
            return;
        }

        URI origin = URI.create(url);
        boolean validOrigin = origin.getHost() != null && origin.getUserInfo() == null && origin.getQuery() == null
                && origin.getFragment() == null && (origin.getPath().isEmpty() || origin.getPath().equals("/"));
        boolean httpScheme = "http".equalsIgnoreCase(origin.getScheme()) || "https".equalsIgnoreCase(origin.getScheme());
        boolean loopback = origin.getHost() != null && List.of("localhost", "127.0.0.1", "[::1]")
                .stream().anyMatch(origin.getHost()::equalsIgnoreCase);
        boolean composeModel = environment.matchesProfiles("local & compose & !deployed")
                && URI.create("http://openmoderate:8000").equals(origin);
        if (!validOrigin || !httpScheme || (local && !loopback && !composeModel) || key.isBlank()) {
            throw new IllegalArgumentException("OpenModerate requires an HTTP(S) origin and an API key. Use loopback or the local Compose model.");
        }

        endpoint = origin.resolve("/v1/moderate");
        var factory = new JdkClientHttpRequestFactory(HttpClient.newBuilder()
                .version(HttpClient.Version.HTTP_1_1)
                .connectTimeout(Duration.ofMillis(timeouts.moderationConnectMs())).build());
        factory.setReadTimeout(Duration.ofMillis(timeouts.moderationReadMs()));
        http = RestClient.builder().requestFactory(factory).defaultHeader("X-API-Key", key).build();
    }

    public boolean isSafe(byte[] jpeg) {
        // Local development can exercise uploads without running the model container.
        if (http == null) return true;

        var form = new MultipartBodyBuilder();
        form.part("file", new ByteArrayResource(jpeg), MediaType.IMAGE_JPEG).filename("photo.jpg");
        try {
            var result = http.post().uri(endpoint).contentType(MediaType.MULTIPART_FORM_DATA).body(form.build())
                    .headers(headers -> W3CTraceContextPropagator.getInstance().inject(Context.current(), headers,
                            (carrier, name, value) -> carrier.set(name, value)))
                    .retrieve().onStatus(status -> !status.is2xxSuccessful(), (request, response) -> {
                        throw unavailable();
                    }).body(JsonNode.class);
            if (result == null || !result.path("is_safe").isBoolean()) throw unavailable();
            return result.path("is_safe").asBoolean();
        } catch (RestClientException failure) {
            throw unavailable();
        }
    }

    private static ApiFailure unavailable() {
        return new ApiFailure(HttpStatus.SERVICE_UNAVAILABLE, "PHOTO_CHECK_UNAVAILABLE",
                "The photo check is temporarily unavailable. Keep your draft and try again.");
    }
}
