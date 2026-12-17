package app.howuliking;

import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.test.context.ActiveProfiles;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@ActiveProfiles({"local", "rewrite"})
class RewriteLifecycleTest extends ActivityApiFixture {
    @Autowired AccountDatabaseErasure database;
    @Autowired PrivacyRequests requests;
    @Autowired DataExportArchive archive;

    @Test
    void exportsPreservePromptOrderAndOnlyTheRequestersInteractions() throws Exception {
        UUID owner = profile(UUID.randomUUID(), "export_author");
        UUID viewer = profile(UUID.randomUUID(), "export_reader");
        UUID template = jdbc.sql("""
                insert into templates(owner_id,name,prompts) values (?,'Fixture',array['Later','Earlier']) returning id
                """).param(owner).query(UUID.class).single();
        jdbc.sql("""
                insert into template_interactions(account_id,template_id,saved,favourite,stars)
                values (?,?,true,false,4),(?,?,false,true,null)
                """).params(viewer,template,owner,template).update();
        var author = archive.snapshot(owner, "author@example.test").sections();
        assertThat(author.get("Your templates")).extracting(row -> row.get("position")).containsExactly(0,1);
        assertThat(author.get("Your templates")).extracting(row -> row.get("prompt")).containsExactly("Later","Earlier");
        var reader = archive.snapshot(viewer, "reader@example.test").sections();
        assertThat(reader.get("Your templates")).isEmpty();
        assertThat(reader.get("Template interactions")).singleElement().satisfies(row -> {
            assertThat(row.get("template_id")).isEqualTo(template);
            assertThat(row.get("saved")).isEqualTo(true);
            assertThat(row.get("favourite")).isEqualTo(false);
            assertThat(row.get("stars")).isEqualTo(4);
        });
    }

    @Test
    void allIssuedLinksSurviveRetriesAndAreRevokedTogether() throws Exception {
        UUID owner = profile(UUID.randomUUID(), "export_owner");
        UUID export = UUID.randomUUID();
        var claim = jdbc.sql("""
                insert into data_exports (id,account_id,state,object_id,expires_at,email_after)
                values (?,?,'READY',gen_random_uuid(),now()+interval '72 hours',now()+interval '2 minutes')
                returning email_after
                """).params(export,owner).query(OffsetDateTime.class).single();
        assertThat(requests.issueDownloadToken(export,claim.minusSeconds(1),"stale")).isZero();
        for (String token : List.of("first","second")) {
            assertThat(requests.issueDownloadToken(export,claim,token)).isOne();
        }
        assertThat(requests.issueDownloadToken(export,claim,"first")).isZero();
        for (String token : List.of("first","second")) {
            assertThat(jdbc.sql("select " + PrivacyRequests.VALID_DOWNLOAD_TOKEN + " from data_exports e where id=:id")
                    .param("id",export).param("tokenHash",PrivacyRequests.tokenHash(token)).query(Boolean.class).single()).isTrue();
        }
        new org.springframework.transaction.support.TransactionTemplate(transactions)
                .executeWithoutResult(tx -> requests.revoke(owner));
        assertThat(requests.issueDownloadToken(export,claim,"late")).isZero();
        assertThat(jdbc.sql("select count(*) from data_export_download_tokens where export_id=?")
                .param(export).query(Integer.class).single()).isZero();
    }

    @Test
    void gateNewRoutesWithPrimarySessionAndAccountChecks() throws Exception {
        UUID viewer = profile(UUID.randomUUID(), "rewrite_viewer");
        String path = "/v2/public/templates/" + UUID.randomUUID() + "/interaction";
        performJson(patch(path), Map.of("saved",true)).andExpect(status().isUnauthorized());
        jdbc.sql("insert into api_session_revocations values(?,?,now()+interval '1 hour')").params(viewer, viewer).update();
        performJson(patch(path).with(as(viewer)), Map.of("saved",true)).andExpect(status().isForbidden());
        jdbc.sql("delete from api_session_revocations where account_id=?").param(viewer).update();
        jdbc.sql("update accounts set suspended_at=now() where id=?").param(viewer).update();
        performJson(patch(path).with(as(viewer)), Map.of("saved",true)).andExpect(status().isForbidden());
    }

