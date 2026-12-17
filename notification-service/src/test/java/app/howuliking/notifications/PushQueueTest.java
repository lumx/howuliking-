package app.howuliking.notifications;

import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.EnumMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

import app.howuliking.events.NotificationEvent;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.data.redis.connection.lettuce.LettuceConnectionFactory;
import org.springframework.data.redis.core.RedisCallback;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.scheduling.concurrent.ThreadPoolTaskScheduler;
import org.testcontainers.containers.GenericContainer;
import org.testcontainers.junit.jupiter.Container;

import static org.assertj.core.api.Assertions.assertThat;

class PushQueueTest extends PushQueueFixture {
    @Container
    static final GenericContainer<?> redisServer = new GenericContainer<>("docker.io/library/redis:8.10.1-alpine")
            .withExposedPorts(6379);
    private static LettuceConnectionFactory connections;
    private static StringRedisTemplate redis;
    private static final ThreadPoolTaskScheduler scheduler = new ThreadPoolTaskScheduler();

    private static final io.micrometer.core.instrument.MeterRegistry meters = new io.micrometer.core.instrument.simple.SimpleMeterRegistry();
    private static final PushTelemetry telemetry = new PushTelemetry(meters, io.opentelemetry.api.OpenTelemetry.noop());
    @BeforeAll
    static void setUp() {
        migrations().load().migrate();
        connect();
        connections = new LettuceConnectionFactory(redisServer.getHost(), redisServer.getMappedPort(6379));
        connections.afterPropertiesSet();
        redis = new StringRedisTemplate(connections);
        scheduler.initialize();
    }

    @AfterAll
    static void disconnect() {
        scheduler.destroy();
        if (connections != null) connections.destroy();
    }

    @Test
    void expiredClaimsCannotAcknowledgeOrRemoveDevicesAndRotatedTokensSurvive() {
        UUID device = queueRequest(1);
        var worker = new PushQueue(jdbc);
        UUID expired = UUID.randomUUID();
        UUID current = UUID.randomUUID();
        worker.claimDue(expired);
        var original = worker.forDispatch(expired).stream().filter(job -> job.deviceId().equals(device)).findFirst().orElseThrow();
        jdbc.sql("update push_deliveries set next_attempt_at = now() where device_id = :device")
                .param("device", device).update();
        worker.claimDue(current);
        jdbc.sql("insert into notification_preferences(user_id, friend_activity) values (:owner, false)")
                .param("owner", original.userId()).update();
        var claimed = worker.forDispatch(current).stream().filter(job -> job.deviceId().equals(device)).findFirst().orElseThrow();
        assertThat(claimed.eligible()).isFalse();
        assertThat(claimed.dispatchId()).isEqualTo(original.dispatchId());
        jdbc.sql("update notification_preferences set friend_activity = true where user_id = :owner")
                .param("owner", original.userId()).update();
        jdbc.sql("update friend_requests set status = 'DECLINED' where id = :id")
                .param("id", claimed.entityId()).update();
        assertThat(worker.forDispatch(current)).filteredOn(job -> job.deviceId().equals(device))
                .singleElement().matches(job -> !job.eligible());
        worker.completeBatch(expired, List.of(original));
        worker.retryBatch(expired, List.of(new PushQueue.Retry(original, null)));
        transactions.executeWithoutResult(status -> worker.removeInvalidDevices(expired, List.of(original)));
        assertThat(jdbc.sql("select delivery_claim from push_deliveries where device_id = :device")
                .param("device", device).query(UUID.class).single()).isEqualTo(current);

        jdbc.sql("update push_devices set token = 'new-token' where id = :device").param("device", device).update();
        transactions.executeWithoutResult(status -> worker.removeInvalidDevices(current, List.of(claimed)));
        assertThat(jdbc.sql("select token from push_devices where id = :device")
                .param("device", device).query(String.class).single()).isEqualTo("new-token");
        UUID next = UUID.randomUUID();
        worker.claimDue(next);
        var rotated = worker.forDispatch(next).stream().filter(job -> job.deviceId().equals(device)).findFirst().orElseThrow();
        assertThat(rotated.dispatchId()).isEqualTo(original.dispatchId());
        assertThat(rotated.token()).isEqualTo("new-token");
        assertThat(rotated.eligible()).isFalse(); // Request was declined during the previous claim.
        worker.completeBatch(next, List.of(rotated));
    }

    @Test
    void invalidBatchOnlyRemovesCurrentRegistrationsAndReschedulesRotations() {
        queueRequest(4);
        var queue = new PushQueue(jdbc);
        UUID claim = UUID.randomUUID();
        queue.claimDue(claim);
        var jobs = queue.forDispatch(claim);
        assertThat(jobs).hasSize(4);
        UUID rotated = jobs.get(0).deviceId();
        UUID reclaimed = jobs.get(1).deviceId();
        UUID moved = jobs.get(2).deviceId();
        UUID next = UUID.randomUUID();
        jdbc.sql("update push_devices set token=gen_random_uuid()::text where id=:id").param("id", rotated).update();
        jdbc.sql("update push_deliveries set delivery_claim=:next where device_id=:id")
                .param("next", next).param("id", reclaimed).update();
        jdbc.sql("""
                update push_devices set user_id=(select sender_id from friend_requests where id=:request) where id=:id
                """).param("request", jobs.get(2).entityId()).param("id", moved).update();

        transactions.executeWithoutResult(tx -> assertThat(queue.removeInvalidDevices(claim, jobs)).isTrue());
        assertThat(jdbc.sql("select id from push_devices where id in (:ids)")
                .param("ids", jobs.stream().map(PushQueue.Delivery::deviceId).toList()).query(UUID.class).list())
                .containsExactlyInAnyOrder(rotated, reclaimed, moved);
        assertThat(jdbc.sql("select delivery_claim is null and next_attempt_at <= now() from push_deliveries where device_id=:id")
                .param("id", rotated).query(Boolean.class).single()).isTrue();
        assertThat(jdbc.sql("select delivery_claim from push_deliveries where device_id=:id")
                .param("id", reclaimed).query(UUID.class).single()).isEqualTo(next);
        jdbc.sql("delete from push_deliveries where device_id in (:ids)").param("ids", List.of(rotated, reclaimed, moved)).update();
    }

