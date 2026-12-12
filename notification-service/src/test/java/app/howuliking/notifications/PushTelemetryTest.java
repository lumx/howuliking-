package app.howuliking.notifications;

import java.time.Instant;
import java.util.List;

import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import io.opentelemetry.api.trace.Span;
import io.opentelemetry.sdk.OpenTelemetrySdk;
import io.opentelemetry.sdk.trace.ReadableSpan;
import io.opentelemetry.sdk.trace.SdkTracerProvider;
import io.opentelemetry.sdk.trace.export.SimpleSpanProcessor;
import io.opentelemetry.sdk.trace.export.SpanExporter;
import org.junit.jupiter.api.Test;
import org.slf4j.MDC;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class PushTelemetryTest {
    @Test
    void retriesLinkDistinctValidOriginsAndRestoreTheLoggingContextAfterFailure() {
        var meters = new SimpleMeterRegistry();
        var provider = SdkTracerProvider.builder().addSpanProcessor(SimpleSpanProcessor.create(SpanExporter.composite())).build();
        try (var sdk = OpenTelemetrySdk.builder().setTracerProvider(provider).build();
             var prior = MDC.putCloseable("traceId", "prior-context")) {
            var telemetry = new PushTelemetry(meters, sdk);
            String trace = "a".repeat(32);
            var origin = job(trace, "b".repeat(16));
            var jobs = List.of(origin, origin, job(null, null), job("invalid", "x"), job("c".repeat(32), "d".repeat(16)));
            assertThatThrownBy(() -> telemetry.consume(jobs, Instant.now(), () -> {
                var dispatch = (ReadableSpan) Span.current();
                assertThat(dispatch.getParentSpanContext().isValid()).isFalse();
                assertThat(dispatch.toSpanData().getLinks()).hasSize(2);
                String id = dispatch.getSpanContext().getTraceId();
                assertThat(MDC.get("traceId")).isEqualTo(id).isNotEqualTo(trace);
                assertThat(MDC.get("originTraceIds")).isEqualTo(trace + " " + "c".repeat(32));
                telemetry.send(() -> {
                    var providerSpan = (ReadableSpan) Span.current();
                    assertThat(providerSpan.getParentSpanContext()).isEqualTo(dispatch.getSpanContext());
                    assertThat(MDC.get("spanId")).isEqualTo(providerSpan.getSpanContext().getSpanId());
                    return new PushGateway.SendResult(List.of(PushGateway.Outcome.ACCEPTED));
                });
                assertThat(MDC.get("spanId")).isEqualTo(dispatch.getSpanContext().getSpanId());
                throw new IllegalStateException("fixture");
            })).isInstanceOf(IllegalStateException.class).hasMessage("fixture");
            assertThat(meters.get("push.worker.failures").tag("stage", "dispatch").counter().count()).isOne();
            assertThat(meters.get("push.provider.wait").timer().count()).isOne();
            assertThat(MDC.get("traceId")).isEqualTo("prior-context");
            assertThat(MDC.get("originTraceIds")).isNull();
        }
    }

    private PushQueue.Delivery job(String trace, String span) {
        return new PushQueue.Delivery(null, null, null, null, null, null, 0, true, null, trace, span, Instant.now());
    }
}
