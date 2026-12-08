package app.howuliking.notifications;

import java.nio.file.Path;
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
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.data.redis.connection.lettuce.LettuceConnectionFactory;
import org.springframework.data.redis.core.RedisCallback;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.boot.health.contributor.Status;
import org.springframework.scheduling.concurrent.ThreadPoolTaskScheduler;
import org.springframework.transaction.support.TransactionTemplate;
import org.testcontainers.containers.GenericContainer;
import org.testcontainers.images.builder.ImageFromDockerfile;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.postgresql.PostgreSQLContainer;
import org.testcontainers.utility.DockerImageName;
import org.testcontainers.utility.MountableFile;

import static org.assertj.core.api.Assertions.assertThat;

@Testcontainers
class PushQueueTest {
    @Container
    static final PostgreSQLContainer postgres = new PostgreSQLContainer(DockerImageName.parse(
            new ImageFromDockerfile().withDockerfile(Path.of("../config/images/postgres/Dockerfile").toAbsolutePath()).get())
            .asCompatibleSubstituteFor("postgres"));
    @Container
    static final GenericContainer<?> redisServer = new GenericContainer<>("docker.io/library/redis:8.10.1-alpine")
            .withExposedPorts(6379);
    private static LettuceConnectionFactory connections;
    private static StringRedisTemplate redis;
    private static final ThreadPoolTaskScheduler scheduler = new ThreadPoolTaskScheduler();

    private static final io.micrometer.core.instrument.MeterRegistry meters = new io.micrometer.core.instrument.simple.SimpleMeterRegistry();
    private static final PushTelemetry telemetry = new PushTelemetry(meters, io.opentelemetry.api.OpenTelemetry.noop());
    private static JdbcClient jdbc;
    private static TransactionTemplate transactions;
    private static UUID preMigrationDevice;
    private static JdbcClient firebaseRoleJdbc;
    private static JdbcClient subscriptionsRoleJdbc;

    @BeforeAll
    static void upgrade() {
        var dataSource = new DriverManagerDataSource(postgres.getJdbcUrl(), postgres.getUsername(), postgres.getPassword());
        var migration = Flyway.configure().dataSource(dataSource).schemas("howuliking");
        migration.target("21").load().migrate();
        dataSource.setSchema("howuliking");
        jdbc = JdbcClient.create(dataSource);
        transactions = new TransactionTemplate(new DataSourceTransactionManager(dataSource));
        preMigrationDevice = queueRequest(1);
        jdbc.sql("update push_deliveries set next_attempt_at = 'infinity' where device_id = :device")
                .param("device", preMigrationDevice).update();
        migration.target("27").load().migrate();
        // Recreate both roles as they existed before V52, then upgrade the same schema.
        migration.target("51").load().migrate();
        grantPreV52FirebaseSender("howuliking_sender_regression");
        grantSubscriptionsOnlyWorker("howuliking_subscriptions_regression");
        var current = migration.target("latest").load();
        assertThat(current.info().current().getVersion().getVersion()).isEqualTo("51");
        assertThat(current.migrate().migrationsExecuted).isPositive();
        assertThat(current.info().applied()).anyMatch(entry -> entry.getVersion() != null && "28".equals(entry.getVersion().getVersion()));
        assertThat(current.migrate().migrationsExecuted).isZero();
        firebaseRoleJdbc = roleJdbc("howuliking_sender_regression");
        subscriptionsRoleJdbc = roleJdbc("howuliking_subscriptions_regression");
        connections = new LettuceConnectionFactory(redisServer.getHost(), redisServer.getMappedPort(6379));
        connections.afterPropertiesSet();
        redis = new StringRedisTemplate(connections);
        scheduler.initialize();
    }