    @Test
    void lateUnregistrationRetriesTheRotatedTokenWithTheSameDispatchId() {
        UUID device = queueRequest(1);
        var attempts = new java.util.concurrent.CopyOnWriteArrayList<PushQueue.Delivery>();
        var worker = new DispatchWorker(new IntentFanout(jdbc), new PushQueue(jdbc), telemetry,
                jobs -> () -> {
                    var job = jobs.getFirst();
                    attempts.add(job);
                    if (attempts.size() == 1) {
                        jdbc.sql("update push_devices set token='rotated-fixture' where id=:id").param("id", device).update();
                        return new PushGateway.SendResult(List.of(PushGateway.Outcome.INVALID_DEVICE));
                    }
                    return new PushGateway.SendResult(List.of(PushGateway.Outcome.ACCEPTED));
                }, scheduler);
        worker.recover();
        org.awaitility.Awaitility.await().atMost(5, TimeUnit.SECONDS).until(() -> jdbc.sql(
                "select count(*) from push_deliveries where device_id=:id")
                .param("id", device).query(Integer.class).single() == 0);
        assertThat(attempts).hasSize(2);
        assertThat(attempts.getLast().token()).isEqualTo("rotated-fixture");
        assertThat(attempts.getLast().dispatchId()).isEqualTo(attempts.getFirst().dispatchId());
        assertThat(jdbc.sql("select count(*) from push_deliveries where device_id=:id")
                .param("id", device).query(Integer.class).single()).isZero();
    }

    @ParameterizedTest
    @ValueSource(ints = {2, 3})
    void notificationOutcomesShareOneConsentedAudienceAcrossTwoPhones(int version) {
        UUID device = queueRequest(3);
        UUID owner = jdbc.sql("select user_id from push_devices where id=:id").param("id",device).query(UUID.class).single();
        UUID claim = UUID.randomUUID();
        jdbc.sql("""
                update push_deliveries d set delivery_claim=:claim,next_attempt_at=now()+interval '2 minutes'
                from push_devices p where p.id=d.device_id and p.user_id=:owner
                """).param("claim",claim).param("owner",owner).update();
        var queue = new PushQueue(jdbc,true);
        var jobs = queue.forDispatch(claim);
        assertThat(jobs).hasSize(3).allMatch(PushQueue.Delivery::eligible);
        queue.prepareMeasurements(claim,jobs);
        assertThat(jdbc.sql("select count(*) from product_push_receipts").query(Integer.class).single()).isZero();
        UUID audience = jdbc.sql("""
                insert into product_consent(account_id,enabled,notice_version,changed_at)
                values(:owner,true,:version,now()-interval '1 minute') returning audience_id
                """).param("owner",owner).param("version",version).query(UUID.class).single();
        queue.prepareMeasurements(claim,jobs);
        queue.prepareMeasurements(claim,jobs);
        var accepted = jobs.subList(0,2);
        queue.acknowledgeAccepted(UUID.randomUUID(),accepted);
        assertThat(jdbc.sql("select name from product_export where audience_id=:id").param("id",audience).query(String.class).list()).isEmpty();
        queue.acknowledgeAccepted(claim,accepted);
        queue.acknowledgeAccepted(claim,accepted);
        queue.completeBatch(claim,jobs.subList(2,3));
        assertThat(jdbc.sql("select name from product_export where audience_id=:id").param("id",audience)
                .query(String.class).list()).containsExactly("PUSH_ACCEPTED_FRIEND_REQUEST","PUSH_ACCEPTED_FRIEND_REQUEST");
        jdbc.sql("delete from product_consent where account_id=:owner").param("owner",owner).update();
        assertThat(jdbc.sql("select count(*) from product_push_receipts where audience_id=:id")
                .param("id",audience).query(Integer.class).single()).isZero();
    }

    @Test
    void crashAfterAcceptanceCanReplayOnlyTheOriginalDispatchId() {
        UUID device = queueRequest(1);
        var attempts = new ArrayList<UUID>();
        PushGateway gateway = jobs -> () -> {
            attempts.add(jobs.getFirst().dispatchId());
            return new PushGateway.SendResult(List.of(PushGateway.Outcome.ACCEPTED));
        };
        var fanout = new IntentFanout(jdbc);
        var interrupted = org.mockito.Mockito.spy(new PushQueue(jdbc));
        org.mockito.Mockito.doThrow(new IllegalStateException("acknowledgement fixture")).when(interrupted)
                .completeBatch(org.mockito.ArgumentMatchers.any(), org.mockito.ArgumentMatchers.anyList());
        org.assertj.core.api.Assertions.assertThatThrownBy(() -> new DispatchWorker(fanout, interrupted, telemetry, gateway, scheduler).drain(null))
                .hasMessage("acknowledgement fixture");
        jdbc.sql("update push_deliveries set next_attempt_at=now() where device_id=:id").param("id", device).update();
        var recovered = new DispatchWorker(fanout, new PushQueue(jdbc), telemetry, gateway, scheduler);
        recovered.recover();
        recovered.recover();
        assertThat(attempts).hasSize(2);
        assertThat(attempts.getLast()).isEqualTo(attempts.getFirst());
    }

