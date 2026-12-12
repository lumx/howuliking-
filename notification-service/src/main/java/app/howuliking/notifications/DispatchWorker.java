package app.howuliking.notifications;

import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorCompletionService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.locks.ReentrantLock;

import io.opentelemetry.api.trace.Span;
import io.opentelemetry.api.trace.StatusCode;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.annotation.Profile;
import org.springframework.context.event.ContextClosedEvent;
import org.springframework.context.event.EventListener;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.core.task.TaskRejectedException;
import org.springframework.scheduling.TaskScheduler;
import org.springframework.stereotype.Component;
import org.springframework.util.Assert;

@Component
@Profile("!subscriptions-only")
class DispatchWorker {
    private static final Logger log = LoggerFactory.getLogger(DispatchWorker.class);
    private final IntentFanout fanout;
    private final PushQueue queue;
    private final PushGateway gateway;
    private final PushTelemetry telemetry;
    private final TaskScheduler scheduler;
    private final int concurrency;
    private final long pollMs;
    private final ReentrantLock activeDrain = new ReentrantLock();
    private final AtomicBoolean rescanRequested = new AtomicBoolean();
    private final AtomicBoolean continuationPending = new AtomicBoolean();
    private volatile boolean stopping;

    DispatchWorker(IntentFanout fanout, PushQueue queue, PushTelemetry telemetry, PushGateway gateway,
            TaskScheduler scheduler) {
        this(fanout, queue, telemetry, gateway, scheduler, 1, 15000);
    }

    @Autowired
    DispatchWorker(IntentFanout fanout, PushQueue queue, PushTelemetry telemetry, PushGateway gateway,
            TaskScheduler scheduler, @Value("${NOTIFICATION_CONCURRENT_BATCHES:1}") int concurrency,
            @Value("${NOTIFICATION_POLL_MS:15000}") long pollMs) {
        Assert.isTrue(concurrency >= 1 && concurrency <= 4, "Use one to four concurrent notification batches.");
        Assert.isTrue(pollMs > 0, "Notification poll interval must be positive.");
        this.concurrency = concurrency;
        this.pollMs = pollMs;
        this.fanout = fanout;
        this.queue = queue;
        this.gateway = gateway;
        this.telemetry = telemetry;
        this.scheduler = scheduler;
    }

    @EventListener(ApplicationReadyEvent.class)
    void startPolling() {
        // One recurring timer per worker, even when many deliveries share a retry deadline.
        scheduler.schedule(this::recover, context -> {
            if (stopping) return null;
            if (context.lastCompletion() == null) return context.getClock().instant();
            return nextPoll(context.getClock().instant());
        });
    }

    Instant nextPoll(Instant now) {
        Instant fallback = now.plusMillis(pollMs);
        try {
            Instant due = queue.nextWake();
            if (due != null && due.isBefore(fallback)) {
                // A retry can become due during settlement. Bound the rescan rate on a busy primary.
                var earliest = now.plusMillis(Math.min(250, pollMs));
                return due.isBefore(earliest) ? earliest : due;
            }
        } catch (RuntimeException failure) {
            telemetry.failure("queue", failure);
        }
        return fallback;
    }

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
        if (!activeDrain.isLocked() && rescanRequested.getAndSet(false)) scheduleContinuation();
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
            if (activeDrain.tryLock(45, TimeUnit.SECONDS)) activeDrain.unlock();
            else log.atWarn().addKeyValue("code", "TIMEOUT").log("Push shutdown incomplete");
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            log.atWarn().addKeyValue("code", "INTERRUPTED").log("Push shutdown incomplete");
        }
    }

    boolean drain(UUID hintedBatch) {
        if (stopping) return false;
        String source = hintedBatch == null ? "poll" : "hint";
        if (!activeDrain.tryLock()) {
            telemetry.wakeup(source, "coalesced");
            requestRescan();
            return false;
        }
        String result = "idle";
        // Acquire capacity before claiming. A slow provider must never leave jobs waiting out a lease
        // in a local executor queue. The coordinator holds the drain lock through final settlement.
        try (var pool = concurrency == 1 ? null : Executors.newVirtualThreadPerTaskExecutor()) {
            var pending = pool == null ? null : new ExecutorCompletionService<Boolean>(pool);
            int running = 0;
            boolean more = true;
            boolean paused = false;
            for (int page = 0; page < 8 && more && !paused && !stopping; page++) {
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
                more = count == PushQueue.BATCH_SIZE || expanded == IntentFanout.PAGE_SIZE;
                if (count == 0) continue;
                telemetry.claimed(source, count);
                result = "worked";
                if (pending == null) {
                    paused = dispatchClaim(claim, count, spanStart, started);
                } else {
                    pending.submit(() -> dispatchClaim(claim, count, spanStart, started));
                    if (++running == concurrency) {
                        paused = awaitBatch(pending);
                        running--;
                    }
                }
            }
            while (running-- > 0) paused |= awaitBatch(pending);
            return more && !paused && !stopping;
        } catch (RuntimeException failure) {
            result = "error";
            if (failure instanceof DispatchFailure) throw (RuntimeException) failure.getCause();
            telemetry.failure("queue", failure);
            throw failure;
        } finally {
            activeDrain.unlock();
            scheduleRescanIfIdle();
            telemetry.wakeup(source, result);
        }
    }

    private static boolean awaitBatch(ExecutorCompletionService<Boolean> pending) {
        try {
            return pending.take().get();
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException("Interrupted waiting for push settlement", interrupted);
        } catch (ExecutionException failed) {
            if (failed.getCause() instanceof RuntimeException cause) throw cause;
            throw new IllegalStateException("Push settlement failed", failed.getCause());
        }
    }

    // The consumer span already recorded this failure. Do not count it a second time as a queue error.
    private static class DispatchFailure extends RuntimeException {
        DispatchFailure(RuntimeException cause) { super(cause); }
    }

    private boolean dispatchClaim(UUID claim, int count, Instant spanStart, long started) {
        var jobs = queue.forDispatch(claim);
        try {
            return telemetry.consume(jobs, spanStart, () -> dispatch(jobs, claim, count, started));
        } catch (RuntimeException failure) {
            throw new DispatchFailure(failure);
        }
    }

    private boolean dispatch(List<PushQueue.Delivery> jobs, UUID claim, int count, long started) {
        var completed = new ArrayList<PushQueue.Delivery>();
        var eligible = new ArrayList<PushQueue.Delivery>();
        int expired = 0;
        var now = Instant.now();
        for (var job : jobs) {
            if (!job.expiresAt().isAfter(now)) {
                expired++;
                completed.add(job);
            } else if (job.eligible()) eligible.add(job);
            else completed.add(job);
        }
        int skipped = completed.size() - expired;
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
            var observedAt = Instant.now();
            var result = timed.result();
            var outcomes = result.outcomes();
            cooldownUntil = result.cooldownUntil();
            providerNanos = timed.waitNanos();
            for (int i = 0; i < eligible.size(); i++) {
                var job = eligible.get(i);
                telemetry.delivery(job, outcomes.get(i), observedAt);
                switch (outcomes.get(i)) {
                    case EXPIRED -> {
                        expired++;
                        completed.add(job);
                    }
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
        telemetry.skipped(skipped, expired);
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
        for (var job : invalid) {
            if (queue.removeInvalidDevice(claim, job)) requestRescan();
        }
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
