package app.howuliking.people;

import app.howuliking.BetaTestImages;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.util.UUID;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;

import app.howuliking.ApiFailure;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.annotation.DirtiesContext;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.transaction.support.TransactionTemplate;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.postgresql.PostgreSQLContainer;

// Close the scheduled workers and connection pool before the class-scoped database stops.
@Testcontainers
@DirtiesContext(classMode = DirtiesContext.ClassMode.AFTER_CLASS)
@SpringBootTest(properties = {
        "rating.public-url=http://localhost:8080",
        "logging.file.name="
})
@ActiveProfiles("local")
class RelationshipConcurrencyTest {
    @Container
    static final PostgreSQLContainer postgres = BetaTestImages.postgres();

    @DynamicPropertySource
    static void connect(DynamicPropertyRegistry properties) {
        properties.add("spring.datasource.url", postgres::getJdbcUrl);
        properties.add("spring.datasource.username", postgres::getUsername);
        properties.add("spring.datasource.password", postgres::getPassword);
        properties.add("spring.flyway.url", postgres::getJdbcUrl);
        properties.add("spring.flyway.user", postgres::getUsername);
        properties.add("spring.flyway.password", postgres::getPassword);
    }

    @Autowired PeopleService people;
    @Autowired JdbcClient jdbc;
    @Autowired TransactionTemplate transactions;

    @Test
    void crossedFriendRequestsBecomeOneAcceptedRelationship() throws Exception {
        UUID first = account("crossed-first");
        UUID second = account("crossed-second");
        var start = new CountDownLatch(1);

        try (var executor = Executors.newVirtualThreadPerTaskExecutor()) {
            Future<FriendRequestView> left = executor.submit(() -> {
                start.await(10, TimeUnit.SECONDS);
                return people.request(first, second);
            });
            Future<FriendRequestView> right = executor.submit(() -> {
                start.await(10, TimeUnit.SECONDS);
                return people.request(second, first);
            });
            start.countDown();
            left.get(10, TimeUnit.SECONDS);
            right.get(10, TimeUnit.SECONDS);
        }

        assertThat(jdbc.sql("select count(*) from friend_requests where status='PENDING' and ((sender_id=:a and recipient_id=:b) or (sender_id=:b and recipient_id=:a))")
                .param("a", first).param("b", second).query(Long.class).single()).isZero();
        assertThat(jdbc.sql("select count(*) from friendships where (user_id=:a and friend_id=:b) or (user_id=:b and friend_id=:a)")
                .param("a", first).param("b", second).query(Long.class).single()).isEqualTo(2L);
    }

    @Test
    void concurrentLinkAcceptsConsumeTheLinkOnce() throws Exception {
        UUID creator = account("link-creator");
        UUID first = account("link-first");
        UUID second = account("link-second");
        FriendLinkView link = people.createFriendLink(creator, "http://localhost:8080");
        var start = new CountDownLatch(1);

        try (var executor = Executors.newVirtualThreadPerTaskExecutor()) {
            Future<FriendLinkInfo> left = executor.submit(() -> {
                start.await(10, TimeUnit.SECONDS);
                return people.acceptFriendLink(first, link.token());
            });
            Future<FriendLinkInfo> right = executor.submit(() -> {
                start.await(10, TimeUnit.SECONDS);
                return people.acceptFriendLink(second, link.token());
            });
            start.countDown();
            int successes = 0;
            for (Future<FriendLinkInfo> result : List.of(left, right)) {
                try {
                    result.get(10, TimeUnit.SECONDS);
                    successes++;
                } catch (ExecutionException failure) {
                    assertThat(failure.getCause()).isInstanceOf(ApiFailure.class);
                    assertThat(((ApiFailure) failure.getCause()).code()).isEqualTo("LINK_UNAVAILABLE");
                }
            }
            assertThat(successes).isEqualTo(1);
        }

        assertThat(jdbc.sql("select count(*) from friendships where user_id=:creator")
                .param("creator", creator).query(Long.class).single()).isEqualTo(1L);
    }

    @Test
    void friendRequestWaitsForConcurrentAccountDeletion() throws Exception {
        UUID sender = account("request-sender");
        UUID recipient = account("request-recipient");
        var tombstoneWritten = new CountDownLatch(1);
        var commitDeletion = new CountDownLatch(1);

        try (var executor = Executors.newVirtualThreadPerTaskExecutor()) {
            var deletion = executor.submit(() -> transactions.executeWithoutResult(status -> {
                jdbc.sql("update accounts set deleted_at = now() where id = :recipient")
                        .param("recipient", recipient).update();
                tombstoneWritten.countDown();
                try {
                    assertThat(commitDeletion.await(10, TimeUnit.SECONDS)).isTrue();
                } catch (InterruptedException interrupted) {
                    Thread.currentThread().interrupt();
                    throw new AssertionError(interrupted);
                }
            }));
            assertThat(tombstoneWritten.await(5, TimeUnit.SECONDS)).isTrue();
            var request = executor.submit(() -> people.request(sender, recipient));
            try {
                long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(5);
                boolean waiting = false;
                while (!waiting && System.nanoTime() < deadline) {
                    waiting = jdbc.sql("""
                            select exists (select 1 from pg_stat_activity
                                where wait_event_type = 'Lock' and query like '%order by id for share%')
                            """).query(Boolean.class).single();
                    if (!waiting) Thread.sleep(25);
                }
                assertThat(waiting).isTrue();
            } finally {
                commitDeletion.countDown();
            }
            deletion.get(5, TimeUnit.SECONDS);
            assertThatThrownBy(() -> request.get(5, TimeUnit.SECONDS))
                    .hasCauseInstanceOf(ApiFailure.class)
                    .hasRootCauseMessage("This person is unavailable.");
        }
    }

    @Test
    void groupsIncludeEmptyRowsAndKeepMembershipOrder() {
        UUID owner = account("group-owner");
        UUID first = account("group-first");
        UUID second = account("group-second");
        jdbc.sql("insert into friendships(user_id, friend_id) values (:owner, :first), (:first, :owner), (:owner, :second), (:second, :owner)")
                .param("owner", owner).param("first", first).param("second", second).update();

        people.createGroup(owner, new GroupRequest("Ordered", java.util.List.of(second, first)), null);
        people.createGroup(owner, new GroupRequest("Empty", java.util.List.of()), null);

        assertThat(people.groups(owner))
                .extracting(GroupView::name, GroupView::memberIds)
                .containsExactly(
                        org.assertj.core.groups.Tuple.tuple("Empty", java.util.List.of()),
                        org.assertj.core.groups.Tuple.tuple("Ordered", java.util.List.of(second, first)));
    }

    private UUID account(String username) {
        UUID id = UUID.randomUUID();
        jdbc.sql("insert into accounts(id, auth_subject, username, display_name) values (:id, :subject, :username, :name)")
                .param("id", id).param("subject", id.toString()).param("username", id.toString().substring(0, 8))
                .param("name", username).update();
        return id;
    }
}