    @Test
    void mixedResponseCommitsKnownOutcomesBeforeFailingDeviceCleanup() {
        UUID device = queueRequest(4);
        jdbc.sql("update push_deliveries set attempts=5 where device_id=:id").param("id", device).update();
        var queue = org.mockito.Mockito.spy(new PushQueue(jdbc));
        var attempted = new EnumMap<PushGateway.Outcome, UUID>(PushGateway.Outcome.class);
        org.mockito.Mockito.doThrow(new IllegalStateException("cleanup fixture")).when(queue)
                .removeInvalidDevices(org.mockito.ArgumentMatchers.any(), org.mockito.ArgumentMatchers.any());
        var worker = new DispatchWorker(new IntentFanout(jdbc), queue, telemetry, jobs -> () -> new PushGateway.SendResult(
                jobs.stream().map(job -> {
                    if (job.deviceId().equals(device)) return PushGateway.Outcome.RETRY;
                    var outcome = List.of(PushGateway.Outcome.INVALID_DEVICE, PushGateway.Outcome.ACCEPTED,
                            PushGateway.Outcome.RETRY).get(attempted.size());
                    attempted.put(outcome, job.deviceId());
                    return outcome;
                }).toList()), scheduler);
        org.assertj.core.api.Assertions.assertThatThrownBy(() -> worker.drain(null)).hasMessage("cleanup fixture");
        var remaining = jdbc.sql("""
                select d.device_id from push_deliveries d join push_devices p on p.id=d.device_id
                where p.user_id=(select user_id from push_devices where id=:device)
                """).param("device", device).query(UUID.class).list();
        UUID invalid = attempted.get(PushGateway.Outcome.INVALID_DEVICE);
        UUID retry = attempted.get(PushGateway.Outcome.RETRY);
        assertThat(remaining).containsExactlyInAnyOrder(invalid, retry);
        assertThat(jdbc.sql("""
                select attempts=1 and delivery_claim is null and next_attempt_at >= now() + interval '59 seconds'
                from push_deliveries where device_id=:id
                """).param("id", retry).query(Boolean.class).single()).isTrue();
        var actualQueue = new PushQueue(jdbc);
        UUID claim = jdbc.sql("select delivery_claim from push_deliveries where device_id=:id")
                .param("id", invalid).query(UUID.class).single();
        transactions.executeWithoutResult(tx -> actualQueue.removeInvalidDevices(claim, actualQueue.forDispatch(claim)));
        assertThat(jdbc.sql("select count(*) from push_devices where id=:id")
                .param("id", invalid).query(Integer.class).single()).isZero();
        jdbc.sql("delete from push_deliveries where device_id=:id").param("id", retry).update();
    }

    @ParameterizedTest
    @ValueSource(strings = {"FRIEND_REQUEST", "ROUND_SENT", "ROUND_INVITE", "DATA_EXPORT_READY", "ROUND_APPROVED"})
    void recoveryConsumesExpiredAndInAppOnlyIntentsWithoutWritingDeliveries(String kind) {
        UUID device = queueRequest(1);
        UUID activity = jdbc.sql("delete from push_deliveries where device_id=:device returning activity_id")
                .param("device", device).query(UUID.class).single();
        jdbc.sql("update push_devices set supports_round_delivery=true where id=:device")
                .param("device", device).update();
        jdbc.sql("""
                update activity_items set kind=:kind, created_at=now() - case :kind
                    when 'ROUND_SENT' then interval '31 minutes'
                    when 'ROUND_INVITE' then interval '8 days'
                    when 'FRIEND_REQUEST' then interval '25 hours'
                    else interval '0' end
                where id=:activity
                """).param("kind", kind).param("activity", activity).update();
        UUID batch = UUID.randomUUID();
        jdbc.sql("insert into notification_intents(activity_id,batch_id) values (:activity,:batch)")
                .param("activity", activity).param("batch", batch).update();
        assertThat(new IntentFanout(jdbc).expandHint(batch)).isEqualTo(1);
        assertThat(jdbc.sql("select count(*) from push_deliveries where activity_id=:activity")
                .param("activity", activity).query(Integer.class).single()).isZero();
        jdbc.sql("delete from activity_items where id=:activity").param("activity", activity).update();
    }

    @Test
    void hintedFanoutLeavesOtherBatchesForRecovery() {
        UUID firstDevice = queueRequest(1);
        UUID firstActivity = jdbc.sql("delete from push_deliveries where device_id=:id returning activity_id")
                .param("id", firstDevice).query(UUID.class).single();
        UUID secondDevice = queueRequest(1);
        UUID secondActivity = jdbc.sql("delete from push_deliveries where device_id=:id returning activity_id")
                .param("id", secondDevice).query(UUID.class).single();
        UUID hintedBatch = UUID.randomUUID();
        UUID otherBatch = UUID.randomUUID();
        jdbc.sql("insert into notification_intents(activity_id,batch_id) values (:activity,:batch)")
                .param("activity", firstActivity).param("batch", hintedBatch).update();
        jdbc.sql("insert into notification_intents(activity_id,batch_id) values (:activity,:batch)")
                .param("activity", secondActivity).param("batch", otherBatch).update();

        var fanout = new IntentFanout(jdbc);
        fanout.expandHint(hintedBatch);
        assertThat(jdbc.sql("select count(*) from push_deliveries where activity_id=:activity")
                .param("activity", firstActivity).query(Integer.class).single()).isEqualTo(1);
        assertThat(jdbc.sql("select count(*) from push_deliveries where activity_id=:activity")
                .param("activity", secondActivity).query(Integer.class).single()).isZero();
        assertThat(jdbc.sql("select count(*) from notification_intents where batch_id=:batch")
                .param("batch", otherBatch).query(Integer.class).single()).isEqualTo(1);

        fanout.recover();
        assertThat(jdbc.sql("select count(*) from push_deliveries where activity_id=:activity")
                .param("activity", secondActivity).query(Integer.class).single()).isEqualTo(1);
        jdbc.sql("delete from activity_items where id in (:first,:second)")
                .param("first", firstActivity).param("second", secondActivity).update();
    }

