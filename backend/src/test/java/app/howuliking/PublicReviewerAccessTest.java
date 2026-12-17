package app.howuliking;

import java.util.Set;
import java.util.UUID;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.annotation.DirtiesContext;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.context.WebApplicationContext;

import static org.assertj.core.api.Assertions.assertThatIllegalArgumentException;
import static org.springframework.security.test.web.servlet.setup.SecurityMockMvcConfigurers.springSecurity;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@Import(PostgresTestConfiguration.class)
@DirtiesContext(classMode = DirtiesContext.ClassMode.AFTER_CLASS)
@SpringBootTest(properties = {
        "RATING_PUBLIC_ADMISSION=true", "rating.moderation.async=true", "rating.repeated-reports-only=false", "rating.moderation.single-owner=false",
        "rating.moderation.web.enabled=true", "rating.moderation.web.audience=review-fixture",
        "rating.moderator-ids=11111111-1111-1111-1111-111111111111,22222222-2222-2222-2222-222222222222",
        "rating.moderation.web.reviewers=one@example.test=11111111-1111-1111-1111-111111111111,"
                + "two@example.test=22222222-2222-2222-2222-222222222222", "logging.file.name="
})
@ActiveProfiles("local")
class PublicReviewerAccessTest extends AccessTokenFixture {
    static final UUID FIRST = UUID.fromString("11111111-1111-1111-1111-111111111111");
    static final UUID SECOND = UUID.fromString("22222222-2222-2222-2222-222222222222");
    @Autowired WebApplicationContext context;
    @Autowired JdbcClient jdbc;
    MockMvc http;

    @BeforeEach
    void prepare() {
        http = MockMvcBuilders.webAppContextSetup(context).apply(springSecurity()).build();
        jdbc.sql("truncate accounts cascade").update();
        for (var id : Set.of(FIRST, SECOND)) {
            jdbc.sql("insert into accounts(id,auth_subject) values (:id,cast(:id as text))").param("id", id).update();
        }
    }

    @Test
    void onlySignedMappedActiveReviewersCanUseBothDesksAndTheirApis() throws Exception {
        var appSession = org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors
                .jwt().jwt(jwt -> jwt.subject(FIRST.toString()).claim("aal", "aal2"));
        http.perform(get("/v1/moderation/reports/page").with(appSession)).andExpect(status().isForbidden());
        var first = access("ONE@example.test", "review-fixture");
        var second = access("two@example.test", "review-fixture");
        for (String path : new String[]{"/moderation-console", "/moderation-console/gdpr", "/v1/moderation/reports/page",
                "/v1/moderation/appeals", "/v1/moderation/data-exports"}) {
            http.perform(get(path).header("Authorization", "Bearer invalid").header("Cf-Access-Authenticated-User-Email",
                    "one@example.test")).andExpect(status().isUnauthorized());
            http.perform(get(path).with(access("one@example.test", "wrong"))).andExpect(status().isUnauthorized());
            http.perform(get(path).with(access("other@example.test", "review-fixture"))).andExpect(status().isUnauthorized());
            http.perform(get(path).with(first)).andExpect(status().isOk());
        }
        jdbc.sql("update accounts set suspended_at=now() where id=:id").param("id", FIRST).update();
        for (String path : new String[]{"/moderation-console/gdpr", "/v1/moderation/appeals", "/v1/moderation/data-exports"}) {
            http.perform(get(path).with(first)).andExpect(status().isForbidden());
            http.perform(get(path).with(second)).andExpect(status().isOk());
        }
        jdbc.sql("update accounts set deleted_at=now() where id=:id").param("id", SECOND).update();
        http.perform(get("/moderation-console/csrf").with(second)).andExpect(status().isForbidden());
        http.perform(get("/v1/moderation/reports/page").with(second)).andExpect(status().isForbidden());
        http.perform(get("/v1/me").with(second)).andExpect(status().isUnauthorized());
        http.perform(get("/privacy")).andExpect(status().isOk());
    }

    @Test
    void decisionNeedsCsrfAndRecordsTheActualReviewer() throws Exception {
        UUID id = jdbc.sql("""
                insert into moderation_reviews(owner_id,surface,target_id,revision,rule_revision,state,reason,decided_at,
                    appealed_at,appeal_until,explanation)
                values(:author,'ROUND',gen_random_uuid(),1,0,'REMOVED','Fixture',now(),now(),now()+interval '90 days',
                    'Check again') returning id
                """).param("author", FIRST).query(UUID.class).single();
        String path = "/v1/moderation/appeals/" + id;
        var reviewer = access("two@example.test", "review-fixture");
        var token = http.perform(get("/moderation-console/csrf").with(reviewer)).andExpect(status().isNoContent())
                .andReturn().getResponse();
        http.perform(get(path).with(reviewer)).andExpect(status().isOk());
        String body = "{\"outcome\":\"OVERTURNED\",\"reason\":\"Permitted wording\"}";
        http.perform(post(path).with(reviewer).contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isForbidden());
        http.perform(post(path).with(reviewer).cookie(token.getCookie("__Host-moderation-csrf"))
                        .header("X-XSRF-TOKEN", token.getHeader("X-XSRF-TOKEN"))
                        .contentType(MediaType.APPLICATION_JSON).content(body)).andExpect(status().isNoContent());
        org.assertj.core.api.Assertions.assertThat(jdbc.sql("select reviewer_id from moderation_appeal_access where review_id=:id")
                .param("id", id).query(UUID.class).list()).containsOnly(SECOND);
    }

    @Test
    void ambiguousOrUnlistedMappingsFailClosed() {
        for (String input : new String[]{"", "one@example.test=" + UUID.randomUUID(),
                "one@example.test=" + FIRST + ",ONE@example.test=" + SECOND,
                "one@example.test=" + FIRST + ",two@example.test=" + FIRST}) {
            assertThatIllegalArgumentException().isThrownBy(() -> ModerationWebAccess.reviewers(input, Set.of(FIRST, SECOND)));
        }
    }
}