    @Test
    void v52ReadinessRequiresCooldownGrantsForFirebaseButKeepsSubscriptionsRoleLimited() {
        var management = new WorkerManagement();
        assertThat(management.pushPrimary(firebaseRoleJdbc, true).health().getStatus()).isEqualTo(Status.DOWN);
        org.assertj.core.api.Assertions.assertThatThrownBy(() ->
                new PushQueue(firebaseRoleJdbc, false, "firebase-fixture").claimDue(UUID.randomUUID()))
                .hasMessageContaining("push_firebase_cooldowns");

        assertThat(subscriptionsRoleJdbc.sql("select current_user || ':' || coalesce(current_schema(), 'NULL') || ':' || coalesce(to_regclass('push_devices')::text, 'NULL')")
                .query(String.class).single()).isEqualTo("howuliking_subscriptions_regression:howuliking:push_devices");
        assertThat(management.pushPrimary(subscriptionsRoleJdbc, false).health().getStatus()).isEqualTo(Status.UP);
        assertThat(subscriptionsRoleJdbc.sql("select has_table_privilege(current_user, 'howuliking.push_firebase_cooldowns', 'SELECT')").query(Boolean.class).single()).isFalse();
        assertThat(subscriptionsRoleJdbc.sql("select has_table_privilege(current_user, 'howuliking.push_firebase_cooldowns', 'INSERT')").query(Boolean.class).single()).isFalse();
        assertThat(subscriptionsRoleJdbc.sql("select has_table_privilege(current_user, 'howuliking.push_firebase_cooldowns', 'UPDATE')").query(Boolean.class).single()).isFalse();

        jdbc.sql("grant select, insert, update on howuliking.push_firebase_cooldowns to howuliking_sender_regression").update();
        assertThat(management.pushPrimary(firebaseRoleJdbc, true).health().getStatus()).isEqualTo(Status.UP);
        var worker = new PushQueue(firebaseRoleJdbc, false, "firebase-fixture");
        assertThat(worker.claimDue(UUID.randomUUID())).isZero();
        assertThat(worker.extendCooldown(Instant.now().plusSeconds(60))).isTrue();
    }

    private static JdbcClient roleJdbc(String role) {
        var baseUrl = postgres.getJdbcUrl();
        var url = baseUrl + (baseUrl.contains("?") ? "&" : "?") + "currentSchema=howuliking";
        return JdbcClient.create(new DriverManagerDataSource(url, role, "regression-fixture"));
    }

    private static void createRegressionRole(String role) {
        jdbc.sql("create role " + role + " login password 'regression-fixture'").update();
        jdbc.sql("grant connect on database " + postgres.getDatabaseName() + " to " + role).update();
        jdbc.sql("grant usage on schema howuliking to " + role).update();
    }

    private static void grantPreV52FirebaseSender(String role) {
        createRegressionRole(role);
        for (String grant : List.of(
                "grant select (id, deleted_at, suspended_at) on howuliking.accounts to " + role,
                "grant select (id, closes_at) on howuliking.rounds to " + role,
                "grant select on howuliking.notification_preferences, howuliking.activity_items, howuliking.visible_activity to " + role,
                "grant select, insert, update, delete on howuliking.push_deliveries to " + role,
                "grant select, update (activity_id), delete on howuliking.notification_intents to " + role,
                "grant select, update (id), delete on howuliking.push_devices to " + role,
                "grant select, insert (user_id), update (revision, dirty) on howuliking.push_subscription_versions to " + role)) {
            jdbc.sql(grant).update();
        }
    }

    private static void grantSubscriptionsOnlyWorker(String role) {
        createRegressionRole(role);
        for (String grant : List.of(
                "grant select (user_id, revision, dirty), update (dirty) on howuliking.push_subscription_versions to " + role,
                "grant select (id, deleted_at, suspended_at) on howuliking.accounts to " + role,
                "grant select (user_id, friend_activity, round_invites, round_updates) on howuliking.notification_preferences to " + role,
                "grant select (id, user_id, expires_at) on howuliking.push_devices to " + role,
                "grant select (origin_trace_id, origin_span_id) on howuliking.push_deliveries, howuliking.notification_intents to " + role)) {
            jdbc.sql(grant).update();
        }
    }

    @AfterAll
    static void disconnect() {
        scheduler.destroy();
        if (connections != null) connections.destroy();
    }