    @Test
    void parallelClaimsAreDisjointAndRecheckEligibilityAfterWaitingForCapacity() throws Exception {
        UUID device = queueRequest(51);
        var started = new CountDownLatch(2);
        var release = new CountDownLatch(1);
        var sent = new java.util.concurrent.ConcurrentLinkedQueue<UUID>();
        var worker = new DispatchWorker(new IntentFanout(jdbc), new PushQueue(jdbc), telemetry, jobs -> () -> {
            jobs.forEach(job -> sent.add(job.deviceId()));
            started.countDown();
            try {
                if (!release.await(10, TimeUnit.SECONDS)) throw new IllegalStateException("fixture timeout");
            } catch (InterruptedException interrupted) {
                throw new IllegalStateException(interrupted);
            }
            return new PushGateway.SendResult(java.util.Collections.nCopies(jobs.size(), PushGateway.Outcome.ACCEPTED));
        }, scheduler, 2, 15000);
        try (var callers = Executors.newSingleThreadExecutor()) {
            var drain = callers.submit(worker::recover);
            try {
                assertThat(started.await(5, TimeUnit.SECONDS)).isTrue();
                assertThat(sent).hasSize(50).doesNotHaveDuplicates();
                assertThat(jdbc.sql("select count(*) from push_deliveries where delivery_claim is null")
                        .query(Integer.class).single()).isOne();
                jdbc.sql("""
                        insert into notification_preferences(user_id,friend_activity)
                        select user_id,false from push_devices where id=:device
                        on conflict(user_id) do update set friend_activity=false
                        """).param("device", device).update();
            } finally {
                release.countDown();
            }
            drain.get(5, TimeUnit.SECONDS);
            assertThat(sent).hasSize(50);
            assertThat(jdbc.sql("select count(*) from push_deliveries").query(Integer.class).single()).isZero();
        }
    }

    @Test
    void isolatedRetriesAndExhaustedDevicesDoNotStopBoundedDrain() {
        UUID firstDevice = queueRequest(30);
        UUID activity = jdbc.sql("select activity_id from push_deliveries where device_id=:device")
                .param("device", firstDevice).query(UUID.class).single();
        var devices = jdbc.sql("select device_id from push_deliveries where activity_id=:activity order by device_id")
                .param("activity", activity).query(UUID.class).list();
        UUID retryDevice = devices.get(0);
        UUID exhaustedDevice = devices.get(1);
        jdbc.sql("update push_deliveries set attempts=:attempts where device_id=:device")
                .param("attempts", PushQueue.MAX_ATTEMPTS - 1).param("device", exhaustedDevice).update();
        var calls = new ArrayList<Integer>();
        var worker = new DispatchWorker(new IntentFanout(jdbc),
                new PushQueue(jdbc), telemetry, jobs -> () -> {
                    calls.add(jobs.size());
                    var outcomes = jobs.stream().map(job -> job.deviceId().equals(retryDevice)
                            || job.deviceId().equals(exhaustedDevice)
                            ? PushGateway.Outcome.RETRY : PushGateway.Outcome.ACCEPTED).toList();
                    return new PushGateway.SendResult(outcomes);
                }, scheduler);

        try {
            worker.drain(null);

            assertThat(calls).containsExactly(PushQueue.BATCH_SIZE, 5);
            assertThat(jdbc.sql("select count(*) from push_deliveries where activity_id=:activity")
                    .param("activity", activity).query(Integer.class).single()).isEqualTo(1);
            assertThat(jdbc.sql("select attempts=1 and delivery_claim is null and next_attempt_at>now() from push_deliveries where device_id=:device")
                    .param("device", retryDevice).query(Boolean.class).single()).isTrue();
            assertThat(jdbc.sql("select count(*) from push_deliveries where device_id=:device")
                    .param("device", exhaustedDevice).query(Integer.class).single()).isZero();
            assertThat(jdbc.sql("select count(*) from push_deliveries where activity_id=:activity and device_id<>:retry")
                    .param("activity", activity).param("retry", retryDevice).query(Integer.class).single()).isZero();
        } finally {
            jdbc.sql("delete from activity_items where id=:activity").param("activity", activity).update();
        }
    }

