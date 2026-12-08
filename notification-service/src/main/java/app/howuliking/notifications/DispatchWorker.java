package app.howuliking.notifications;

import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.locks.ReentrantLock;

import io.opentelemetry.api.trace.Span;
import io.opentelemetry.api.trace.StatusCode;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.context.annotation.Profile;
import org.springframework.context.event.ContextClosedEvent;
import org.springframework.context.event.EventListener;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.core.task.TaskRejectedException;
import org.springframework.scheduling.TaskScheduler;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

@Component
@Profile("!subscriptions-only")
class DispatchWorker {
    private static final Logger log = LoggerFactory.getLogger(DispatchWorker.class);
    private final IntentFanout fanout;
    private final PushQueue queue;
    private final PushGateway gateway;
    private final PushTelemetry telemetry;
    private final TaskScheduler scheduler;
    private final ReentrantLock activeBatch = new ReentrantLock();
    private final AtomicBoolean rescanRequested = new AtomicBoolean();
    private final AtomicBoolean continuationPending = new AtomicBoolean();
    private volatile boolean stopping;

    DispatchWorker(IntentFanout fanout, PushQueue queue, PushTelemetry telemetry, PushGateway gateway,
            TaskScheduler scheduler) {
        this.fanout = fanout;
        this.queue = queue;
        this.gateway = gateway;
        this.telemetry = telemetry;
        this.scheduler = scheduler;
    }

    @Scheduled(fixedDelayString = "${NOTIFICATION_POLL_MS:15000}")
    void recover() { wake(null); }

    void wake(UUID batch) {
        try {
            if (drain(batch)) scheduleContinuation();
        } catch (RuntimeException logged) {
            // The durable lease and recovery poll handle unsuccessful attempts.
        }
    }

    void requestRescan() {
        rescanRequested.set(true);
        scheduleRescanIfIdle();
    }

    private void scheduleRescanIfIdle() {
        if (!activeBatch.isLocked() && rescanRequested.getAndSet(false)) scheduleContinuation();
    }

    private void scheduleContinuation() {
        if (stopping || !continuationPending.compareAndSet(false, true)) return;
        try {
            scheduler.schedule(() -> {
                continuationPending.set(false);
                recover();
            }, scheduler.getClock().instant());
        } catch (TaskRejectedException rejected) {
            continuationPending.set(false);
            if (!stopping) telemetry.failure("queue", rejected);
        }
    }

    @EventListener(ContextClosedEvent.class)
    @Order(Ordered.HIGHEST_PRECEDENCE)
    void stopClaiming() {
        stopping = true;
        // Finish the current acknowledgement before Spring closes Redis callbacks and the datasource.
        try {
            if (activeBatch.tryLock(45, TimeUnit.SECONDS)) activeBatch.unlock();
            else log.atWarn().addKeyValue("code", "TIMEOUT").log("Push shutdown incomplete");
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            log.atWarn().addKeyValue("code", "INTERRUPTED").log("Push shutdown incomplete");
        }
    }

    boolean drain(UUID hintedBatch) {
        if (stopping) return false;
        String source = hintedBatch == null ? "poll" : "hint";
        if (!activeBatch.tryLock()) {
            telemetry.wakeup(source, "coalesced");
            requestRescan();
            return false;
        }
        String result = "idle";
        boolean inDispatch = false;
        try {
            for (int page = 0; page < 8 && !stopping; page++) {
                var spanStart = Instant.now();
                long started = System.nanoTime();
                int expanded = page == 0 && hintedBatch != null
                        ? fanout.expandHint(hintedBatch) : fanout.recover();
                if (expanded > 0) {
                    telemetry.expanded(source, expanded);
                    result = "worked";
                }
                UUID claim = UUID.randomUUID();
                int count = queue.claimDue(claim);
                boolean providerFailure = false;
                if (count > 0) {
                    telemetry.claimed(source, count);
                    result = "worked";
                    var jobs = queue.forDispatch(claim);
                    inDispatch = true;
                    providerFailure = telemetry.consume(jobs, spanStart, () -> dispatch(jobs, claim, count, started));
                    inDispatch = false;
                }
                if (providerFailure || (count < PushQueue.BATCH_SIZE && expanded < IntentFanout.PAGE_SIZE)) return false;
            }
            return !stopping;
        } catch (RuntimeException failure) {
            result = "error";
            if (!inDispatch) telemetry.failure("queue", failure);
            throw failure;
        } finally {
            activeBatch.unlock();
            scheduleRescanIfIdle();
            telemetry.wakeup(source, result);
        }
    }

    private boolean dispatch(List<PushQueue.Delivery> jobs, UUID claim, int count, long started) {
        var completed = new ArrayList<PushQueue.Delivery>();
        var eligible = new ArrayList<PushQueue.Delivery>();
        for (var job : jobs) {
            if (job.eligible()) eligible.add(job);
            else completed.add(job);
        }
        long providerNanos = 0;
        var accepted = new ArrayList<PushQueue.Delivery>();
        int rejected = 0;
        var invalid = new ArrayList<PushQueue.Delivery>();
        var retries = new ArrayList<PushQueue.Retry>();
        int exhausted = 0;
        Instant cooldownUntil = null;
        if (!eligible.isEmpty()) {
            queue.prepareMeasurements(claim, eligible);
            var batch = gateway.prepare(eligible);
            var timed = telemetry.send(batch);
            var result = timed.result();
            var outcomes = result.outcomes();
            cooldownUntil = result.cooldownUntil();
            providerNanos = timed.waitNanos();
            for (int i = 0; i < eligible.size(); i++) {
                var job = eligible.get(i);
                switch (outcomes.get(i)) {
                    case ACCEPTED -> accepted.add(job);
                    case REJECTED -> {
                        completed.add(job);
                        rejected++;
                    }
                    case INVALID_DEVICE -> invalid.add(job);
                    case RETRY -> {
                        if (job.attempts() + 1 >= PushQueue.MAX_ATTEMPTS) {
                            completed.add(job);
                            exhausted++;
                        } else {
                            retries.add(new PushQueue.Retry(job, result.retryAfter(i)));
                        }
                    }
                }
            }
        }
        telemetry.outcome("accepted", accepted.size());
        telemetry.outcome("rejected", rejected);
        telemetry.outcome("retry", retries.size());
        telemetry.outcome("skipped", jobs.size() - eligible.size());
        telemetry.outcome("exhausted", exhausted);
        telemetry.outcome("unregistered", invalid.size());
        if (rejected + retries.size() + exhausted > 0)
            Span.current().setStatus(StatusCode.ERROR);
        queue.acknowledgeAccepted(claim, accepted);
        if (queue.extendCooldown(cooldownUntil)) {
            log.atWarn().addKeyValue("blockedUntil", cooldownUntil).log("Firebase project cooldown extended");
        }
        queue.completeBatch(claim, completed);
        queue.retryBatch(claim, retries);
        invalid.forEach(job -> queue.removeInvalidDevice(claim, job));
        if (rejected + exhausted + invalid.size() + retries.size() > 0) {
            log.atWarn().addKeyValue("rejected", rejected).addKeyValue("unregistered", invalid.size())
                    .addKeyValue("retry", retries.size()).addKeyValue("exhausted", exhausted).log("Push provider outcomes");
        }
        long localNanos = System.nanoTime() - started - providerNanos;
        telemetry.complete(count, accepted.size(), localNanos, providerNanos);
        log.debug("Notification batch claimed={} eligible={} accepted={} local_us={} provider_us={}",
                count, eligible.size(), accepted.size(), localNanos / 1000, providerNanos / 1000);
        return cooldownUntil != null;
    }
}
