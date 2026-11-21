package app.howuliking.activity;

import app.howuliking.BetaTestImages;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.transaction.support.TransactionTemplate;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.postgresql.PostgreSQLContainer;

import static org.assertj.core.api.Assertions.assertThat;

@Testcontainers
class PushQueueTest {
    @Container
    static final PostgreSQLContainer postgres = BetaTestImages.postgres();

    private static JdbcClient jdbc;
    private static TransactionTemplate transactions;
    private static UUID preMigrationDevice;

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
        migration.target("latest").load().migrate();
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
                return first.claim(firstClaim);
            });
            var right = executor.submit(() -> {
                start.await(10, TimeUnit.SECONDS);
                return second.claim(secondClaim);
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
            a.forEach(job -> first.complete(firstClaim, job));
            b.forEach(job -> second.complete(secondClaim, job));
        }
        assertThat(jdbc.sql("select count(*) from push_deliveries").query(Long.class).single()).isZero();
    }

    @Test
    void expiredClaimsCannotAcknowledgeOrRemoveDevicesAndRotatedTokensSurvive() {
        UUID device = queueRequest(1);
        var worker = new PushQueue(jdbc);
        UUID expired = UUID.randomUUID();
        UUID current = UUID.randomUUID();
        var original = worker.claim(expired).stream().filter(job -> job.deviceId().equals(device)).findFirst().orElseThrow();
        jdbc.sql("update push_deliveries set next_attempt_at = now() where device_id = :device")
                .param("device", device).update();
        jdbc.sql("insert into notification_preferences(user_id, friend_activity) values (:owner, false)")
                .param("owner", original.userId()).update();
        var claimed = worker.claim(current).stream().filter(job -> job.deviceId().equals(device)).findFirst().orElseThrow();
        assertThat(claimed.eligible()).isFalse();
        worker.complete(expired, original);
        worker.retry(expired, original);
        transactions.executeWithoutResult(status -> worker.removeInvalidDevice(expired, original));
        assertThat(jdbc.sql("select delivery_claim from push_deliveries where device_id = :device")
                .param("device", device).query(UUID.class).single()).isEqualTo(current);

        jdbc.sql("update push_devices set token = 'new-token' where id = :device").param("device", device).update();
        transactions.executeWithoutResult(status -> worker.removeInvalidDevice(current, claimed));
        assertThat(jdbc.sql("select token from push_devices where id = :device")
                .param("device", device).query(String.class).single()).isEqualTo("new-token");
        assertThat(jdbc.sql("select delivery_claim from push_deliveries where device_id = :device")
                .param("device", device).query(UUID.class).optional()).isEmpty();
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
        // The same insertion path used by API mutations queues deliveries for every registered device.
        transactions.executeWithoutResult(status -> new ActivityWriter(jdbc, true).add(recipient, "FRIEND_REQUEST", request));
        return device;
    }
}