    @Test
    void projectCooldownSurvivesAnotherSenderWakeupAndPoll() {
        UUID firstDevice = queueRequest(30);
        UUID activity = jdbc.sql("select activity_id from push_deliveries where device_id=:device")
                .param("device", firstDevice).query(UUID.class).single();
        String project = "shared-project";
        var firstQueue = new PushQueue(jdbc, false, project);
        var secondQueue = new PushQueue(jdbc, false, project);
        Instant cooldown = Instant.now().truncatedTo(ChronoUnit.SECONDS).plusSeconds(180);
        var fanout = new IntentFanout(jdbc);
        var firstCalls = new ArrayList<Integer>();
        var first = new DispatchWorker(fanout, firstQueue, telemetry, jobs -> () -> {
            firstCalls.add(jobs.size());
            return new PushGateway.SendResult(java.util.Collections.nCopies(jobs.size(), PushGateway.Outcome.RETRY),
                    Map.of(0, cooldown.plusSeconds(30)), cooldown);
        }, scheduler);
        var secondCalls = new ArrayList<Integer>();
        var second = new DispatchWorker(fanout, secondQueue, telemetry, jobs -> () -> {
            secondCalls.add(jobs.size());
            return new PushGateway.SendResult(java.util.Collections.nCopies(jobs.size(), PushGateway.Outcome.ACCEPTED));
        }, scheduler);

        try {
            first.drain(null);
            assertThat(firstQueue.nextWake()).isEqualTo(cooldown);
            first.drain(UUID.randomUUID());
            second.drain(UUID.randomUUID());
            second.recover();

            assertThat(firstCalls).containsExactly(PushQueue.BATCH_SIZE);
            assertThat(secondCalls).isEmpty();
            var retryDeadlines = jdbc.sql("""
                    select next_attempt_at from push_deliveries where activity_id=:activity and attempts=1 and delivery_claim is null
                    order by next_attempt_at
                    """).param("activity", activity).query(OffsetDateTime.class).list().stream()
                    .map(OffsetDateTime::toInstant).toList();
            assertThat(retryDeadlines).hasSize(PushQueue.BATCH_SIZE);
            assertThat(retryDeadlines.subList(0, PushQueue.BATCH_SIZE - 1)).containsOnly(cooldown);
            assertThat(retryDeadlines.getLast()).isEqualTo(cooldown.plusSeconds(30));

            secondQueue.extendCooldown(cooldown.minusSeconds(30));
            assertThat(jdbc.sql("select blocked_until from push_firebase_cooldowns where project_id=:project")
                    .param("project", project).query(OffsetDateTime.class).single().toInstant()).isEqualTo(cooldown);
            jdbc.sql("update push_firebase_cooldowns set blocked_until=now() where project_id=:project")
                    .param("project", project).update();
            second.recover();

            assertThat(secondCalls).containsExactly(5);
            assertThat(jdbc.sql("select count(*) from push_deliveries where activity_id=:activity")
                    .param("activity", activity).query(Integer.class).single()).isEqualTo(PushQueue.BATCH_SIZE);
        } finally {
            jdbc.sql("delete from activity_items where id=:activity").param("activity", activity).update();
            jdbc.sql("delete from push_firebase_cooldowns where project_id=:project").param("project", project).update();
        }
    }

    @Test
    void releasesAnExistingClaimWhenAnotherSenderSetsCooldownBeforeDispatch() {
        UUID device = queueRequest(1);
        UUID claim = UUID.randomUUID();
        var queue = new PushQueue(jdbc, false, "claimed-project");
        var other = new PushQueue(jdbc, false, "claimed-project");
        var cooldown = Instant.now().truncatedTo(ChronoUnit.SECONDS).plusSeconds(90);
        try {
            assertThat(queue.claimDue(claim)).isOne();
            other.extendCooldown(cooldown);

            assertThat(queue.forDispatch(claim)).isEmpty();
            assertThat(jdbc.sql("""
                    select next_attempt_at from push_deliveries where device_id=:device and delivery_claim is null and attempts=0
                    """).param("device", device).query(OffsetDateTime.class).single().toInstant()).isEqualTo(cooldown);
        } finally {
            jdbc.sql("delete from push_deliveries where device_id=:device").param("device", device).update();
            jdbc.sql("delete from push_firebase_cooldowns where project_id='claimed-project'").update();
        }
    }

    private static void whileRedisIsPaused(Runnable check) {
        var docker = redisServer.getDockerClient();
        String redisId = redisServer.getContainerId();
        docker.pauseContainerCmd(redisId).exec();
        try {
            check.run();
        } finally {
            docker.unpauseContainerCmd(redisId).exec();
            org.awaitility.Awaitility.await().atMost(10, TimeUnit.SECONDS).ignoreExceptions()
                    .until(() -> "PONG".equals(redis.execute((RedisCallback<String>) connection -> connection.ping())));
        }
    }

    private static void drainBacklog(DispatchWorker worker) {
        for (int attempt = 0; attempt < 10; attempt++) {
            if (!worker.drain(null)) return;
        }
        throw new AssertionError("Sender still requested more work after ten recovery polls");
    }

