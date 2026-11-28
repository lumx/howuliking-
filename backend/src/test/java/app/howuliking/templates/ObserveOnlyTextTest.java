package app.howuliking.templates;

import java.time.OffsetDateTime;
import java.util.List;
import java.util.Set;
import java.util.UUID;

import app.howuliking.ApiFailure;
import app.howuliking.BetaTestImages;
import app.howuliking.generated.model.PublishRoundRequest;
import app.howuliking.generated.model.RecipientSelection;
import app.howuliking.rounds.RoundService;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.scheduling.TaskScheduler;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.postgresql.PostgreSQLContainer;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

@Testcontainers
@ActiveProfiles("local")
@SpringBootTest(properties = {"rating.moderation.observe-only=true", "rating.screened-terms=fixture phrase"})
class ObserveOnlyTextTest {
    @Container static final PostgreSQLContainer postgres = BetaTestImages.postgres();
    @Autowired JdbcClient jdbc;
    @Autowired TemplateService templates;
    @Autowired RoundService rounds;
    @MockitoBean TaskScheduler scheduler;

    @DynamicPropertySource
    static void configure(DynamicPropertyRegistry p) {
        p.add("spring.datasource.url", postgres::getJdbcUrl);
        p.add("spring.datasource.username", postgres::getUsername);
        p.add("spring.datasource.password", postgres::getPassword);
        p.add("spring.flyway.url", postgres::getJdbcUrl);
        p.add("spring.flyway.user", postgres::getUsername);
        p.add("spring.flyway.password", postgres::getPassword);
    }

    @Test
    void flaggedRoundPublishesOnceAndStillRequiresAnEligibleAudience() {
        UUID host = account(), guest = account(), asset = UUID.randomUUID();
        jdbc.sql("""
                insert into media_assets(id,owner_id,ready,kind,moderation_result) values (:asset,:host,true,'ROUND',
                    '{"version":1,"mode":"observe","variants":{"main":{"openModerate":{"outcome":"flag"}},"thumbnail":{"sameAs":"main"}}}'::jsonb)
                """)
                .param("asset", asset).param("host", host).update();
        var request = new PublishRoundRequest("FIXTURE–phrase", asset, List.of("Which?"),
                new RecipientSelection(List.of(guest), List.of()));
        String key = UUID.randomUUID().toString();
        assertThatThrownBy(() -> rounds.publish(host, key, request)).isInstanceOf(ApiFailure.class);
        jdbc.sql("insert into friendships(user_id,friend_id) values (:host,:guest)")
                .param("host", host).param("guest", guest).update();
        UUID id = rounds.publish(host, key, request).getId();
        var recorded = jdbc.sql("""
                select text_moderation_at from rounds where id=:id and text_moderation_flagged
                    and text_moderation_result='{"version":1,"provider":"configured_terms","outcome":"flag"}'::jsonb
                """).param("id", id).query(OffsetDateTime.class);
        var first = recorded.single();
        assertThat(rounds.publish(host, key, request).getId()).isEqualTo(id);
        assertThat(recorded.single()).isEqualTo(first);
        UUID queued = rounds.publishQueued(host, UUID.randomUUID().toString(), request, Set.of(guest)).getId();
        assertThat(jdbc.sql("select text_moderation_flagged from rounds where id=:id").param("id", queued)
                .query(Boolean.class).single()).isTrue();
    }

    @Test
    void observesSharedTemplateIncludingRetainedDescriptionAndClearsOnWithdrawal() {
        UUID host = account();
        var draft = templates.create(host, new TemplateRequest("Draft", "Fixture phrase", List.of("First?"),
                null, null, "PRIVATE"), null);
        var active = jdbc.sql("""
                select text_moderation_result->>'outcome' from templates where id=:id and text_moderation_at is not null
                """).param("id", draft.id()).query(String.class);
        assertThat(active.optional()).isEmpty();
        var shared = templates.publish(host, draft.id());
        assertThat(active.single()).isEqualTo("flag");
        var stamp = jdbc.sql("select text_moderation_at from templates where id=:id")
                .param("id", draft.id()).query(OffsetDateTime.class);
        var observed = stamp.single();
        templates.publish(host, draft.id());
        var tagged = templates.update(host, draft.id(), new TemplateRequest("Draft", null, List.of("First?"),
                Set.of("games"), null, null), shared.editRevision());
        assertThat(stamp.single()).isEqualTo(observed);
        var edited = templates.update(host, draft.id(), new TemplateRequest("Edit", null, List.of("Second?"),
                null, null, null), tagged.editRevision());
        assertThat(active.single()).isEqualTo("flag");
        assertThat(stamp.single()).isAfter(observed);
        templates.update(host, draft.id(), new TemplateRequest("Edit", "Permitted", List.of("Second?"),
                null, null, null), edited.editRevision());
        assertThat(active.single()).isEqualTo("allow");
        templates.unpublish(host, draft.id());
        assertThat(active.optional()).isEmpty();
    }

    @Test
    @ExtendWith(OutputCaptureExtension.class)
    void logsOnlyAfterAnObservationCommits(CapturedOutput output) {
        UUID owner = account();
        var invalid = new TemplateRequest("Fixture phrase", null, List.of("First?"), null, null, "LISTED");
        assertThatThrownBy(() -> templates.create(owner, invalid, null)).isInstanceOfSatisfying(ApiFailure.class,
                failure -> assertThat(failure.code()).isEqualTo("DESCRIPTION_REQUIRED"));
        assertThat(output.getAll()).doesNotContain("Moderation observation recorded");
        templates.create(owner, new TemplateRequest("Fixture phrase", null, List.of("First?"), null, null, "LINK"), null);
        assertThat(output.getAll()).contains("Moderation observation recorded");
    }

    private UUID account() {
        UUID id = UUID.randomUUID();
        jdbc.sql("insert into accounts(id,auth_subject,username,display_name) values(:id,:subject,:name,:name)")
                .param("id", id).param("subject", id.toString()).param("name", id.toString().substring(0, 8)).update();
        return id;
    }
}
