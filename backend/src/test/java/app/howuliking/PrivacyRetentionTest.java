package app.howuliking;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.OffsetDateTime;
import java.util.UUID;

import app.howuliking.people.PeopleService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.postgresql.PostgreSQLContainer;

@SpringBootTest(properties = {
        "rating.ios-app-id=TEST123456.com.howuliking.app.local",
        "logging.file.name="
})
@ActiveProfiles("local")
@Testcontainers
class PrivacyRetentionTest {
    @Container
    static final PostgreSQLContainer postgres = new PostgreSQLContainer("postgres:17-alpine");

    @DynamicPropertySource
    static void connect(DynamicPropertyRegistry properties) {
        properties.add("spring.datasource.url", postgres::getJdbcUrl);
        properties.add("spring.datasource.username", postgres::getUsername);
        properties.add("spring.datasource.password", postgres::getPassword);
        properties.add("spring.flyway.url", postgres::getJdbcUrl);
        properties.add("spring.flyway.user", postgres::getUsername);
        properties.add("spring.flyway.password", postgres::getPassword);
    }

    @Autowired JdbcClient jdbc;
    @Autowired PeopleService people;
    @Autowired ModerationController moderation;

    @BeforeEach
    void clean() {
        jdbc.sql("truncate table accounts cascade").update();
    }

    @Test
    void blockingErasesPairBallotsAndRefreshesOpenAndClosedRounds() {
        UUID host = account("privacyhost");
        UUID guest = account("privacyguest");
        UUID openRound = round(host, guest, "OPEN");
        UUID closedRound = round(guest, host, "CLOSED");

        people.block(host, guest);

        assertThat(jdbc.sql("select count(*) from ballots where round_id in (:open, :closed)")
                .param("open", openRound).param("closed", closedRound).query(Long.class).single()).isZero();
        assertThat(jdbc.sql("select count(*) from ballot_scores").query(Long.class).single()).isZero();
        assertThat(jdbc.sql("select count(*) from round_recipients where status = 'BLOCKED'")
                .query(Long.class).single()).isEqualTo(2L);
        assertThat(summary(openRound, "voted_count")).isZero();
        assertThat(summary(openRound, "score_count")).isZero();
        assertThat(summary(closedRound, "voted_count")).isZero();
        assertThat(summary(closedRound, "score_count")).isZero();

        people.unblock(host, guest);
        assertThat(jdbc.sql("select count(*) from ballots").query(Long.class).single()).isZero();
        assertThat(jdbc.sql("select count(*) from round_recipients where status = 'BLOCKED'")
                .query(Long.class).single()).isEqualTo(2L);
    }

    @Test
    void purgeExpiredReportsUsesSubmissionDateForOpenAndResolvedRecords() {
        OffsetDateTime now = OffsetDateTime.now();
        UUID oldResolved = report(now.minusDays(91), now.minusDays(1), "REMOVE");
        UUID recentResolved = report(now.minusDays(30), now.minusDays(20), "DISMISS");
        UUID oldUnresolved = report(now.minusDays(91), null, null);
        UUID recentUnresolved = report(now.minusDays(10), null, null);

        moderation.purgeExpiredReports();

        assertThat(reportExists(oldResolved)).isFalse();
        assertThat(reportExists(recentResolved)).isTrue();
        assertThat(reportExists(oldUnresolved)).isFalse();
        assertThat(reportExists(recentUnresolved)).isTrue();
    }

    private UUID account(String username) {
        UUID id = UUID.randomUUID();
        jdbc.sql("insert into accounts(id, auth_subject, username) values (:id, :subject, :username)")
                .param("id", id).param("subject", "privacy-" + id).param("username", username).update();
        return id;
    }

    private UUID round(UUID owner, UUID recipient, String status) {
        UUID round = UUID.randomUUID();
        UUID question = UUID.randomUUID();
        UUID ballot = UUID.randomUUID();
        jdbc.sql("""
                insert into rounds(id, owner_id, title, status, closes_at)
                values (:id, :owner, :title, :status, now() + interval '1 day')
                """).param("id", round).param("owner", owner).param("title", "Privacy round " + round)
                .param("status", status).update();
        jdbc.sql("insert into round_questions(id, round_id, position, prompt) values (:id, :round, 0, 'Question')")
                .param("id", question).param("round", round).update();
        jdbc.sql("insert into round_recipients(round_id, user_id) values (:round, :recipient)")
                .param("round", round).param("recipient", recipient).update();
        jdbc.sql("insert into ballots(id, round_id, voter_id) values (:id, :round, :voter)")
                .param("id", ballot).param("round", round).param("voter", recipient).update();
        jdbc.sql("insert into ballot_scores(ballot_id, question_id, score) values (:ballot, :question, 4)")
                .param("ballot", ballot).param("question", question).update();
        jdbc.sql("select 1 from refresh_round_summary(:round)").param("round", round).query(Integer.class).single();
        return round;
    }

    private UUID report(OffsetDateTime createdAt, OffsetDateTime resolvedAt, String action) {
        UUID id = UUID.randomUUID();
        jdbc.sql("""
                insert into reports(id, target_type, target_id, reason, created_at, resolved_at, action)
                values (:id, 'ACCOUNT', :target, 'retention test', :created, :resolved, :action)
                """).param("id", id).param("target", UUID.randomUUID()).param("created", createdAt).param("resolved", resolvedAt)
                .param("action", action).update();
        return id;
    }

    private boolean reportExists(UUID id) {
        return jdbc.sql("select exists (select 1 from reports where id = :id)").param("id", id)
                .query(Boolean.class).single();
    }

    private long summary(UUID round, String column) {
        return jdbc.sql("select " + column + " from round_summaries where round_id = :round")
                .param("round", round).query(Long.class).single();
    }
}