    @Test
    void replacementSenderRecoversBacklogAfterRedisOutageAndProviderCooldown() {
        int recipients = 1200;
        var sender = UUID.randomUUID();
        var batch = UUID.randomUUID();
        jdbc.sql("insert into accounts(id,auth_subject) values (:id,cast(:id as text))")
                .param("id", sender).update();
        jdbc.sql("""
                with people as (
                    insert into accounts(id,auth_subject)
                    select gen_random_uuid(),gen_random_uuid()::text from generate_series(1,:count) returning id
                ), registered as (
                    insert into push_devices(id,user_id,token)
                    select gen_random_uuid(),id,gen_random_uuid()::text from people
                ), requests as (
                    insert into friend_requests(sender_id,recipient_id)
                    select :sender,id from people returning id,recipient_id
                )
                insert into activity_items(user_id,kind,entity_id)
                select recipient_id,'FRIEND_REQUEST',id from requests
                """).param("sender", sender).param("count", recipients).update();
        var providerCalls = new AtomicInteger();
        var first = new DispatchWorker(new IntentFanout(jdbc), new PushQueue(jdbc, false, "outage"), telemetry,
                jobs -> () -> {
                    providerCalls.incrementAndGet();
                    return new PushGateway.SendResult(java.util.Collections.nCopies(jobs.size(),PushGateway.Outcome.RETRY),
                            Map.of(), Instant.now().plusSeconds(120));
                }, scheduler);
        var accepted = new ArrayList<UUID>();
        var next = new DispatchWorker(new IntentFanout(jdbc), new PushQueue(jdbc, false, "outage"), telemetry,
                jobs -> () -> {
                    jobs.forEach(job -> accepted.add(job.userId()));
                    return new PushGateway.SendResult(java.util.Collections.nCopies(jobs.size(), PushGateway.Outcome.ACCEPTED));
                }, scheduler);
        whileRedisIsPaused(() -> {
            jdbc.sql("""
                    insert into notification_intents(activity_id,batch_id)
                    select a.id,:batch from activity_items a join friend_requests f on f.id=a.entity_id
                    where f.sender_id=:sender
                    """).param("batch", batch).param("sender", sender).update();
            first.drain(null);
            assertThat(providerCalls.get()).isEqualTo(1);
            // Recover missed hints on the replacement process without bypassing the shared cooldown.
            drainBacklog(next);
            assertThat(accepted).isEmpty();
            assertThat(jdbc.sql("select count(*) from notification_intents where batch_id=:batch")
                    .param("batch", batch).query(Integer.class).single()).isZero();
            assertThat(jdbc.sql("""
                    select count(*) from push_deliveries d join activity_items a on a.id=d.activity_id
                    join friend_requests f on f.id=a.entity_id where f.sender_id=:sender
                    """).param("sender", sender).query(Integer.class).single()).isEqualTo(recipients);
        });
        // Some recipients opt out before retry. Advance only this fixture's backoff and cooldown.
        var withdrawn = jdbc.sql("""
                insert into notification_preferences(user_id,friend_activity)
                select recipient_id,false from friend_requests where sender_id=:sender order by id limit 120
                returning user_id
                """).param("sender", sender).query(UUID.class).list();
        assertThat(withdrawn).hasSize(120);
        jdbc.sql("delete from push_firebase_cooldowns where project_id='outage'").update();
        jdbc.sql("""
                update push_deliveries d set next_attempt_at=now() from activity_items a
                join friend_requests f on f.id=a.entity_id where d.activity_id=a.id and f.sender_id=:sender
                """).param("sender", sender).update();
        drainBacklog(next);
        assertThat(accepted).hasSize(recipients - withdrawn.size()).doesNotHaveDuplicates()
                .doesNotContainAnyElementsOf(withdrawn);
        assertThat(jdbc.sql("""
                select count(*) from push_deliveries d join activity_items a on a.id=d.activity_id
                join friend_requests f on f.id=a.entity_id where f.sender_id=:sender
                """).param("sender", sender).query(Integer.class).single()).isZero();
    }

    @Test
    void staleCrossGroupRequestsAreExcludedAtDispatch() {
        UUID device = queueRequest(1);
        var queue = new PushQueue(jdbc);
        UUID claim = UUID.randomUUID();
        queue.claimDue(claim);
        var job = queue.forDispatch(claim).stream().filter(row -> device.equals(row.deviceId())).findFirst().orElseThrow();
        assertThat(job.eligible()).isTrue();
        jdbc.sql("update accounts set store_review_group='123456abcdef' where id=:id")
                .param("id",job.userId()).update();
        assertThat(queue.forDispatch(claim)).filteredOn(row -> device.equals(row.deviceId()))
                .singleElement().satisfies(row -> assertThat(row.eligible()).isFalse());
        queue.completeBatch(claim, List.of(job));
    }

    @Test
    void lostHintRecoversThroughThePrimaryWhileRedisIsDown() {
        UUID device = queueRequest(1);
        UUID activity = jdbc.sql("delete from push_deliveries where device_id=:id returning activity_id")
                .param("id", device).query(UUID.class).single();
        jdbc.sql("insert into notification_intents(activity_id, batch_id) values (:id, gen_random_uuid())")
                .param("id", activity).update();
        var accepted = new ArrayList<UUID>();
        var sample = new io.micrometer.core.instrument.simple.SimpleMeterRegistry();
        var worker = new DispatchWorker(new IntentFanout(jdbc), new PushQueue(jdbc),
                new PushTelemetry(sample, io.opentelemetry.api.OpenTelemetry.noop()),
                jobs -> () -> new PushGateway.SendResult(jobs.stream().map(job -> {
                    accepted.add(job.dispatchId());
                    return PushGateway.Outcome.ACCEPTED;
                }).toList()), scheduler);
        whileRedisIsPaused(() -> {
            worker.recover();
            worker.recover();
        });
        assertThat(accepted).hasSize(1);
        assertThat(sample.counter("push.worker.wakeups", "source", "poll", "result", "worked").count()).isEqualTo(1);
        assertThat(sample.counter("push.worker.wakeups", "source", "poll", "result", "idle").count()).isEqualTo(1);
        assertThat(sample.counter("push.intents.expanded", "source", "poll").count()).isEqualTo(1);
        assertThat(sample.counter("push.deliveries.claimed", "source", "poll").count()).isEqualTo(1);
        assertThat(jdbc.sql("select count(*) from notification_intents where activity_id=:id")
                .param("id", activity).query(Integer.class).single()).isZero();
        assertThat(jdbc.sql("select count(*) from push_deliveries where activity_id=:id")
                .param("id", activity).query(Integer.class).single()).isZero();
    }

