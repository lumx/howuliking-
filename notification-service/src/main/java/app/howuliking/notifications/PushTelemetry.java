package app.howuliking.notifications;

import java.time.Duration;
import java.time.Instant;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.Supplier;
import java.util.stream.Collectors;

import io.micrometer.core.instrument.MeterRegistry;
import io.opentelemetry.api.OpenTelemetry;
import io.opentelemetry.api.trace.Span;
import io.opentelemetry.api.trace.SpanContext;
import io.opentelemetry.api.trace.SpanId;
import io.opentelemetry.api.trace.SpanKind;
import io.opentelemetry.api.trace.StatusCode;
import io.opentelemetry.api.trace.TraceFlags;
import io.opentelemetry.api.trace.TraceId;
import io.opentelemetry.api.trace.TraceState;
import io.opentelemetry.api.trace.Tracer;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.slf4j.MDC;
import org.springframework.stereotype.Component;

@Component
class PushTelemetry {
    private static final Logger log = LoggerFactory.getLogger(PushTelemetry.class);
    private final MeterRegistry meters;
    private final Tracer tracer;
    private final AtomicInteger active = new AtomicInteger();

    PushTelemetry(MeterRegistry meters, OpenTelemetry telemetry) {
        this.meters = meters;
        this.tracer = telemetry.getTracer("app.howuliking.notifications");
        for (String outcome : List.of("accepted", "rejected", "unregistered", "retry", "exhausted", "skipped"))
            meters.counter("push.devices", "outcome", outcome);
        for (String size : List.of("full", "partial")) meters.timer("push.batch.local", "size", size);
        meters.timer("push.provider.wait");
        meters.gauge("push.batches.active", active);
        meters.timer("push.acceptance.latency");
        meters.counter("push.expired");
        for (String outcome : List.of("accepted", "failed"))
            meters.counter("push.retry.attempts", "outcome", outcome);
        for (String source : List.of("hint", "poll")) {
            for (String result : List.of("worked", "idle", "coalesced", "error"))
                meters.counter("push.worker.wakeups", "source", source, "result", result);
            meters.counter("push.intents.expanded", "source", source);
            meters.counter("push.deliveries.claimed", "source", source);
        }
        for (String stage : List.of("dispatch", "queue")) meters.counter("push.worker.failures", "stage", stage);
    }

    <T> T consume(List<PushQueue.Delivery> jobs, Instant startedAt, Supplier<T> work) {
        var links = new LinkedHashSet<SpanContext>();
        for (var job : jobs) {
            if (job.originTraceId() != null && job.originSpanId() != null
                    && TraceId.isValid(job.originTraceId()) && SpanId.isValid(job.originSpanId())) {
                links.add(SpanContext.createFromRemoteParent(job.originTraceId(), job.originSpanId(),
                        TraceFlags.getDefault(), TraceState.getDefault()));
            }
        }
        var builder = tracer.spanBuilder("push.dispatch").setSpanKind(SpanKind.CONSUMER).setNoParent()
                .setStartTimestamp(startedAt);
        links.forEach(builder::addLink);
        var span = builder.startSpan();
        var previous = MDC.getCopyOfContextMap();
        active.incrementAndGet();
        try (var scope = span.makeCurrent()) {
            var context = span.getSpanContext();
            if (context.isValid()) {
                MDC.put("traceId", context.getTraceId());
                MDC.put("spanId", context.getSpanId());
            }
            if (!links.isEmpty()) MDC.put("originTraceIds", links.stream().map(SpanContext::getTraceId)
                    .distinct().collect(Collectors.joining(" ")));
            try {
                return work.get();
            } catch (RuntimeException failure) {
                failure("dispatch", failure);
                throw failure;
            }
        } finally {
            active.decrementAndGet();
            span.end();
            if (previous == null) MDC.clear();
            else MDC.setContextMap(previous);
        }
    }

    record ProviderResult(PushGateway.SendResult result, long waitNanos) {}

    ProviderResult send(PushGateway.PreparedBatch batch) {
        var span = tracer.spanBuilder("push.provider.send").setSpanKind(SpanKind.CLIENT).startSpan();
        String previousSpan = MDC.get("spanId");
        try (var scope = span.makeCurrent()) {
            if (span.getSpanContext().isValid()) MDC.put("spanId", span.getSpanContext().getSpanId());
            PushGateway.SendResult result;
            long elapsed;
            long start = System.nanoTime();
            try {
                result = batch.send();
            } finally {
                elapsed = System.nanoTime() - start;
                meters.timer("push.provider.wait").record(elapsed, TimeUnit.NANOSECONDS);
            }
            if (result.outcomes().stream().anyMatch(outcome -> outcome == PushGateway.Outcome.RETRY || outcome == PushGateway.Outcome.REJECTED)
                    || result.cooldownUntil() != null)
                span.setStatus(StatusCode.ERROR);
            return new ProviderResult(result, elapsed);
        } catch (RuntimeException failure) {
            span.setStatus(StatusCode.ERROR);
            throw failure;
        } finally {
            span.end();
            if (previousSpan == null) MDC.remove("spanId");
            else MDC.put("spanId", previousSpan);
        }
    }

    void wakeup(String source, String result) {
        meters.counter("push.worker.wakeups", "source", source, "result", result).increment();
    }

    void expanded(String source, int count) {
        meters.counter("push.intents.expanded", "source", source).increment(count);
    }

    void claimed(String source, int count) {
        meters.counter("push.deliveries.claimed", "source", source).increment(count);
    }

    void delivery(PushQueue.Delivery job, PushGateway.Outcome outcome, Instant observedAt) {
        if (outcome == PushGateway.Outcome.EXPIRED) return;
        boolean accepted = outcome == PushGateway.Outcome.ACCEPTED;
        if (accepted) meters.timer("push.acceptance.latency").record(Duration.between(job.createdAt(), observedAt));
        if (job.attempts() > 0) {
            meters.counter("push.retry.attempts", "outcome", accepted ? "accepted" : "failed").increment();
        }
    }

    void skipped(int skipped, int expired) {
        // Expirations are a subset of skipped jobs, excluded from provider retry-rate denominators.
        outcome("skipped", skipped + expired);
        if (expired > 0) meters.counter("push.expired").increment(expired);
    }

    void outcome(String name, int count) {
        if (count > 0) meters.counter("push.devices", "outcome", name).increment(count);
    }

    void complete(int claimed, int accepted, long localNanos, long providerNanos) {
        meters.timer("push.batch.local", "size", claimed == PushQueue.BATCH_SIZE ? "full" : "partial")
                .record(localNanos, TimeUnit.NANOSECONDS);
        log.atInfo().addKeyValue("claimed", claimed).addKeyValue("accepted", accepted)
                .addKeyValue("local_us", localNanos / 1000).addKeyValue("provider_us", providerNanos / 1000).log("Push batch complete");
    }

    void failure(String stage, RuntimeException failure) {
        var span = Span.current();
        boolean standalone = !span.getSpanContext().isValid();
        if (standalone) span = tracer.spanBuilder("push." + stage).setNoParent().startSpan();
        try {
            span.setStatus(StatusCode.ERROR);
            meters.counter("push.worker.failures", "stage", stage).increment();
            var event = log.atWarn().addKeyValue("stage", stage).addKeyValue("failureType", failure.getClass().getSimpleName());
            var context = span.getSpanContext();
            if (context.isValid() && MDC.get("traceId") == null) {
                event.addKeyValue("traceId", context.getTraceId()).addKeyValue("spanId", context.getSpanId());
            }
            event.log("Push processing failed");
        } finally {
            if (standalone) span.end();
        }
    }
}
