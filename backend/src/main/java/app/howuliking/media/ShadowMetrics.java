package app.howuliking.media;

import java.util.function.Function;
import java.util.function.Supplier;

import io.micrometer.core.instrument.MeterRegistry;
import io.opentelemetry.api.OpenTelemetry;
import io.opentelemetry.api.trace.StatusCode;
import io.opentelemetry.api.trace.Tracer;
import org.springframework.stereotype.Component;

@Component
class ShadowMetrics {
    private final MeterRegistry meters;

    private final Tracer tracer;

    ShadowMetrics(MeterRegistry meters, OpenTelemetry telemetry) {
        this.tracer = telemetry.getTracer("app.howuliking.moderation");
        this.meters = meters;
    }

    <T> T check(String stage, Supplier<T> work, Function<T, String> outcome) {
        String label = "error";
        var span = tracer.spanBuilder("moderation.shadow." + stage).startSpan();
        try (var scope = span.makeCurrent()) {
            T result = meters.timer("rating.moderation.shadow.duration", "stage", stage).record(work);
            label = outcome.apply(result);
            return result;
        } finally {
            span.setAttribute("outcome", label);
            if (!label.equals("read") && !label.equals("empty") && !label.equals("would_allow") && !label.equals("would_block")) {
                span.setStatus(StatusCode.ERROR);
            }
            span.end();
            meters.counter("rating.moderation.shadow.checks", "stage", stage, "outcome", label).increment();
        }
    }

    void observation(String surface, String outcome) {
        meters.counter("rating.moderation.shadow.observations", "surface", surface, "outcome", outcome).increment();
    }
}
