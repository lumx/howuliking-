package app.howuliking;

import java.util.function.Supplier;

import io.micrometer.core.instrument.MeterRegistry;
import io.opentelemetry.api.OpenTelemetry;
import io.opentelemetry.api.trace.Span;
import io.opentelemetry.api.trace.SpanContext;
import io.opentelemetry.api.trace.StatusCode;
import io.opentelemetry.api.trace.TraceFlags;
import io.opentelemetry.api.trace.TraceState;
import io.opentelemetry.api.trace.Tracer;
import org.slf4j.MDC;
import org.springframework.stereotype.Component;
import software.amazon.awssdk.services.s3.model.S3Exception;

import static java.util.concurrent.TimeUnit.NANOSECONDS;

@Component
public class BetaTelemetry {
    private final Tracer tracer;
    private final MeterRegistry meters;

    BetaTelemetry(OpenTelemetry telemetry, MeterRegistry meters) {
        this.tracer = telemetry.getTracer("app.howuliking.beta");
        this.meters = meters;
    }

    public <T> T measure(String operation, Supplier<T> work) {
        return measure(operation, null, null, work);
    }

    public <T> T measure(String operation, String traceId, String spanId, Supplier<T> work) {
        var builder = tracer.spanBuilder(operation);
        if (traceId != null && spanId != null) {
            builder.setNoParent().addLink(SpanContext.create(traceId, spanId, TraceFlags.getSampled(), TraceState.getDefault()));
        }
        Span span = builder.startSpan();
        var context = span.getSpanContext();
        String outcome = "success";
        long start = System.nanoTime();
        String previousTrace = MDC.get("traceId");
        String previousSpan = MDC.get("spanId");
        try (var scope = span.makeCurrent();
             var traceLog = MDC.putCloseable("traceId", context.getTraceId());
             var spanLog = MDC.putCloseable("spanId", context.getSpanId())) {
            return work.get();
        } catch (RuntimeException failure) {
            outcome = switch (failure) {
                case S3Exception s3 when s3.statusCode() == 404 -> "not_found";
                case S3Exception s3 when s3.statusCode() >= 400 && s3.statusCode() < 500 -> "upstream_4xx";
                case S3Exception s3 when s3.statusCode() >= 500 -> "upstream_5xx";
                case ApiFailure domain when domain.status().is4xxClientError() -> "rejected";
                default -> "error";
            };
            if (!outcome.equals("not_found") && !outcome.equals("rejected")) span.setStatus(StatusCode.ERROR);
            throw failure;
        } finally {
            if (previousTrace != null) MDC.put("traceId", previousTrace);
            if (previousSpan != null) MDC.put("spanId", previousSpan);
            span.setAttribute("outcome", outcome);
            span.end();
            meters.timer("rating.operation", "operation", operation, "outcome", outcome)
                    .record(System.nanoTime() - start, NANOSECONDS);
        }
    }

    public void count(String name, String outcome) {
        meters.counter(name, "outcome", outcome).increment();
    }

    public void markCurrentError() {
        Span.current().setStatus(StatusCode.ERROR);
    }
}
