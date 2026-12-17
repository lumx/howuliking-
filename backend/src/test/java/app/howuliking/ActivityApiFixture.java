package app.howuliking;

import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import app.howuliking.activity.ActivityWriter;
import app.howuliking.rounds.RoundSummaries;
import org.junit.jupiter.api.BeforeEach;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.scheduling.TaskScheduler;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.request.RequestPostProcessor;
import org.springframework.transaction.PlatformTransactionManager;
import org.testcontainers.postgresql.PostgreSQLContainer;

import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@Import(PostgresTestConfiguration.class)
@SpringBootTest(properties = {
        "rating.ios-app-id=TEST123456.com.howuliking.app.local",
        "rating.moderator-ids=11111111-1111-1111-1111-111111111111",
        "rating.push-enabled=true",
        "rating.round-summary-poll-ms=3600000",
        "rating.product-analytics.enabled=true",
        "logging.file.name="
})
@ActiveProfiles("local")
abstract class ActivityApiFixture extends ApiMvcFixture {
    static final UUID MODERATOR = UUID.fromString("11111111-1111-1111-1111-111111111111");

    @Autowired PostgreSQLContainer postgres;
    @Autowired ActivityWriter activity;
    @Autowired PlatformTransactionManager transactions;
    @Autowired RoundSummaries roundSummaries;
    @Autowired AccountErasureJobs erasures;

    @MockitoBean TaskScheduler scheduler;

    @BeforeEach
    void setUp() {
        jdbc.sql("truncate table accounts cascade").update();
        configureHttp();
    }

    void reportAndRemove(UUID reporter, String type, String target) throws Exception {
        performJson(post("/v1/reports").with(as(reporter)), Map.of("targetType", type, "targetId", target,
                        "reason", "synthetic local report")).andExpect(status().isNoContent());
        var queue = http.perform(get("/v1/moderation/reports/page").with(moderator()))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items[0].targetType").value(type)).andReturn();
        String report = json.readTree(queue.getResponse().getContentAsString()).get("items").get(0).get("id").asText();
        http.perform(patch("/v1/moderation/reports/{id}", report).with(moderator())
                .contentType(MediaType.APPLICATION_JSON).content("{\"action\":\"REMOVE\"}"))
                .andExpect(status().isNoContent());
    }

    void submitVoteFromInvite(UUID voter, UUID round, UUID revision, UUID dispatch) throws Exception {
        UUID question = jdbc.sql("select id from round_questions where round_id=:round").param("round",round).query(UUID.class).single();
        var ballot = Map.of("scores",java.util.List.of(Map.of("questionId",question,"score",2)),
                "notificationAttribution",Map.of("dispatchId",dispatch,"revision",revision));
        performJson(put("/v1/rounds/{id}/ballot",round).with(as(voter)), ballot).andExpect(status().isOk());
    }

    UUID profile(UUID id, String username) throws Exception {
        return createProfile(id, username, as(id));
    }

    UUID round(UUID owner, UUID recipient) {
        UUID round = UUID.randomUUID();
        UUID question = UUID.randomUUID();
        jdbc.sql("insert into rounds(id, owner_id, title, status, closes_at) values (:id, :owner, 'Local report round', 'OPEN', now() + interval '1 day')")
                .param("id", round).param("owner", owner).update();
        jdbc.sql("insert into round_questions(id, round_id, position, prompt) values (:id, :round, 0, 'Question')")
                .param("id", question).param("round", round).update();
        jdbc.sql("insert into round_recipients(round_id, user_id) values (:round, :recipient)")
                .param("round", round).param("recipient", recipient).update();
        return round;
    }

    static RequestPostProcessor as(UUID id) {
        return jwt().jwt(token -> token.subject(id.toString()).claim("sid", id.toString()).claim("session_end", Instant.now().plusSeconds(3600).toString())
                .claim("email", id + "@example.test"));
    }

    static RequestPostProcessor moderator() {
        return jwt().jwt(token -> token.subject(MODERATOR.toString()).claim("sid", MODERATOR.toString()).claim("aal", "aal2")
                .claim("email", MODERATOR + "@example.test").claim("iat", Instant.now()));
    }
}
