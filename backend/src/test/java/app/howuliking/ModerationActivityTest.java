package app.howuliking;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;
import static org.springframework.security.test.web.servlet.setup.SecurityMockMvcConfigurers.springSecurity;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.time.Instant;
import java.util.Map;
import java.util.UUID;

import app.howuliking.activity.ActivityWriter;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.request.RequestPostProcessor;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.context.WebApplicationContext;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.postgresql.PostgreSQLContainer;
import tools.jackson.databind.ObjectMapper;

@SpringBootTest(properties = {
        "rating.ios-app-id=TEST123456.com.howuliking.app.local",
        "rating.moderator-ids=11111111-1111-1111-1111-111111111111",
        "logging.file.name="
})
@ActiveProfiles("local")
@Testcontainers
class ModerationActivityTest {
    private static final UUID MODERATOR = UUID.fromString("11111111-1111-1111-1111-111111111111");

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

    @Autowired WebApplicationContext context;
    @Autowired JdbcClient jdbc;
    @Autowired ObjectMapper json;
    @Autowired ActivityWriter activity;

    private MockMvc http;

    @BeforeEach
    void setUp() {
        jdbc.sql("truncate table accounts cascade").update();
        http = MockMvcBuilders.webAppContextSetup(context).apply(springSecurity()).build();
    }

    @Test
    void onlyAnAllowlistedMfaOperatorCanProcessVerifiedDeletion() throws Exception {
        UUID owner = profile(UUID.randomUUID(), "verified_deletion");
        profile(MODERATOR, "moderation_reviewer");

        http.perform(delete("/v1/moderation/accounts/{id}", owner).with(as(owner)))
                .andExpect(status().isForbidden());
        http.perform(delete("/v1/moderation/accounts/{id}", owner).with(as(MODERATOR)))
                .andExpect(status().isForbidden());
        http.perform(delete("/v1/moderation/accounts/{id}", owner).with(moderator()))
                .andExpect(status().isNoContent());
        http.perform(delete("/v1/moderation/accounts/{id}", owner).with(moderator()))
                .andExpect(status().isNoContent());
        http.perform(get("/v1/me").with(as(owner))).andExpect(status().isForbidden());
        assertThat(jdbc.sql("select requested_by from account_deletions where account_id = :id")
                .param("id", owner).query(UUID.class).single()).isEqualTo(MODERATOR);
    }

    @Test
    void moderatorReportRemovalRequiresMfaAndUnpublishesRound() throws Exception {
        UUID owner = profile(UUID.randomUUID(), "moderation_owner");
        UUID reporter = profile(UUID.randomUUID(), "moderation_reporter");
        profile(MODERATOR, "moderation_reviewer");
        UUID round = round(owner, reporter);

        http.perform(post("/v1/reports").with(as(reporter)).contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(Map.of("targetType", "ROUND", "targetId", round,
                        "reason", "synthetic local report"))))
                .andExpect(status().isNoContent());

        http.perform(get("/v1/moderation/reports").with(as(MODERATOR)))
                .andExpect(status().isForbidden()).andExpect(jsonPath("$.code").value("MODERATOR_REQUIRED"));
        MvcResult queue = http.perform(get("/v1/moderation/reports").with(moderator()))
                .andExpect(status().isOk()).andExpect(jsonPath("$[0].targetType").value("ROUND")).andReturn();
        UUID report = UUID.fromString(json.readTree(queue.getResponse().getContentAsString()).get(0).get("id").asText());

        http.perform(patch("/v1/moderation/reports/{id}", report).with(moderator())
                .contentType(MediaType.APPLICATION_JSON).content("{\"action\":\"REMOVE\"}"))
                .andExpect(status().isNoContent());

