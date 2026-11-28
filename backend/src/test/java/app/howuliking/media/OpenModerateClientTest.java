package app.howuliking.media;

import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.concurrent.atomic.AtomicReference;

import app.howuliking.ApiFailure;
import app.howuliking.OutboundTimeouts;
import com.sun.net.httpserver.HttpServer;
import io.opentelemetry.api.trace.Span;
import io.opentelemetry.api.trace.SpanContext;
import io.opentelemetry.api.trace.TraceFlags;
import io.opentelemetry.api.trace.TraceState;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.mock.env.MockEnvironment;
import tools.jackson.databind.ObjectMapper;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class OpenModerateClientTest {
    @org.junit.jupiter.api.io.TempDir Path temporary;
    private Path photo;
    private static final OutboundTimeouts TIMEOUTS = new OutboundTimeouts(1000, 1000, 2000, 1000, 1000);
    private static final ObjectMapper JSON = new ObjectMapper();
    private record Reply(int status, String body) {}

    @Test
    void sendsPrivateMultipartRequestAndRequiresAnExplicitDecision() throws Exception {
        photo = Files.writeString(temporary.resolve("photo.jpg"), "fixture-image-bytes");
        var server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        var reply = new AtomicReference<>(new Reply(200, "{\"is_safe\":true,\"labels\":[]}"));
        var traceparent = new AtomicReference<String>();
        server.createContext("/v1/moderate", exchange -> {
            try (exchange) {
                var headers = exchange.getRequestHeaders();
                traceparent.set(headers.getFirst("traceparent"));
                var request = new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8);
                boolean valid = exchange.getRequestMethod().equals("POST")
                        && exchange.getRequestURI().getPath().equals("/v1/moderate")
                        && headers.getFirst("Upgrade") == null
                        && "fixture-key".equals(headers.getFirst("X-API-Key"))
                        && headers.getFirst("Content-Type").startsWith("multipart/form-data;boundary=")
                        && request.contains("name=\"file\"; filename=\"photo.jpg\"")
                        && request.contains("Content-Type: image/jpeg") && request.contains("fixture-image-bytes");
                var fixture = reply.get();
                var response = fixture.body().getBytes(StandardCharsets.UTF_8);
                exchange.getResponseHeaders().set("Content-Type", "application/json");
                exchange.sendResponseHeaders(valid ? fixture.status() : 400, response.length);
                exchange.getResponseBody().write(response);
            }
        });
        var environment = new MockEnvironment();
        environment.setActiveProfiles("local");
        var client = new OpenModerateClient("http://127.0.0.1:" + server.getAddress().getPort(), "fixture-key", environment, TIMEOUTS, JSON);
        try {
            server.start();
            String traceId = "0af7651916cd43dd8448eb211c80319c";
            String spanId = "b7ad6b7169203331";
            var span = Span.wrap(SpanContext.create(traceId, spanId, TraceFlags.getSampled(), TraceState.getDefault()));
            try (var scope = span.makeCurrent()) {
                assertThat(client.observe(photo).safe()).isTrue();
            }
            assertThat(traceparent.get()).isEqualTo("00-" + traceId + "-" + spanId + "-01");
            reply.set(new Reply(200, "{\"is_safe\":false}"));
            assertThat(client.observe(photo).safe()).isFalse();
            assertThat(traceparent.get()).isNull();
            for (String response : List.of("{\"is_safe\":\"true\"}", "{}", "invalid", "{\"is_safe\":true} {}")) {
                reply.set(new Reply(200, response));
                assertUnavailable(client);
            }
            reply.set(new Reply(200, "{\"is_safe\":true,\"padding\":\"" + "x".repeat(65536) + "\"}"));
            assertUnavailable(client);
            reply.set(new Reply(503, "{\"is_safe\":true}"));
            assertUnavailable(client);
        } finally {
            server.stop(0);
        }
        assertUnavailable(client);
    }

    @Test
    void unconfiguredModerationIsLocalOnly() {
        var environment = new MockEnvironment();
        environment.setActiveProfiles("local");
        assertThat(new OpenModerateClient("", "", environment, TIMEOUTS, JSON).observe(temporary.resolve("unused.jpg")).safe()).isTrue();
        assertThatThrownBy(() -> new OpenModerateClient("https://moderation.example.test", "key", environment, TIMEOUTS, JSON))
                .isInstanceOf(IllegalArgumentException.class);

        environment.setActiveProfiles("prod", "deployed");
        assertThatThrownBy(() -> new OpenModerateClient("", "", environment, TIMEOUTS, JSON)).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> new OpenModerateClient("http://openmoderate:8000", "", environment, TIMEOUTS, JSON))
                .isInstanceOf(IllegalArgumentException.class);
    }

    private void assertUnavailable(OpenModerateClient client) {
        assertThatThrownBy(() -> client.observe(photo).safe()).isInstanceOfSatisfying(ApiFailure.class, failure -> {
            assertThat(failure.status()).isEqualTo(HttpStatus.SERVICE_UNAVAILABLE);
            assertThat(failure.code()).isEqualTo("PHOTO_CHECK_UNAVAILABLE");
        });
    }
}
