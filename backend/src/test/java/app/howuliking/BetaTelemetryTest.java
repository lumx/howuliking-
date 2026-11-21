package app.howuliking;

import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import io.opentelemetry.api.OpenTelemetry;
import org.junit.jupiter.api.Test;
import org.slf4j.MDC;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class BetaTelemetryTest {
    @Test
    void nestedFailuresRestoreTheEnclosingLogContext() {
        var telemetry = new BetaTelemetry(OpenTelemetry.noop(), new SimpleMeterRegistry());
        try (var trace = MDC.putCloseable("traceId", "parent"); var span = MDC.putCloseable("spanId", "request")) {
            telemetry.measure("outer", () -> {
                String outerSpan = MDC.get("spanId");
                assertThatThrownBy(() -> telemetry.measure("inner", () -> { throw new IllegalStateException(); }))
                        .isInstanceOf(IllegalStateException.class);
                assertThat(MDC.get("spanId")).isEqualTo(outerSpan);
                return null;
            });
            assertThat(MDC.get("traceId")).isEqualTo("parent");
            assertThat(MDC.get("spanId")).isEqualTo("request");
        }
    }
}
