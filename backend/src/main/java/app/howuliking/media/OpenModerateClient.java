package app.howuliking.media;

import java.net.URI;
import java.net.http.HttpClient;
import java.nio.file.Path;
import java.time.Duration;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

import app.howuliking.ApiFailure;
import app.howuliking.OutboundTimeouts;
import app.howuliking.generated.model.ModerationCategoryScore;
import io.opentelemetry.api.trace.propagation.W3CTraceContextPropagator;
import io.opentelemetry.context.Context;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.env.Environment;
import org.springframework.core.io.ByteArrayResource;
import org.springframework.core.io.FileSystemResource;
import org.springframework.core.io.Resource;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.http.client.MultipartBodyBuilder;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientException;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.DeserializationFeature;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.ObjectReader;

@Component
public class OpenModerateClient {
    private static final int RESPONSE_LIMIT = 64 * 1024;
    private final RestClient http;
    private final URI endpoint;
    private final ObjectReader replyReader;

    OpenModerateClient(@Value("${rating.moderation-url}") String url,
                       @Value("${rating.moderation-api-key}") String key, Environment environment,
                       OutboundTimeouts timeouts, ObjectMapper json) {
        this.replyReader = json.reader().with(DeserializationFeature.FAIL_ON_TRAILING_TOKENS);
        boolean local = environment.matchesProfiles("local & !deployed");
        if ((local && url.isBlank()) || (environment.getProperty("rating.moderation.async", Boolean.class, false)
                && !environment.matchesProfiles("moderation-worker"))) {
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
                .proxy(HttpClient.Builder.NO_PROXY)
                .connectTimeout(Duration.ofMillis(timeouts.moderationConnectMs())).build());
        factory.setReadTimeout(Duration.ofMillis(timeouts.moderationReadMs()));
        http = RestClient.builder().requestFactory(factory).defaultHeader("X-API-Key", key).build();
    }

    public ImageObservation observe(Path jpeg) {
        return observeResource(new FileSystemResource(jpeg));
    }

    boolean configured() { return endpoint != null; }

    ImageObservation observeBytes(byte[] jpeg) {
        return observeResource(new ByteArrayResource(jpeg));
    }

    private ImageObservation observeResource(Resource jpeg) {
        if (http == null) {
            // Local development can exercise uploads without running the model container.
            return new ImageObservation(true, false, List.of());
        }

        var form = new MultipartBodyBuilder();
        form.part("file", jpeg, MediaType.IMAGE_JPEG).filename("photo.jpg");
        try {
            var result = http.post().uri(endpoint).contentType(MediaType.MULTIPART_FORM_DATA).body(form.build())
                    .headers(headers -> W3CTraceContextPropagator.getInstance().inject(Context.current(), headers,
                            (carrier, name, value) -> carrier.set(name, value)))
                    .exchange((request, response) -> {
                        if (!response.getStatusCode().is2xxSuccessful()) throw unavailable();
                        byte[] bytes = response.getBody().readNBytes(RESPONSE_LIMIT + 1);
                        if (bytes.length > RESPONSE_LIMIT) throw unavailable();
                        return replyReader.readTree(bytes);
                    });
            if (result == null || !result.path("is_safe").isBoolean()) throw unavailable();
            var categories = new LinkedHashSet<String>();
            collectCanonicalCategories(result.path("violations"), categories);
            var scores = collectScores(result.path("labels"));
            return new ImageObservation(result.path("is_safe").asBoolean(), true, List.copyOf(categories), scores);
        } catch (RestClientException | JacksonException failure) {
            throw unavailable();
        }
    }

    private static void collectCanonicalCategories(JsonNode violations, Set<String> categories) {
        if (violations == null || !violations.isArray()) return;
        for (JsonNode violation : violations) {
            if (violation == null || !violation.isObject()) continue;
            JsonNode name = violation.path("name");
            if (name.isString() && ImageObservation.CANONICAL_CATEGORIES.contains(name.textValue())) {
                categories.add(name.textValue());
            }
        }
    }

    private static Map<String, ModerationCategoryScore> collectScores(JsonNode labels) {
        var scores = new LinkedHashMap<String, ModerationCategoryScore>();
        if (labels == null || !labels.isArray()) return scores;
        for (JsonNode label : labels) {
            if (label == null || !label.isObject()) continue;
            JsonNode name = label.path("name");
            JsonNode confidence = label.path("confidence");
            JsonNode threshold = label.path("threshold");
            if (!name.isString() || !ImageObservation.CANONICAL_CATEGORIES.contains(name.textValue())
                    || !confidence.isNumber() || !threshold.isNumber()) continue;
            double score = confidence.doubleValue();
            double cutoff = threshold.doubleValue();
            if (score >= 0 && score <= 1 && cutoff >= 0 && cutoff <= 1) {
                scores.put(name.textValue(), new ModerationCategoryScore(score, cutoff));
            }
        }
        return scores;
    }

    private static ApiFailure unavailable() {
        return new ApiFailure(HttpStatus.SERVICE_UNAVAILABLE, "PHOTO_CHECK_UNAVAILABLE",
                "The photo check is temporarily unavailable. Keep your draft and try again.");
    }
}
