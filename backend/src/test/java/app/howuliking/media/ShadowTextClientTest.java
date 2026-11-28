package app.howuliking.media;

import java.net.InetSocketAddress;
import java.util.ArrayList;
import java.util.Collection;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicReference;

import com.sun.net.httpserver.HttpServer;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import io.opentelemetry.api.common.AttributeKey;
import io.opentelemetry.api.trace.StatusCode;
import io.opentelemetry.sdk.OpenTelemetrySdk;
import io.opentelemetry.sdk.common.CompletableResultCode;
import io.opentelemetry.sdk.trace.SdkTracerProvider;
import io.opentelemetry.sdk.trace.data.SpanData;
import io.opentelemetry.sdk.trace.export.SimpleSpanProcessor;
import io.opentelemetry.sdk.trace.export.SpanExporter;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.mock.env.MockEnvironment;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

import static org.assertj.core.api.Assertions.assertThat;

class ShadowTextClientTest {
    @Test
    void disabledProviderProducesAnIncompleteDecisionForFailClosedEnforcement() {
        var environment = new MockEnvironment();
        environment.setActiveProfiles("local");
        var client = new ShadowTextClient(new ObjectMapper(), environment, false, "", "fixture", "ollama");

        assertThat(client.classify(Map.of("title", "Who has the worst face?")))
                .isEqualTo(ShadowTextClient.Result.incomplete("provider_disabled"));
    }

    @ParameterizedTest
    @ValueSource(strings = {"ollama", "llama.cpp"})
    void checksOnlyCompleteStructuredAnswersAndPropagatesStageTrace(String runtime) throws Exception {
        var json = new ObjectMapper();
        boolean llama = runtime.equals("llama.cpp");
        var answer = Map.of("content", "{\"reason\":\"coercion\"}");
        var response = new AtomicReference<Object>(llama
                ? Map.of("choices", List.of(Map.of("finish_reason", "stop", "message", answer)))
                : Map.of("done", true, "message", answer));
        var payload = new AtomicReference<JsonNode>();
        var header = new AtomicReference<String>();
        var server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext(llama ? "/v1/chat/completions" : "/api/chat", exchange -> {
            try (exchange) {
                header.set(exchange.getRequestHeaders().getFirst("traceparent"));
                payload.set(json.readTree(exchange.getRequestBody()));
                byte[] body = json.writeValueAsBytes(response.get());
                exchange.sendResponseHeaders(200, body.length);
                exchange.getResponseBody().write(body);
            }
        });
        var env = new MockEnvironment();
        env.setActiveProfiles("local");
        var client = new ShadowTextClient(json, env, true, "http://127.0.0.1:" + server.getAddress().getPort(), "fixture", runtime);
        assertThat(client.policyVersion()).isEqualTo(llama ? "loose-text-v1-llamacpp" : "loose-text-v1");
        assertThat(client.enforcementPolicyVersion())
                .startsWith("text-enforcement-v1-" + client.policyVersion() + "-model-");
        assertThat(client.photoPolicyVersion()).startsWith("photo-enforcement-v1-");
        var changedModel = new ShadowTextClient(json, env, true,
                "http://127.0.0.1:" + server.getAddress().getPort(), "fixture-revision-2", runtime);
        assertThat(changedModel.enforcementPolicyVersion()).isNotEqualTo(client.enforcementPolicyVersion());

        var spans = new ArrayList<SpanData>();
        var exporter = new SpanExporter() {
            public CompletableResultCode export(Collection<SpanData> batch) { spans.addAll(batch); return CompletableResultCode.ofSuccess(); }
            public CompletableResultCode flush() { return CompletableResultCode.ofSuccess(); }
            public CompletableResultCode shutdown() { return CompletableResultCode.ofSuccess(); }
        };
        var provider = SdkTracerProvider.builder().addSpanProcessor(SimpleSpanProcessor.create(exporter)).build();
        try (var sdk = OpenTelemetrySdk.builder().setTracerProvider(provider).build()) {
            server.start();
            var metrics = new ShadowMetrics(new SimpleMeterRegistry(), sdk);
            var fields = Map.of("title", "private fixture material");
            var parent = sdk.getTracer("test").spanBuilder("photo.process").startSpan();
            try (var scope = parent.makeCurrent()) {
                var result = metrics.check("photo_text", () -> client.classify(fields), ShadowTextClient.Result::metricOutcome);
                assertThat(result.reason()).isEqualTo("coercion");
            } finally {
                parent.end();
            }
            var stage = spans.getFirst();
            assertThat(stage.getName()).isEqualTo("moderation.shadow.photo_text");
            assertThat(stage.getParentSpanId()).isEqualTo(parent.getSpanContext().getSpanId());
            assertThat(stage.getAttributes().asMap()).containsOnlyKeys(AttributeKey.stringKey("outcome"));
            assertThat(stage.getAttributes().get(AttributeKey.stringKey("outcome"))).isEqualTo("would_block");
            assertThat(stage.getStatus().getStatusCode()).isEqualTo(StatusCode.UNSET);
            assertThat(header.get()).isEqualTo("00-" + stage.getTraceId() + "-" + stage.getSpanId() + "-" + stage.getSpanContext().getTraceFlags().asHex());
            var schema = llama ? payload.get().at("/response_format/json_schema/schema") : payload.get().path("format");
            assertThat(schema.at("/properties/reason/enum").toString()).contains("coercion");
            assertThat(payload.get().path("stream").booleanValue()).isFalse();

            response.set(llama ? Map.of("choices", List.of(Map.of("finish_reason", "length", "message", answer)))
                    : Map.of("done", true, "done_reason", "length", "message", answer));
            var incomplete = metrics.check("template_text", () -> client.classify(fields), ShadowTextClient.Result::metricOutcome);
            assertThat(incomplete.reason()).isEqualTo("model_incomplete");
            assertThat(spans.getLast().getStatus().getStatusCode()).isEqualTo(StatusCode.ERROR);

            var malformed = Map.of("content", "{\"reason\":\"allow\"} {}");
            response.set(llama ? Map.of("choices", List.of(Map.of("finish_reason", "stop", "message", malformed)))
                    : Map.of("done", true, "message", malformed));
            assertThat(client.classify(fields).reason()).isEqualTo("model_invalid");
        } finally {
            server.stop(0);
        }
    }
}
