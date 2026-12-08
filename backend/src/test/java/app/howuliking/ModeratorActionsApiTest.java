package app.howuliking;

import java.util.Map;
import java.util.UUID;

import org.junit.jupiter.api.Test;
import org.springframework.test.web.servlet.MvcResult;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

class ModeratorActionsApiTest extends ActivityApiFixture {
    @Test
    void moderatorCanContinueAfterOneHundredReportsWithTheSameTimestamp() throws Exception {
        profile(MODERATOR, "queue_reviewer");
        jdbc.sql("""
                insert into reports (reporter_id,target_type,target_id,reason)
                select :reporter,'ROUND',gen_random_uuid(),'Fixture' from generate_series(1,101)
                """).param("reporter", MODERATOR).update();
        http.perform(get("/v1/moderation/reports/page").with(as(MODERATOR))).andExpect(status().isForbidden());
        var first = http.perform(get("/v1/moderation/reports/page").with(moderator())).andExpect(status().isOk())
                .andExpect(jsonPath("$.items.length()").value(100)).andReturn();
        var page = json.readTree(first.getResponse().getContentAsString());
        var second = http.perform(get("/v1/moderation/reports/page").with(moderator())
                .param("cursor",page.get("nextCursor").asString())).andExpect(status().isOk())
                .andExpect(jsonPath("$.items.length()").value(1)).andReturn();
        assertThat(page.at("/items/99/id").asString()).isLessThan(
                json.readTree(second.getResponse().getContentAsString()).at("/items/0/id").asString());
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

        performJson(post("/v1/reports").with(as(reporter)), Map.of("targetType", "ROUND", "targetId", round,
                        "reason", "synthetic local report"))
                .andExpect(status().isNoContent());

        http.perform(get("/v1/moderation/reports").with(as(MODERATOR)))
                .andExpect(status().isForbidden()).andExpect(jsonPath("$.code").value("MODERATOR_REQUIRED"));
        MvcResult queue = http.perform(get("/v1/moderation/reports").with(moderator()))
                .andExpect(status().isOk()).andExpect(jsonPath("$[0].targetType").value("ROUND")).andReturn();
        UUID report = UUID.fromString(json.readTree(queue.getResponse().getContentAsString()).get(0).get("id").asText());

        http.perform(get("/v1/moderation/reports/{id}/review", report).with(as(MODERATOR)))
                .andExpect(status().isForbidden());
        http.perform(get("/v1/moderation/reports/{id}/review", report).with(as(reporter)))
                .andExpect(status().isForbidden());
        http.perform(get("/v1/moderation/reports/{id}/review", round).with(moderator()))
                .andExpect(status().isNotFound());
        http.perform(get("/v1/moderation/reports/{id}/review", report).with(moderator()))
                .andExpect(status().isOk()).andExpect(jsonPath("$.available").value(true))
                .andExpect(jsonPath("$.title").isString()).andExpect(jsonPath("$.questions").isArray())
                .andExpect(jsonPath("$.source").value("REPORT"))
                .andExpect(jsonPath("$.recipientCount").value(1))
                .andExpect(jsonPath("$.evidence").doesNotExist())
                .andExpect(jsonPath("$.reporterId").doesNotExist());
        http.perform(get("/v1/moderation/reports/{id}/photo", report).with(as(reporter)))
                .andExpect(status().isForbidden());
        assertThat(jdbc.sql("select count(*) from report_review_access where report_id=:id and moderator_id=:operator")
                .param("id", report).param("operator", MODERATOR).query(Integer.class).single()).isEqualTo(1);

        performJson(patch("/v1/moderation/reports/{id}", report).with(moderator())
                , "{\"action\":\"REMOVE\"}")
                .andExpect(status().isNoContent());

        http.perform(get("/v1/moderation/reports/{id}/review", report).with(moderator()))
                .andExpect(status().isNotFound());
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

        http.perform(get("/v1/public/templates/{shareId}", share).with(as(reporter))).andExpect(status().isOk());
        reportAndRemove(reporter, "TEMPLATE", share);
        http.perform(get("/v1/public/templates/{shareId}", share).with(as(reporter))).andExpect(status().isNotFound());
        http.perform(get("/t/{shareId}", share)).andExpect(status().isOk());

        reportAndRemove(reporter, "ACCOUNT", owner.toString());
        http.perform(get("/v1/me").with(as(owner))).andExpect(status().isForbidden());
        http.perform(get("/v1/rounds/{id}", round).with(as(reporter))).andExpect(status().isNotFound());
    }

    @Test
    void suspendingAPublicTemplateOwnerDisablesAllReadsAndCopies() throws Exception {
        UUID owner = profile(UUID.randomUUID(), "template_host");
        UUID reader = profile(UUID.randomUUID(), "template_reader");
        profile(MODERATOR, "moderation_reviewer");
        var created = performJson(post("/v1/templates").with(as(owner)), """
                    {"name":"Local shared template","questions":["First question"]}
                    """).andExpect(status().isOk()).andReturn();
        String template = json.readTree(created.getResponse().getContentAsString()).get("id").asString();
        var published = http.perform(post("/v1/templates/{id}/publish", template).with(as(owner)))
                .andExpect(status().isOk()).andReturn();
        String share = json.readTree(published.getResponse().getContentAsString()).get("shareId").asString();
        http.perform(get("/v1/templates/{id}", template).with(as(reader))).andExpect(status().isNotFound());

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
        http.perform(get("/t/{share}", share)).andExpect(status().isOk());
        http.perform(get("/v1/public/templates/{share}", share).with(as(reader))).andExpect(status().isNotFound());
        http.perform(get("/v1/templates/{id}", template).with(as(reader))).andExpect(status().isNotFound());
        http.perform(post("/v1/public/templates/{share}/copy", share).with(as(reader))).andExpect(status().isNotFound());
    }
}