    @Test
    void redisHintWakesTheServiceWithoutWaitingForTheRecoveryPoll() throws Exception {
        var delivered = new CountDownLatch(1);
        var sample = new io.micrometer.core.instrument.simple.SimpleMeterRegistry();
        var localTelemetry = new PushTelemetry(sample, io.opentelemetry.api.OpenTelemetry.noop());
        var worker = new DispatchWorker(new IntentFanout(jdbc), new PushQueue(jdbc), localTelemetry, jobs -> () -> {
            delivered.countDown();
            return new PushGateway.SendResult(java.util.Collections.nCopies(jobs.size(), PushGateway.Outcome.ACCEPTED));
        }, scheduler);
        var listener = new NotificationListener(connections, worker, localTelemetry);
        try {
            listener.reconcile();
            listener.checkSubscription();
            UUID device = queueRequest(1);
            UUID activity = jdbc.sql("delete from push_deliveries where device_id=:id returning activity_id")
                    .param("id", device).query(UUID.class).single();
            var event = new NotificationEvent(UUID.randomUUID());
            jdbc.sql("insert into notification_intents(activity_id, batch_id) values (:id, :batch)")
                    .param("id", activity).param("batch", event.batchId()).update();
            assertThat(redis.convertAndSend(NotificationEvent.CHANNEL, event.encode())).isPositive();
            assertThat(delivered.await(5, TimeUnit.SECONDS)).isTrue();
            org.awaitility.Awaitility.await().atMost(5, TimeUnit.SECONDS).until(() ->
                    sample.counter("push.worker.wakeups", "source", "hint", "result", "worked").count() == 1);
            assertThat(jdbc.sql("select count(*) from push_deliveries where activity_id=:id")
                    .param("id", activity).query(Integer.class).single()).isZero();
            assertThat(sample.counter("push.intents.expanded", "source", "hint").count()).isEqualTo(1);
            assertThat(sample.counter("push.deliveries.claimed", "source", "hint").count()).isEqualTo(1);
            assertThat(sample.counter("push.worker.wakeups", "source", "poll", "result", "worked").count()).isZero();
        } finally {
            listener.close();
        }
    }

    @Test
    void hintDuringPartialBatchSchedulesAnotherDrain() throws Exception {
        UUID first = queueRequest(1);
        var entered = new CountDownLatch(1);
        var release = new CountDownLatch(1);
        var worker = new DispatchWorker(new IntentFanout(jdbc), new PushQueue(jdbc), telemetry, jobs -> () -> {
            if (jobs.stream().anyMatch(job -> job.deviceId().equals(first))) {
                entered.countDown();
                try {
                    if (!release.await(5, TimeUnit.SECONDS)) throw new IllegalStateException("fixture wait expired");
                } catch (InterruptedException interrupted) {
                    Thread.currentThread().interrupt();
                    throw new IllegalStateException(interrupted);
                }
            }
            return new PushGateway.SendResult(jobs.stream().map(job -> PushGateway.Outcome.ACCEPTED).toList());
        }, scheduler);

        try (var caller = Executors.newSingleThreadExecutor()) {
            var sending = caller.submit(worker::recover);
            try {
                assertThat(entered.await(5, TimeUnit.SECONDS)).isTrue();
                UUID second = queueRequest(1);
                UUID activity = jdbc.sql("delete from push_deliveries where device_id=:id returning activity_id")
                        .param("id", second).query(UUID.class).single();
                UUID batch = UUID.randomUUID();
                jdbc.sql("insert into notification_intents(activity_id,batch_id) values (:activity,:batch)")
                        .param("activity", activity).param("batch", batch).update();
                worker.wake(batch);
                release.countDown();
                sending.get(5, TimeUnit.SECONDS);
                org.awaitility.Awaitility.await().atMost(5, TimeUnit.SECONDS).until(() -> jdbc.sql("""
                        select not exists(select from notification_intents where activity_id=:activity)
                            and not exists(select from push_deliveries where activity_id=:activity)
                        """).param("activity", activity).query(Boolean.class).single());
            } finally {
                release.countDown();
            }
        }
    }

    @Test
    void oneWakeDrainsABurstBeyondEightBatchesWithoutAPoll() {
        int deviceCount = 9 * PushQueue.BATCH_SIZE;
        UUID device = queueRequest(deviceCount);
        UUID activity = jdbc.sql("select activity_id from push_deliveries where device_id=:device")
                .param("device", device).query(UUID.class).single();
        var sent = new AtomicInteger();
        var worker = new DispatchWorker(new IntentFanout(jdbc),
                new PushQueue(jdbc), telemetry, jobs -> () -> {
                    sent.addAndGet((int) jobs.stream().filter(job -> activity.equals(job.activityId())).count());
                    return new PushGateway.SendResult(
                            java.util.Collections.nCopies(jobs.size(), PushGateway.Outcome.ACCEPTED));
                }, scheduler);

        worker.wake(null);

        org.awaitility.Awaitility.await().atMost(5, TimeUnit.SECONDS).until(() ->
                jdbc.sql("select count(*) from push_deliveries where activity_id=:activity")
                        .param("activity", activity).query(Integer.class).single() == 0);
        assertThat(sent.get()).isEqualTo(deviceCount);
    }

    @Test
    void inviteDeadlineTracksRoundCloseAndVotesExpireAfterOneDay() {
        UUID device = queueRequest(1);
        UUID owner = jdbc.sql("select user_id from push_devices where id=:device")
                .param("device", device).query(UUID.class).single();
        UUID round = jdbc.sql("""
                insert into rounds(owner_id,title,closes_at) values (:owner,'Fixture',now()+interval '9 days') returning id
                """).param("owner", owner).query(UUID.class).single();
        jdbc.sql("insert into round_recipients(round_id,user_id) values (:round,:owner)")
                .param("round", round).param("owner", owner).update();
        jdbc.sql("""
                update activity_items a set kind='ROUND_INVITE',entity_id=:round
                from push_deliveries d where a.id=d.activity_id and d.device_id=:device
                """).param("device", device).param("round", round).update();
        var queue = new PushQueue(jdbc);
        UUID claim = UUID.randomUUID();
        queue.claimDue(claim);
        var invite = queue.forDispatch(claim).getFirst();
        assertThat(invite.eligible()).isTrue();
        var deadline = jdbc.sql("select created_at + interval '7 days' from activity_items where id=:id")
                .param("id", invite.activityId()).query((row, i) -> row.getTimestamp(1).toInstant()).single();
        assertThat(invite.expiresAt()).isEqualTo(deadline);
        jdbc.sql("update rounds set closes_at=now()-interval '1 second' where id=:id").param("id", round).update();
        assertThat(queue.forDispatch(claim).getFirst().eligible()).isFalse();

        jdbc.sql("update activity_items set kind='FIRST_BALLOT',created_at=now()-interval '25 hours' where id=:id")
                .param("id", invite.activityId()).update();
        var expiredVote = queue.forDispatch(claim).getFirst();
        assertThat(expiredVote.eligible()).isFalse();
        assertThat(expiredVote.dispatchId()).isEqualTo(invite.dispatchId());
        queue.completeBatch(claim, java.util.List.of(expiredVote));
    }

