package app.howuliking.notifications;

import java.time.Instant;
import java.util.Collections;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import io.opentelemetry.api.OpenTelemetry;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.scheduling.TaskScheduler;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatIllegalArgumentException;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

class DispatchWorkerTest {
    private final PushQueue queue = mock(PushQueue.class);
    private final IntentFanout fanout = mock(IntentFanout.class);
    private final SimpleMeterRegistry meters = new SimpleMeterRegistry();
    private final PushTelemetry telemetry = new PushTelemetry(meters, OpenTelemetry.noop());
    private final TaskScheduler scheduler = mock(TaskScheduler.class);

    private DispatchWorker worker(PushGateway gateway, int concurrency) {
        return new DispatchWorker(fanout, queue, telemetry, gateway, scheduler, concurrency, 15000);
    }

    private PushQueue.Delivery job(int attempts, Instant expiry) {
        return new PushQueue.Delivery(UUID.randomUUID(), UUID.randomUUID(), "fixture", "ROUND_INVITE",
                UUID.randomUUID(), UUID.randomUUID(), attempts, true, expiry, null, null, Instant.now().minusSeconds(10));
    }

    @Test
    void pollHonorsUpcomingDeadlinesAndFallsBackAfterQueueFailure() {
        var sender = worker(mock(PushGateway.class), 1);
        var now = Instant.now();
        when(queue.nextWake()).thenReturn(now.plusSeconds(3), now.minusSeconds(1), now.plusSeconds(60), null)
                .thenThrow(new IllegalStateException("fixture"));
        assertThat(sender.nextPoll(now)).isEqualTo(now.plusSeconds(3));
        assertThat(sender.nextPoll(now)).isEqualTo(now.plusMillis(250));
        for (int i = 0; i < 3; i++) assertThat(sender.nextPoll(now)).isEqualTo(now.plusSeconds(15));
        assertThat(meters.counter("push.worker.failures", "stage", "queue").count()).isOne();
        assertThatIllegalArgumentException().isThrownBy(() -> worker(null, 0));
        assertThatIllegalArgumentException().isThrownBy(() -> worker(null, 5));
    }

    @Test
    void disconnectedSubscriptionRequestsRecoveryWithoutWaitingForIdlePoll() throws Exception {
        var sender = mock(DispatchWorker.class);
        var connections = mock(org.springframework.data.redis.connection.RedisConnectionFactory.class);
        var listener = new NotificationListener(connections, sender, telemetry);
        try {
            listener.checkSubscription();
            verify(sender).requestRescan();
        } finally {
            listener.close();
        }
    }

    @Test
    void countsExpirySeparatelyAndTimesOnlyAcceptedMessages() {
        var expired = job(0, Instant.now().minusSeconds(1));
        var accepted = job(1, Instant.now().plusSeconds(30));
        var failed = job(2, Instant.now().plusSeconds(30));
        var late = job(0, Instant.now().plusSeconds(30));
        when(queue.claimDue(any())).thenReturn(4);
        when(queue.forDispatch(any())).thenReturn(List.of(expired, accepted, failed, late));
        var sender = worker(jobs -> () -> {
            assertThat(jobs).containsExactly(accepted, failed, late);
            return new PushGateway.SendResult(List.of(PushGateway.Outcome.ACCEPTED,
                    PushGateway.Outcome.RETRY, PushGateway.Outcome.EXPIRED));
        }, 1);
        sender.drain(null);
        verify(queue).completeBatch(any(), eq(List.of(expired, late)));
        verify(queue).acknowledgeAccepted(any(), eq(List.of(accepted)));
        assertThat(meters.counter("push.expired").count()).isEqualTo(2);
        assertThat(meters.counter("push.devices", "outcome", "skipped").count()).isEqualTo(2);
        assertThat(meters.counter("push.retry.attempts", "outcome", "accepted").count()).isOne();
        assertThat(meters.counter("push.retry.attempts", "outcome", "failed").count()).isOne();
        assertThat(meters.timer("push.acceptance.latency").count()).isOne();
        assertThat(meters.timer("push.acceptance.latency").totalTime(TimeUnit.SECONDS)).isGreaterThanOrEqualTo(10);
    }

    @ParameterizedTest
    @ValueSource(ints = {1, 2, 4})
    void cooldownStopsNewClaimsAndWaitsForOutstandingSettlement(int concurrency) throws Exception {
        var started = new CountDownLatch(concurrency);
        var release = new CountDownLatch(1);
        var attempts = new AtomicInteger();
        var cooldown = Instant.now().plusSeconds(90);
        when(queue.claimDue(any())).thenReturn(PushQueue.BATCH_SIZE);
        when(queue.forDispatch(any())).thenAnswer(call -> Collections.nCopies(PushQueue.BATCH_SIZE,
                job(0, Instant.now().plusSeconds(120))));
        var sender = worker(jobs -> () -> {
            attempts.incrementAndGet();
            started.countDown();
            try {
                if (!release.await(5, TimeUnit.SECONDS)) throw new IllegalStateException("fixture wait");
            } catch (InterruptedException interrupted) {
                throw new IllegalStateException(interrupted);
            }
            return new PushGateway.SendResult(Collections.nCopies(jobs.size(), PushGateway.Outcome.RETRY),
                    java.util.Map.of(), cooldown);
        }, concurrency);
        try (var caller = Executors.newSingleThreadExecutor()) {
            var drain = caller.submit(() -> sender.drain(null));
            try {
                assertThat(started.await(5, TimeUnit.SECONDS)).isTrue();
                assertThat(meters.get("push.batches.active").gauge().value()).isEqualTo(concurrency);
                verify(queue, times(concurrency)).claimDue(any());
            } finally {
                release.countDown();
            }
            assertThat(drain.get(5, TimeUnit.SECONDS)).isFalse();
            assertThat(attempts.get()).isEqualTo(concurrency);
            verify(queue, times(concurrency)).retryBatch(any(), anyList());
            assertThat(meters.get("push.batches.active").gauge().value()).isZero();
        }
    }
}