    @Test
    void twoWorkersSplitTheBacklogAndPreserveDeliveriesQueuedBeforeMigration() throws Exception {
        jdbc.sql("update push_deliveries set next_attempt_at = now() where device_id = :device")
                .param("device", preMigrationDevice).update();
        queueRequest(29);
        var start = new CountDownLatch(1);
        var first = new PushQueue(jdbc);
        var second = new PushQueue(jdbc);
        UUID firstClaim = UUID.randomUUID();
        UUID secondClaim = UUID.randomUUID();
        try (var executor = Executors.newVirtualThreadPerTaskExecutor()) {
            var left = executor.submit(() -> {
                start.await(10, TimeUnit.SECONDS);
                first.claimDue(firstClaim);
                return first.forDispatch(firstClaim);
            });
            var right = executor.submit(() -> {
                start.await(10, TimeUnit.SECONDS);
                second.claimDue(secondClaim);
                return second.forDispatch(secondClaim);
            });
            start.countDown();
            var a = left.get(10, TimeUnit.SECONDS);
            var b = right.get(10, TimeUnit.SECONDS);
            assertThat(a.size() + b.size()).isEqualTo(30);
            assertThat(a).doesNotContainAnyElementsOf(b);
            assertThat(a).allMatch(PushQueue.Delivery::eligible);
            assertThat(b).allMatch(PushQueue.Delivery::eligible);
            assertThat(java.util.stream.Stream.concat(a.stream(), b.stream()).map(PushQueue.Delivery::deviceId))
                    .contains(preMigrationDevice);
            first.completeBatch(firstClaim, a);
            second.completeBatch(secondClaim, b);
        }
        assertThat(jdbc.sql("select count(*) from push_deliveries").query(Long.class).single()).isZero();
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
        transactions.executeWithoutResult(status -> worker.removeInvalidDevice(expired, original));
        assertThat(jdbc.sql("select delivery_claim from push_deliveries where device_id = :device")
                .param("device", device).query(UUID.class).single()).isEqualTo(current);

        jdbc.sql("update push_devices set token = 'new-token' where id = :device").param("device", device).update();
        transactions.executeWithoutResult(status -> worker.removeInvalidDevice(current, claimed));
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
    void lateUnregistrationRetriesTheRotatedTokenWithTheSameDispatchId() {
        UUID device = queueRequest(1);
        var attempts = new ArrayList<PushQueue.Delivery>();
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
        worker.recover();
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
                .removeInvalidDevice(org.mockito.ArgumentMatchers.any(), org.mockito.ArgumentMatchers.any());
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
        transactions.executeWithoutResult(tx -> actualQueue.removeInvalidDevice(claim, actualQueue.forDispatch(claim).getFirst()));
        assertThat(jdbc.sql("select count(*) from push_devices where id=:id")
                .param("id", invalid).query(Integer.class).single()).isZero();
        jdbc.sql("delete from push_deliveries where device_id=:id").param("id", retry).update();
    }

    @Test
    void repeatedHintsPreserveTheEventAudienceAndCurrentPreferences() {
        UUID user = jdbc.sql("insert into accounts(id, auth_subject) values (gen_random_uuid(), :sub) returning id")
                .param("sub", UUID.randomUUID().toString()).query(UUID.class).single();
        UUID kept = register(user);

        UUID other = register(user);
        UUID rebound = register(user);
        UUID batch = UUID.randomUUID();
        UUID activity = jdbc.sql("""
                insert into activity_items(user_id, kind, entity_id) values (:user,'FIRST_BALLOT', gen_random_uuid()) returning id
                """).param("user", user).query(UUID.class).single();
        var independent = new TransactionTemplate(transactions.getTransactionManager());
        independent.setPropagationBehavior(org.springframework.transaction.TransactionDefinition.PROPAGATION_REQUIRES_NEW);
        transactions.executeWithoutResult(registration -> {
            register(user);
            independent.executeWithoutResult(event -> jdbc.sql("""
                    insert into notification_intents(activity_id, batch_id, origin_trace_id, origin_span_id)
                    values (:activity, :batch, repeat('a',32),repeat('b',16))
                    """).param("activity", activity).param("batch", batch).update());
        });
        register(user);
        jdbc.sql("update push_devices set session_id=gen_random_uuid() where id=:id").param("id", rebound).update();

        var fanout = new IntentFanout(firebaseRoleJdbc);
        fanout.expandHint(batch);
        fanout.expandHint(batch);
        assertThat(jdbc.sql("select device_id from push_deliveries where activity_id=:id")
                .param("id", activity).query(UUID.class).list()).containsExactlyInAnyOrder(kept, other);
        assertThat(jdbc.sql("select distinct origin_trace_id || origin_span_id from push_deliveries where activity_id=:id")
                .param("id", activity).query(String.class).single()).isEqualTo("a".repeat(32) + "b".repeat(16));
        jdbc.sql("insert into notification_preferences(user_id, round_updates) values (:user, false)").param("user", user).update();
        UUID muted = jdbc.sql("""
                insert into activity_items(user_id, kind, entity_id) values (:user,'FIRST_BALLOT', gen_random_uuid()) returning id
                """).param("user", user).query(UUID.class).single();
        jdbc.sql("insert into notification_intents(activity_id,batch_id) values (:activity,:batch)")
                .param("activity", muted).param("batch", batch).update();
        assertThat(fanout.expandHint(batch)).isEqualTo(1);
        assertThat(jdbc.sql("select count(*) from push_deliveries where activity_id=:id")
                .param("id", muted).query(Integer.class).single()).isZero();
        jdbc.sql("delete from activity_items where id in (:first,:second)")
                .param("first", activity).param("second", muted).update();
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
        var docker = redisServer.getDockerClient();
        String redisId = redisServer.getContainerId();
        docker.pauseContainerCmd(redisId).exec();
        try {
            worker.recover();
            worker.recover();
        } finally {
            docker.unpauseContainerCmd(redisId).exec();
            org.awaitility.Awaitility.await().atMost(10, TimeUnit.SECONDS).ignoreExceptions()
                    .until(() -> "PONG".equals(redis.execute((RedisCallback<String>) connection -> connection.ping())));
        }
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

    @Test
    void roundSendFansOutToUpdatedInstallationsAndHonorsPreferenceChanges() {
        UUID owner = UUID.randomUUID();
        jdbc.sql("insert into accounts(id, auth_subject) values (:owner, :subject)")
                .param("owner", owner).param("subject", owner.toString()).update();
        UUID updated = register(owner);
        register(owner);
        jdbc.sql("update push_devices set supports_round_delivery=true where id=:id")
                .param("id", updated).update();
        UUID round = jdbc.sql("""
                insert into rounds(owner_id,title,closes_at) values (:owner,'Fixture',now()+interval '1 day') returning id
                """).param("owner", owner).query(UUID.class).single();
        UUID batch = UUID.randomUUID();
        UUID activity = jdbc.sql("""
                insert into activity_items(user_id, kind, entity_id) values (:owner, 'ROUND_SENT', :round) returning id
                """).param("owner", owner).param("round", round).query(UUID.class).single();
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

    @Test
    void logicalRestorePreservesTheSourceAudienceAndRebasesFutureRegistrations() throws Exception {
        UUID kept = queueRequest(1);
        UUID activity = jdbc.sql("delete from push_deliveries where device_id=:id returning activity_id")
                .param("id", kept).query(UUID.class).single();
        UUID owner = jdbc.sql("select user_id from push_devices where id=:id").param("id", kept).query(UUID.class).single();
        UUID late = register(owner);
        UUID queued = register(owner);
        UUID expired = register(owner);
        jdbc.sql("update push_devices set expires_at=now() where id=:id").param("id", expired).update();
        jdbc.sql("""
                insert into push_deliveries(activity_id,device_id,attempts,next_attempt_at)
                values (:id,:device,3,'infinity')
                """).param("id", activity).param("device", queued).update();
        // The source cluster has advanced well beyond the destination. The second binding was uncommitted at event time.
        jdbc.sql("update push_devices set registered_xid='9000000000', supports_round_delivery=true where id=:id")
                .param("id", kept).update();
        jdbc.sql("update push_devices set registered_xid='9000000001' where id=:id").param("id", late).update();
        jdbc.sql("""
                insert into notification_intents(activity_id,batch_id,registrations,origin_trace_id,origin_span_id)
                values (:id,gen_random_uuid(),'9000000001:9000000002:9000000001',repeat('c',32),repeat('d',16))
                """).param("id", activity).update();
        UUID roundSent = jdbc.sql("""
                insert into activity_items(user_id,kind,entity_id) values (:user,'ROUND_SENT',gen_random_uuid()) returning id
                """).param("user", owner).query(UUID.class).single();
        jdbc.sql("""
                insert into notification_intents(activity_id,batch_id,registrations)
                values (:id,gen_random_uuid(),'9000000001:9000000002:9000000001')
                """).param("id", roundSent).update();
        String database = "restored_push";
        String user = postgres.getUsername();
        try {
            runPostgres("pg_dump", "-U", user, "-Fc", "-f", "/tmp/source.dump", postgres.getDatabaseName());
            runPostgres("createdb", "-U", user, database);
            runPostgres("pg_restore", "-U", user, "-d", database, "--exit-on-error", "/tmp/source.dump");
            recoverPushAudience(database);
            var restoredSource = restoreDataSource(database);
            restoredSource.setSchema("howuliking");
            var restored = JdbcClient.create(restoredSource);
            assertThat(restored.sql("select count(*) from push_devices where id=:id")
                    .param("id", expired).query(Long.class).single()).isZero();
            assertThat(restored.sql("select device_id from push_deliveries where activity_id=:id")
                    .param("id", activity).query(UUID.class).list()).containsExactlyInAnyOrder(kept, queued);
            assertThat(restored.sql("""
                    select attempts=3 and next_attempt_at='infinity' from push_deliveries where activity_id=:id and device_id=:device
                    """).param("id", activity).param("device", queued).query(Boolean.class).single()).isTrue();
            assertThat(restored.sql("select origin_trace_id || origin_span_id from push_deliveries where activity_id=:activity and device_id=:id")
                    .param("activity", activity).param("id", kept).query(String.class).single())
                    .isEqualTo("c".repeat(32) + "d".repeat(16));
            assertThat(restored.sql("select device_id from push_deliveries where activity_id=:id")
                    .param("id", roundSent).query(UUID.class).list()).containsExactly(kept);
            UUID next = restored.sql("""
                    insert into activity_items(user_id,kind,entity_id) values (:user,'FIRST_BALLOT',gen_random_uuid()) returning id
                    """).param("user", owner).query(UUID.class).single();
            UUID batch = UUID.randomUUID();
            restored.sql("insert into notification_intents(activity_id,batch_id) values (:id,:batch)")
                    .param("id", next).param("batch", batch).update();
            restored.sql("insert into push_devices(id,user_id,token) values(gen_random_uuid(),:user,gen_random_uuid()::text)")
                    .param("user", owner).update();
            new IntentFanout(restored).expandHint(batch);
            assertThat(restored.sql("select device_id from push_deliveries where activity_id=:id")
                    .param("id", next).query(UUID.class).list()).containsExactlyInAnyOrder(kept, late, queued);
        } finally {
            jdbc.sql("delete from activity_items where id in (:ids)").param("ids", List.of(activity, roundSent)).update();
        }
    }

    @ParameterizedTest
    @ValueSource(ints = {26, 56})
    void logicalRestoreAcceptsSchemasBeforeRoundDelivery(int version) throws Exception {
        String database = "restored_push_v" + version;
        runPostgres("createdb", "-U", postgres.getUsername(), database);
        var source = restoreDataSource(database);
        Flyway.configure().dataSource(source).schemas("howuliking").target(Integer.toString(version)).load().migrate();
        source.setSchema("howuliking");
        var restored = JdbcClient.create(source);
        UUID owner = restored.sql("""
                insert into accounts(id,auth_subject) values (gen_random_uuid(),gen_random_uuid()::text) returning id
                """)
                .query(UUID.class).single();
        UUID kept = restored.sql("""
                insert into push_devices(id,user_id,token,registered_xid)
                values (gen_random_uuid(),:owner,'legacy-kept','9000000000') returning id
                """).param("owner", owner).query(UUID.class).single();
        restored.sql("""
                insert into push_devices(id,user_id,token,registered_xid)
                values (gen_random_uuid(),:owner,'legacy-late','9000000001')
                """).param("owner", owner).update();
        UUID activity = restored.sql("""
                insert into activity_items(user_id,kind,entity_id) values (:owner,'ROUND_INVITE',gen_random_uuid()) returning id
                """).param("owner", owner).query(UUID.class).single();
        restored.sql("""
                insert into notification_intents(activity_id,batch_id,registrations)
                values (:id,gen_random_uuid(),'9000000001:9000000002:9000000001')
                """).param("id", activity).update();

        recoverPushAudience(database);

        assertThat(restored.sql("select device_id from push_deliveries where activity_id=:id")
                .param("id", activity).query(UUID.class).list()).containsExactly(kept);
        assertThat(restored.sql("select count(*) from notification_intents").query(Long.class).single()).isZero();
        assertThat(restored.sql("select count(*) from push_devices where registered_xid is not null").query(Long.class).single())
                .isZero();
    }

    private static DriverManagerDataSource restoreDataSource(String database) {
        return new DriverManagerDataSource("jdbc:postgresql://" + postgres.getHost() + ":"
                + postgres.getMappedPort(5432) + "/" + database, postgres.getUsername(), postgres.getPassword());
    }

    private static void recoverPushAudience(String database) throws Exception {
        postgres.copyFileToContainer(MountableFile.forHostPath(Path.of("../scripts/restore-push-audience.sql").toAbsolutePath()),
                "/tmp/restore-push-audience.sql");
        runPostgres("psql", "-U", postgres.getUsername(), "-d", database, "-X", "-v", "schema=howuliking",
                "-f", "/tmp/restore-push-audience.sql");
    }

    private static void runPostgres(String... command) throws Exception {
        var result = postgres.execInContainer(command);
        assertThat(result.getExitCode()).as("%s: %s", command[0], result.getStderr()).isZero();
    }

    private static UUID register(UUID user) {
        return jdbc.sql("insert into push_devices(id, user_id, token) values(gen_random_uuid(), :user, gen_random_uuid()::text) returning id")
                .param("user", user).query(UUID.class).single();
    }

    private static UUID queueRequest(int deviceCount) {
        UUID sender = UUID.randomUUID();
        UUID recipient = UUID.randomUUID();
        jdbc.sql("insert into accounts(id, auth_subject) values (:sender, :senderSubject), (:recipient, :recipientSubject)")
                .param("sender", sender).param("senderSubject", sender.toString())
                .param("recipient", recipient).param("recipientSubject", recipient.toString()).update();
        UUID request = jdbc.sql("insert into friend_requests(sender_id, recipient_id) values (:sender, :recipient) returning id")
                .param("sender", sender).param("recipient", recipient).query(UUID.class).single();
        UUID device = jdbc.sql("""
                insert into push_devices(id, user_id, token)
                select gen_random_uuid(), :recipient, gen_random_uuid()::text from generate_series(1, :count)
                returning id
                """).param("recipient", recipient).param("count", deviceCount).query(UUID.class).list().getFirst();
        // Queue rows also exercise rolling upgrades from the API that fanned out on write.
        jdbc.sql("""
                with a as (insert into activity_items(user_id, kind, entity_id)
                    values (:user,'FRIEND_REQUEST', :request) returning id)
                insert into push_deliveries(activity_id, device_id) select a.id, d.id from a, push_devices d
                where d.user_id=:user
                """).param("user", recipient).param("request", request).update();
        return device;
    }
}