    @Test
    void allVotesInUsesTheRoundUpdatesPreferenceAndRequiresAVisibleHostRound() {
        UUID device = queueRequest(1);
        UUID owner = jdbc.sql("select user_id from push_devices where id=:device")
                .param("device", device).query(UUID.class).single();
        UUID round = jdbc.sql("""
                insert into rounds(owner_id,title,closes_at) values (:owner,'Fixture',now()+interval '1 day') returning id
                """).param("owner", owner).query(UUID.class).single();
        UUID activity = jdbc.sql("""
                update activity_items a set kind='ALL_VOTES_IN',entity_id=:round
                from push_deliveries d where a.id=d.activity_id and d.device_id=:device returning a.id
                """).param("device", device).param("round", round).query(UUID.class).single();
        var queue = new PushQueue(jdbc);
        UUID claim = UUID.randomUUID();
        queue.claimDue(claim);
        try {
            assertThat(queue.forDispatch(claim)).filteredOn(job -> job.activityId().equals(activity))
                    .singleElement().matches(PushQueue.Delivery::eligible);
            jdbc.sql("insert into notification_preferences(user_id,round_updates) values (:owner,false)")
                    .param("owner", owner).update();
            assertThat(queue.forDispatch(claim)).filteredOn(job -> job.activityId().equals(activity))
                    .singleElement().matches(job -> !job.eligible());
            jdbc.sql("update notification_preferences set round_updates=true where user_id=:owner")
                    .param("owner", owner).update();
            jdbc.sql("update rounds set status='DELETED' where id=:round").param("round", round).update();
            assertThat(queue.forDispatch(claim)).filteredOn(job -> job.activityId().equals(activity))
                    .singleElement().matches(job -> !job.eligible());
        } finally {
            jdbc.sql("delete from activity_items where id=:id").param("id", activity).update();
        }
    }

    @ParameterizedTest
    @ValueSource(strings = {"ROUND_SENT", "MODERATION_DECISION", "MODERATION_APPEAL_RESULT"})
    void creatorUpdatesFanOutToCompatibleInstallationsAndHonorPreferenceChanges(String kind) {
        UUID owner = UUID.randomUUID();
        jdbc.sql("insert into accounts(id, auth_subject) values (:owner, :subject)")
                .param("owner", owner).param("subject", owner.toString()).update();
        UUID updated = register(owner);
        register(owner);
        jdbc.sql("update push_devices set supports_round_delivery=:delivery, supports_moderation=:moderation where id=:id")
                .param("delivery", kind.equals("ROUND_SENT")).param("moderation", !kind.equals("ROUND_SENT"))
                .param("id", updated).update();
        UUID round = jdbc.sql("""
                insert into rounds(owner_id,title,closes_at) values (:owner,'Fixture',now()+interval '1 day') returning id
                """).param("owner", owner).query(UUID.class).single();
        UUID batch = UUID.randomUUID();
        UUID activity = jdbc.sql("""
                insert into activity_items(user_id, kind, entity_id) values (:owner, :kind, :round) returning id
                """).param("owner", owner).param("kind", kind).param("round", round).query(UUID.class).single();
        jdbc.sql("insert into notification_intents(activity_id,batch_id) values (:id,:batch)")
                .param("id", activity).param("batch", batch).update();

        var queue = new PushQueue(jdbc);
        UUID claim = UUID.randomUUID();
        try {
            new IntentFanout(jdbc).expandHint(batch);
            queue.claimDue(claim);
            assertThat(queue.forDispatch(claim)).filteredOn(job -> job.activityId().equals(activity))
                    .singleElement().matches(job -> job.deviceId().equals(updated) && job.eligible());
            jdbc.sql("insert into notification_preferences(user_id,round_updates) values (:owner,false)")
                    .param("owner", owner).update();
            assertThat(queue.forDispatch(claim)).filteredOn(job -> job.activityId().equals(activity))
                    .singleElement().matches(job -> !job.eligible());
        } finally {
            jdbc.sql("delete from activity_items where id=:id").param("id", activity).update();
        }
    }

    @Test
    void expiringBindingCapsProviderLifetimeAndRenewalDropsItsOldClaim() {
        UUID device = queueRequest(1);
        var queue = new PushQueue(jdbc);
        UUID claim = UUID.randomUUID();
        queue.claimDue(claim);
        var end = jdbc.sql("update push_devices set expires_at=now()+interval '1 minute' where id=:id returning expires_at")
                .param("id", device).query((row, i) -> row.getTimestamp(1).toInstant()).single();
        assertThat(queue.forDispatch(claim).getFirst().expiresAt()).isEqualTo(end);
        jdbc.sql("update push_devices set expires_at=now() where id=:id").param("id", device).update();
        assertThat(queue.forDispatch(claim).getFirst().eligible()).isFalse();
        jdbc.sql("update push_devices set expires_at=now()+interval '1 day' where id=:id").param("id", device).update();
        assertThat(queue.forDispatch(claim)).isEmpty();
    }

}