    @Test
    void rebindingADeviceRevokesPendingDeliveryAndKeepsActivityPrivate() throws Exception {
        UUID host = profile(UUID.randomUUID(), "device_host");
        UUID previous = profile(UUID.randomUUID(), "device_previous");
        UUID next = profile(UUID.randomUUID(), "device_next");
        UUID device = UUID.randomUUID();
        var registration = Map.of("fcmToken","local-device-fixture");
        performJson(put("/v1/devices/{id}",device).with(as(previous)),registration).andExpect(status().isNoContent());
        UUID invite = round(host,previous);
        activity.add(previous,"ROUND_INVITE",invite);
        assertThat(jdbc.sql("""
                insert into push_deliveries(activity_id,device_id)
                select id,? from activity_items where user_id=? and entity_id=?
                """).params(device,previous,invite).update()).isOne();
        performJson(put("/v1/devices/{id}",device).with(as(next)),registration).andExpect(status().isNoContent());
        assertThat(jdbc.sql("select count(*) from push_deliveries where device_id=?").param(device)
                .query(Integer.class).single()).isZero();
        String feed = "/v1/activity/feed?view=NOTIFICATIONS";
        http.perform(get(feed).with(as(next))).andExpect(status().isOk())
                .andExpect(jsonPath("$.items").isEmpty());
        http.perform(get(feed).with(as(previous))).andExpect(status().isOk())
                .andExpect(jsonPath("$.items[0].entityId").value(invite.toString()));
        http.perform(get("/v1/rounds/{id}",invite).with(as(next))).andExpect(status().isNotFound());
    }

    @Test
    void exactRetriesPushAndErasureWithoutLegacyRelations() throws Exception {
        assertThat(jdbc.sql("select current_schema()").query(String.class).single()).isEqualTo("howuliking_v2");
        UUID host = profile(UUID.randomUUID(), "rewrite_host");
        UUID voter = profile(UUID.randomUUID(), "rewrite_voter");
        UUID round = round(host, voter);
        UUID edition = jdbc.sql("""
                insert into templates(owner_id,name,prompts) values (?,'Fixture',array['Prompt']) returning id
                """).param(host).query(UUID.class).single();
        jdbc.sql("""
                insert into template_interactions(account_id,template_id,saved,favourite,stars) values(?,?,true,true,4)
                """).params(voter,edition).update();
        UUID question = jdbc.sql("select id from round_questions where round_id=?").param(round).query(UUID.class).single();
        UUID key = UUID.randomUUID();
        for (int i=0; i<2; i++) {
            performJson(put("/v1/rounds/{id}/ballot",round).with(as(voter)),
                    Map.of("scores", List.of(Map.of("questionId",question,"score",0)))).andExpect(status().isOk());
            performJson(post("/v1/reports").with(as(voter)).header("Idempotency-Key", key),
                    Map.of("targetType","ACCOUNT","targetId",host,"reason","Fixture")).andExpect(status().isNoContent());
        }
        assertThat(jdbc.sql("select count(*) from reports where reporter_id=?").param(voter).query(Integer.class).single()).isOne();
        assertThat(jdbc.sql("select score from ballot_scores where round_id=?").param(round).query(Integer.class).single()).isZero();
        assertThat(roundSummaries.refreshPending()).isTrue();
        assertThat(jdbc.sql("""
                select count(*) from notification_intents n join activity_items a on a.id=n.activity_id
                where a.user_id=? and a.kind='ALL_VOTES_IN'
                """).param(host).query(Integer.class).single()).isOne();
        http.perform(delete("/v1/me").with(jwt().jwt(token -> token.subject(voter.toString())
                .claim("sid",voter.toString()).claim("email_code_at",List.of(Instant.now().toString())))))
                .andExpect(status().isNoContent());
        UUID claim = UUID.randomUUID();
        jdbc.sql("""
                update account_deletions set database_pending=true,cleanup_claim=?,database_after=now()+interval '1 minute'
                where account_id=?
                """).params(claim,voter).update();
        assertThat(database.erase(voter,claim)).isTrue();
        assertThat(database.erase(voter,claim)).isFalse();
        assertThat(jdbc.sql("select count(*) from template_interactions where account_id=?").param(voter)
                .query(Integer.class).single()).isZero();
        jdbc.sql("select compact_template_stats()").query(Integer.class).single();
        assertThat(jdbc.sql("select rating_count=0 and star_sum=0 and favourite_count=0 from templates where id=?")
                .param(edition).query(Boolean.class).single()).isTrue();
        assertThat(jdbc.sql("select voted_count from round_summaries where round_id=?").param(round)
                .query(Integer.class).single()).isZero();
        http.perform(get("/v1/me").with(as(voter))).andExpect(status().isForbidden());
    }
}
