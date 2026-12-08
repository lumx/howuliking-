package app.howuliking.notifications;

import java.nio.file.Path;
import java.util.UUID;

import org.flywaydb.core.Flyway;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.transaction.support.TransactionTemplate;
import org.testcontainers.images.builder.ImageFromDockerfile;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.postgresql.PostgreSQLContainer;
import org.testcontainers.utility.DockerImageName;

@Testcontainers
abstract class PushQueueFixture {
    @Container
    static final PostgreSQLContainer postgres = new PostgreSQLContainer(DockerImageName.parse(
            new ImageFromDockerfile().withDockerfile(Path.of("../config/images/postgres/Dockerfile").toAbsolutePath()).get())
            .asCompatibleSubstituteFor("postgres"));
    static JdbcClient jdbc;
    static TransactionTemplate transactions;

    static org.flywaydb.core.api.configuration.FluentConfiguration migrations() {
        return Flyway.configure().schemas("howuliking")
                .dataSource(postgres.getJdbcUrl(), postgres.getUsername(), postgres.getPassword());
    }

    static void connect() {
        var source = new DriverManagerDataSource(postgres.getJdbcUrl(), postgres.getUsername(), postgres.getPassword());
        source.setSchema("howuliking");
        jdbc = JdbcClient.create(source);
        transactions = new TransactionTemplate(new DataSourceTransactionManager(source));
    }

    static UUID register(UUID user) {
        return jdbc.sql("insert into push_devices(id, user_id, token) values(gen_random_uuid(), :user, gen_random_uuid()::text) returning id")
                .param("user", user).query(UUID.class).single();
    }

    static UUID queueRequest(int deviceCount) {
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