        assertThat(jdbc.sql("select status from rounds where id = :id").param("id", round)
                .query(String.class).single()).isEqualTo("DELETED");
        assertThat(jdbc.sql("select action from reports where id = :id").param("id", report)
                .query(String.class).single()).isEqualTo("REMOVE");
        http.perform(get("/v1/rounds/{id}", round).with(as(reporter))).andExpect(status().isNotFound());
    }

    @Test
    void moderatorRemovalUnpublishesTemplatesAndSuspendsAccounts() throws Exception {
        UUID owner = profile(UUID.randomUUID(), "reported_owner");
        UUID reporter = profile(UUID.randomUUID(), "reporting_account");
        profile(MODERATOR, "moderation_reviewer");
        UUID round = round(owner, reporter);
        UUID template = UUID.randomUUID();
        String share = UUID.randomUUID().toString();
        jdbc.sql("""
                insert into templates(id, owner_id, name, visibility, public_token)
                values (:id, :owner, 'Local public template', 'PUBLIC', :share)
                """).param("id", template).param("owner", owner).param("share", share).update();

        http.perform(get("/v1/public/templates/{shareId}", share)).andExpect(status().isOk());
        reportAndRemove(reporter, "TEMPLATE", share);
        http.perform(get("/v1/public/templates/{shareId}", share)).andExpect(status().isNotFound());
        http.perform(get("/t/{shareId}", share)).andExpect(status().isNotFound());

        reportAndRemove(reporter, "ACCOUNT", owner.toString());
        http.perform(get("/v1/me").with(as(owner))).andExpect(status().isForbidden());
        http.perform(get("/v1/rounds/{id}", round).with(as(reporter))).andExpect(status().isNotFound());
    }

    @Test
    void suspendingAPublicTemplateOwnerDisablesAllReadsAndCopies() throws Exception {
        UUID owner = profile(UUID.randomUUID(), "template_host");
        UUID reader = profile(UUID.randomUUID(), "template_reader");
        profile(MODERATOR, "moderation_reviewer");
        var created = http.perform(post("/v1/templates").with(as(owner)).contentType(MediaType.APPLICATION_JSON)
                .content("""
                    {"name":"Local shared template","questions":["First question"]}
                    """)).andExpect(status().isOk()).andReturn();
        String template = json.readTree(created.getResponse().getContentAsString()).get("id").asString();
        var published = http.perform(post("/v1/templates/{id}/publish", template).with(as(owner)))
                .andExpect(status().isOk()).andReturn();
        String share = json.readTree(published.getResponse().getContentAsString()).get("shareId").asString();
        http.perform(get("/v1/templates/{id}", template).with(as(reader))).andExpect(status().isOk());

        reportAndRemove(reader, "ACCOUNT", owner.toString());
        assertTemplateUnavailable(reader, template, share);

        // Visibility alone must never authorize a read of a suspended owner's template.
        jdbc.sql("update templates set visibility='PUBLIC' where id=:id")
                .param("id", UUID.fromString(template)).update();
        assertTemplateUnavailable(reader, template, share);
        assertThat(jdbc.sql("select count(*) from templates where owner_id=:reader").param("reader", reader)
                .query(Long.class).single()).isZero();
    }

    private void assertTemplateUnavailable(UUID reader, String template, String share) throws Exception {
        http.perform(get("/t/{share}", share)).andExpect(status().isNotFound());
        http.perform(get("/v1/public/templates/{share}", share)).andExpect(status().isNotFound());
        http.perform(get("/v1/templates/{id}", template).with(as(reader))).andExpect(status().isNotFound());
        http.perform(post("/v1/public/templates/{share}/copy", share).with(as(reader))).andExpect(status().isNotFound());
    }

    @Test
    void activityDisappearsAfterEitherAccountBlocksTheOther() throws Exception {
        UUID owner = profile(UUID.randomUUID(), "activity_owner");
        UUID recipient = profile(UUID.randomUUID(), "activity_recipient");
        UUID round = round(owner, recipient);
        activity.add(recipient, "ROUND_INVITE", round, false);

        http.perform(get("/v1/activity").with(as(recipient))).andExpect(status().isOk())
                .andExpect(jsonPath("$[0].entityId").value(round.toString()));
        http.perform(put("/v1/blocks/{id}", owner).with(as(recipient))).andExpect(status().isNoContent());
        http.perform(get("/v1/activity").with(as(recipient))).andExpect(status().isOk())
                .andExpect(jsonPath("$[?(@.entityId == '" + round + "')]").isEmpty());

        http.perform(delete("/v1/blocks/{id}", owner).with(as(recipient))).andExpect(status().isNoContent());
        activity.add(recipient, "ROUND_INVITE", round, false);
        http.perform(put("/v1/blocks/{id}", recipient).with(as(owner))).andExpect(status().isNoContent());
        http.perform(get("/v1/activity").with(as(recipient))).andExpect(status().isOk())
                .andExpect(jsonPath("$[?(@.entityId == '" + round + "')]").isEmpty());
    }

    private void reportAndRemove(UUID reporter, String type, String target) throws Exception {
        http.perform(post("/v1/reports").with(as(reporter)).contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(Map.of("targetType", type, "targetId", target,
                        "reason", "synthetic local report")))).andExpect(status().isNoContent());
        var queue = http.perform(get("/v1/moderation/reports").with(moderator()))
                .andExpect(status().isOk()).andExpect(jsonPath("$[0].targetType").value(type)).andReturn();
        String report = json.readTree(queue.getResponse().getContentAsString()).get(0).get("id").asText();
        http.perform(patch("/v1/moderation/reports/{id}", report).with(moderator())
                .contentType(MediaType.APPLICATION_JSON).content("{\"action\":\"REMOVE\"}"))
                .andExpect(status().isNoContent());
    }

    private UUID profile(UUID id, String username) throws Exception {
        http.perform(put("/v1/me/terms").with(as(id)).contentType(MediaType.APPLICATION_JSON)
                .content("""
                    {"version":1}
                    """)).andExpect(status().isNoContent());
        http.perform(patch("/v1/me").with(as(id)).contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(Map.of("displayName", username, "username", username))))
                .andExpect(status().isOk());
        return id;
    }

    private UUID round(UUID owner, UUID recipient) {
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

    private static RequestPostProcessor as(UUID id) {
        return jwt().jwt(token -> token.subject(id.toString()).claim("sid", id.toString()).claim("email", id + "@example.test"));
    }

    private static RequestPostProcessor moderator() {
        return jwt().jwt(token -> token.subject(MODERATOR.toString()).claim("sid", MODERATOR.toString()).claim("aal", "aal2")
                .claim("email", MODERATOR + "@example.test").claim("iat", Instant.now()));
    }
}
