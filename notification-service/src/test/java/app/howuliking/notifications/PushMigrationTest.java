package app.howuliking.notifications;

import java.nio.file.Path;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.boot.health.contributor.Status;
import org.testcontainers.utility.MountableFile;

import static org.assertj.core.api.Assertions.assertThat;

class PushMigrationTest extends PushQueueFixture {
    private static UUID preMigrationDevice;
    private static JdbcClient firebaseRoleJdbc;
    private static JdbcClient subscriptionsRoleJdbc;

    @BeforeAll
    static void upgrade() throws Exception {
        var migration = migrations();
        migration.target("21").load().migrate();
        connect();
        preMigrationDevice = queueRequest(1);
        jdbc.sql("update push_deliveries set next_attempt_at = 'infinity' where device_id = :device")
                .param("device", preMigrationDevice).update();
        migration.target("27").load().migrate();
        // Recreate both roles as they existed before V52, then upgrade the same schema.
        migration.target("51").load().migrate();
        grantPreV52FirebaseSender("howuliking_sender_regression");
        grantSubscriptionsOnlyWorker("howuliking_subscriptions");
        jdbc.sql("comment on role howuliking_subscriptions is 'howuliking subscription cache worker'").update();
        var current = migration.target("latest").load();
        assertThat(current.info().current().getVersion().getVersion()).isEqualTo("51");
        assertThat(current.migrate().migrationsExecuted).isPositive();
        assertThat(current.info().applied()).anyMatch(entry -> entry.getVersion() != null && "28".equals(entry.getVersion().getVersion()));
        assertThat(current.migrate().migrationsExecuted).isZero();
        firebaseRoleJdbc = roleJdbc("howuliking_sender_regression");
        postgres.copyFileToContainer(MountableFile.forHostPath(
                Path.of("../config/workstation/notification-subscriptions.sql").toAbsolutePath()), "/tmp/subscriptions.sql");
        for (int attempt = 0; attempt < 2; attempt++) {
            runPostgres("psql", "-X", "-U", postgres.getUsername(), "-d", postgres.getDatabaseName(),
                    "-f", "/tmp/subscriptions.sql");
        }
        subscriptionsRoleJdbc = roleJdbc("howuliking_subscriptions");
    }

    @Test
    void v52ReadinessRequiresCooldownGrantsForFirebaseButKeepsSubscriptionsRoleLimited() {
        var management = new WorkerManagement();
        assertThat(management.pushPrimary(firebaseRoleJdbc, true).health().getStatus()).isEqualTo(Status.DOWN);
        org.assertj.core.api.Assertions.assertThatThrownBy(() ->
                new PushQueue(firebaseRoleJdbc, false, "firebase-fixture").claimDue(UUID.randomUUID()))
                .hasMessageContaining("push_firebase_cooldowns");

        assertThat(subscriptionsRoleJdbc.sql("select current_user || ':' || coalesce(current_schema(), 'NULL') || ':' || coalesce(to_regclass('push_devices')::text, 'NULL')")
                .query(String.class).single()).isEqualTo("howuliking_subscriptions:howuliking:push_devices");
        assertThat(management.pushPrimary(subscriptionsRoleJdbc, false).health().getStatus()).isEqualTo(Status.UP);
        assertThat(subscriptionsRoleJdbc.sql("""
                select table_name || '.' || column_name from information_schema.column_privileges
                where table_schema='howuliking' and grantee=current_user and privilege_type='SELECT'
                """).query(String.class).list()).containsExactlyInAnyOrder(
                "push_devices.expires_at", "notification_intents.origin_trace_id", "notification_intents.origin_span_id",
                "push_deliveries.origin_trace_id", "push_deliveries.origin_span_id");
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
        jdbc.sql("update push_devices set supports_moderation=true where id=:device")
                .param("device", kept).update();
        var suppressed = jdbc.sql("""
                insert into activity_items(user_id,kind,entity_id,created_at) values
                    (:owner,'ROUND_APPROVED',gen_random_uuid(),now()),
                    (:owner,'ROUND_SENT',gen_random_uuid(),now()-interval '31 minutes'),
                    (:owner,'ROUND_INVITE',gen_random_uuid(),now()-interval '8 days'),
                    (:owner,'FRIEND_ACCEPTED',gen_random_uuid(),now()-interval '25 hours')
                returning id
                """).param("owner", owner).query(UUID.class).list();
        jdbc.sql("""
                insert into notification_intents(activity_id,batch_id,registrations)
                select id,gen_random_uuid(),'9000000001:9000000002:9000000001' from activity_items where id in (:ids)
                """).param("ids", suppressed).update();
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
            assertThat(restored.sql("select count(*) from push_deliveries where activity_id in (:ids)")
                    .param("ids", suppressed).query(Long.class).single()).isZero();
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
            jdbc.sql("delete from activity_items where id in (:ids)").param("ids", suppressed).update();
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
}
