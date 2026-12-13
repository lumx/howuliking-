package app.howuliking;

import org.springframework.context.annotation.Import;
import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.containsString;
import static org.hamcrest.Matchers.not;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;
import static org.springframework.security.test.web.servlet.setup.SecurityMockMvcConfigurers.springSecurity;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.Date;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.Executors;

import app.howuliking.generated.model.ModerationFlagPage;
import app.howuliking.generated.model.ModerationFlagTargetType;
import app.howuliking.generated.model.ReportReview;
import com.nimbusds.jose.JOSEException;
import com.nimbusds.jose.JWSAlgorithm;
import com.nimbusds.jose.JWSHeader;
import com.nimbusds.jose.crypto.RSASSASigner;
import com.nimbusds.jose.jwk.JWKSet;
import com.nimbusds.jose.jwk.RSAKey;
import com.nimbusds.jose.jwk.gen.RSAKeyGenerator;
import com.nimbusds.jwt.JWTClaimsSet;
import com.nimbusds.jwt.SignedJWT;
import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.annotation.DirtiesContext;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.RequestPostProcessor;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.context.WebApplicationContext;
import tools.jackson.databind.ObjectMapper;

@Import(PostgresTestConfiguration.class)
@DirtiesContext(classMode = DirtiesContext.ClassMode.AFTER_CLASS)
@SpringBootTest(properties = {
        "rating.moderator-ids=11111111-1111-1111-1111-111111111111",
        "rating.moderation.single-owner=true", "rating.repeated-reports-only=true", "logging.file.name=",
        "rating.moderation.web.enabled=true", "rating.moderation.web.audience=moderation-fixture",
        "rating.moderation.web.email=owner@example.test", "rating.moderation.observe-only=true"
})
@ActiveProfiles("local")
class OwnerModerationTest {
    private static final UUID OWNER = UUID.fromString("11111111-1111-1111-1111-111111111111");
    private static final UUID AUTHOR = UUID.randomUUID();
    private static RSAKey accessKey;
    private static HttpServer accessKeys;
    private static String issuer;
    @DynamicPropertySource
    static void connect(DynamicPropertyRegistry properties) throws Exception {
        accessKey = new RSAKeyGenerator(2048).keyID("access-fixture").generate();
        accessKeys = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        accessKeys.createContext("/cdn-cgi/access/certs", exchange -> {
            try (exchange) {
                byte[] keys = new JWKSet(accessKey.toPublicJWK()).toString().getBytes(StandardCharsets.UTF_8);
                exchange.getResponseHeaders().set("Content-Type", "application/json");
                exchange.sendResponseHeaders(200, keys.length);
                exchange.getResponseBody().write(keys);
            }
        });
        accessKeys.start();
        issuer = "http://127.0.0.1:" + accessKeys.getAddress().getPort();
        properties.add("rating.moderation.web.issuer", () -> issuer);
    }

    @AfterAll
    static void stopAccessKeys() {
        if (accessKeys != null) accessKeys.stop(0);
    }

    @Test
    void creatorAppealIsPrivateIdempotentAndReviewerCanRestoreVoting() throws Exception {
        jdbc.sql("update accounts set username='author_test',display_name='Author' where id=:author").param("author",AUTHOR).update();
        UUID round = jdbc.sql("""
                insert into rounds(owner_id,title,closes_at) values(:owner,'Fixture',now()+interval '1 hour') returning id
                """).param("owner",AUTHOR).query(UUID.class).single();
        jdbc.sql("insert into round_recipients(round_id,user_id) values(:round,:recipient)")
                .param("round",round).param("recipient",OWNER).update();
        http.perform(post("/v1/reports").with(session(OWNER,"aal1")).contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(java.util.Map.of("targetType","ROUND","targetId",round,"reason","Check wording"))))
                .andExpect(status().isNoContent());
        UUID report = jdbc.sql("select id from reports where target_id=:id").param("id",round).query(UUID.class).single();
        http.perform(get("/v1/moderation/reports/{id}/review",report).with(session(OWNER,"aal1"))).andExpect(status().isOk());
        var controller = context.getBean(ModerationController.class);
        org.springframework.test.util.ReflectionTestUtils.setField(controller,"async",true);
        try {
            http.perform(patch("/v1/moderation/reports/{id}",report).with(session(OWNER,"aal1")).contentType(MediaType.APPLICATION_JSON)
                    .content(json.writeValueAsString(java.util.Map.of("action","REMOVE","policyReason","Fixture finding"))))
                    .andExpect(status().isNoContent());
        } finally {
            org.springframework.test.util.ReflectionTestUtils.setField(controller,"async",false);
        }
        UUID decision = jdbc.sql("select id from moderation_reviews where source_report=:id").param("id",report).query(UUID.class).single();
        String path="/v1/me/moderation-decisions/"+decision;
        http.perform(get(path).with(session(OWNER,"aal1"))).andExpect(status().isNotFound());
        http.perform(get(path).with(session(AUTHOR,"aal1"))).andExpect(status().isOk())
                .andExpect(jsonPath("$.reason").value("Fixture finding"))
                .andExpect(jsonPath("$.roundTitle").value("Fixture")).andExpect(jsonPath("$.roundId").doesNotExist());
        for (int i=0;i<2;i++)
            http.perform(post(path+"/appeal").with(session(AUTHOR,"aal1")).contentType(MediaType.APPLICATION_JSON)
                    .content("{\"explanation\":\"Please recheck\"}")).andExpect(status().isOk())
                    .andExpect(jsonPath("$.state").value("PENDING"));
        String page="/moderation-console/appeals/"+decision;
        http.perform(get(page)).andExpect(status().isUnauthorized());
        var reviewer=access("owner@example.test","moderation-fixture");
        var review=http.perform(get(page).with(reviewer)).andExpect(status().isOk())
                .andExpect(content().string(containsString("Please recheck"))).andReturn().getResponse();
        String formToken = java.util.regex.Pattern.compile("name=\"_csrf\" value=\"([^\"]+)\"")
                .matcher(review.getContentAsString()).results().findFirst().orElseThrow().group(1);
        var csrf=review.getCookie("__Host-moderation-csrf");
        http.perform(post(page+"/resolve").with(reviewer).cookie(csrf)
                .param("_csrf",formToken).param("outcome","OVERTURNED").param("reason","Permitted wording"))
                .andExpect(status().is3xxRedirection());
        http.perform(get(path).with(session(AUTHOR,"aal1"))).andExpect(jsonPath("$.state").value("OVERTURNED"))
                .andExpect(jsonPath("$.resolution").value("Permitted wording"))
                .andExpect(jsonPath("$.roundId").value(round.toString()));
        assertThat(jdbc.sql("select moderation_round_visible(id,asset_id) from rounds where id=:round")
                .param("round",round).query(Boolean.class).single()).isTrue();
    }

    @Test
    void decisionsPageThroughEqualTimesWithoutCrossingAccounts() throws Exception {
        jdbc.sql("update accounts set username='author_test',display_name='Author' where id=:author").param("author",AUTHOR).update();
        jdbc.sql("""
                insert into moderation_reviews(owner_id,surface,target_id,revision,rule_revision,state,reason,decided_at,appeal_until)
                select :author,'ROUND',gen_random_uuid(),1,0,'REMOVED','Fixture',now(),now()+interval '90 days'
                from generate_series(1,101)
                """).param("author",AUTHOR).update();
        String path = "/v1/me/moderation-decisions";
        var first = http.perform(get(path).with(session(AUTHOR,"aal1"))).andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(100)).andExpect(header().exists("X-Next-Cursor"))
                .andReturn().getResponse();
        String cursor = first.getHeader("X-Next-Cursor");
        UUID last = jdbc.sql("select id from moderation_reviews order by id desc limit 1").query(UUID.class).single();
        http.perform(get(path).param("cursor",cursor).with(session(AUTHOR,"aal1")))
                .andExpect(status().isOk()).andExpect(jsonPath("$.length()").value(1))
                .andExpect(jsonPath("$[0].id").value(last.toString())).andExpect(header().doesNotExist("X-Next-Cursor"));
        http.perform(get(path).param("cursor",cursor).with(session(OWNER,"aal1")))
                .andExpect(status().isOk()).andExpect(jsonPath("$.length()").value(0));
        http.perform(get(path).param("cursor","broken").with(session(AUTHOR,"aal1")))
                .andExpect(status().isBadRequest());
    }

    @Test
    void privateAppealApiRequiresAllowlistedMfaAndAuditedInspection() throws Exception {
        String path = "/v1/moderation/appeals";
        UUID decision = jdbc.sql("""
                insert into moderation_reviews(owner_id,surface,target_id,revision,rule_revision,state,reason,decided_at,
                    appealed_at,appeal_until,explanation)
                values(:author,'ROUND',gen_random_uuid(),1,0,'REMOVED','Fixture',now(),now(),now()+interval '90 days',
                    'Check again') returning id
                """).param("author",AUTHOR).query(UUID.class).single();
        String detail = path + "/" + decision;
        String verdict = json.writeValueAsString(java.util.Map.of("outcome","OVERTURNED","reason","Permitted wording"));
        http.perform(get(path).with(session(OWNER,"aal1"))).andExpect(status().isForbidden());
        http.perform(get(detail).with(session(AUTHOR,"aal2"))).andExpect(status().isForbidden());
        http.perform(get(path).with(session(OWNER,"aal2"))).andExpect(status().isOk())
                .andExpect(jsonPath("$.appeals[0].id").value(decision.toString()));
        http.perform(post(detail).with(session(OWNER,"aal2")).contentType(MediaType.APPLICATION_JSON).content(verdict))
                .andExpect(status().isNotFound());
        http.perform(get(detail).with(session(OWNER,"aal2"))).andExpect(status().isOk())
                .andExpect(jsonPath("$.explanation").value("Check again"));
        http.perform(post(detail).with(session(OWNER,"aal1")).contentType(MediaType.APPLICATION_JSON).content(verdict))
                .andExpect(status().isForbidden());
        http.perform(post(detail).with(session(OWNER,"aal2")).contentType(MediaType.APPLICATION_JSON).content(verdict))
                .andExpect(status().isNoContent());
        http.perform(get(path).with(session(OWNER,"aal2"))).andExpect(jsonPath("$.appeals.length()").value(0));
    }

    @Test
    void exhaustedEvidenceExpiresWithoutLiftingTheHoldAndRetryNeedsMfa() throws Exception {
        UUID asset = avatarOrRound("ROUND");
        UUID review = jdbc.sql("""
                insert into moderation_reviews(owner_id,surface,target_id,revision,rule_revision,state,decided_at,evidence,hold_for_review)
                values(:author,'PHOTO',:asset,1,0,'EXHAUSTED',now()-interval '91 days','{"outcome":"incomplete"}',true)
                returning id
                """).param("author",AUTHOR).param("asset",asset).query(UUID.class).single();
        context.getBean(CreatorDecisions.class).purgeExpiredEvidence();
        assertThat(jdbc.sql("select evidence is null and not moderation_asset_visible(target_id) from moderation_reviews")
                .query(Boolean.class).single()).isTrue();
        String retry = "/v1/moderation/appeals/" + review + "/retry";
        http.perform(post(retry).with(session(OWNER,"aal1"))).andExpect(status().isForbidden());
        http.perform(post(retry).with(session(OWNER,"aal2"))).andExpect(status().isNoContent());
        assertThat(jdbc.sql("""
                select state='QUEUED' and decided_at is null and not moderation_asset_visible(target_id)
                from moderation_reviews
                """).query(Boolean.class).single()).isTrue();
        jdbc.sql("update moderation_reviews set state='ALLOWED',decided_at=now()").update();
        assertThat(jdbc.sql("select moderation_asset_visible(:asset)").param("asset",asset).query(Boolean.class).single()).isTrue();
    }

    @Test
    void aPhotoComplaintHasSeparateScopeAndOnlyExplicitRemovalHoldsReuse() throws Exception {
        UUID asset = avatarOrRound("ROUND");
        var rounds = jdbc.sql("""
                insert into rounds(owner_id,title,closes_at,asset_id)
                select :author,'Fixture',now()+interval '1 day',:asset from generate_series(1,2) returning id
                """).param("author",AUTHOR).param("asset",asset).query(UUID.class).list();
        UUID key = UUID.randomUUID();
        for (boolean photo : new boolean[]{true,false}) {
            String body = json.writeValueAsString(java.util.Map.of("targetType","ROUND","targetId",rounds.getFirst(),
                    "reason","Fixture","roundPhoto",photo));
            http.perform(post("/v1/reports").with(session(AUTHOR,"aal1")).header("Idempotency-Key",key)
                    .contentType(MediaType.APPLICATION_JSON).content(body))
                    .andExpect(photo ? status().isNoContent() : status().isConflict());
            if (!photo) http.perform(post("/v1/reports").with(session(AUTHOR,"aal1"))
                    .contentType(MediaType.APPLICATION_JSON).content(body)).andExpect(status().isNoContent());
        }
        UUID report = jdbc.sql("select id from reports where round_photo").query(UUID.class).single();
        var controller = context.getBean(ModerationController.class);
        org.springframework.test.util.ReflectionTestUtils.setField(controller,"async",true);
        try {
            http.perform(get("/v1/moderation/reports/page").with(session(OWNER,"aal1")))
                    .andExpect(jsonPath("$.items.length()").value(2));
            http.perform(get("/v1/moderation/reports/{id}/review",report).with(session(OWNER,"aal1")))
                    .andExpect(jsonPath("$.roundPhoto").value(true)).andExpect(jsonPath("$.canRemoveSharedPhoto").value(true))
                    .andExpect(jsonPath("$.submissions.length()").value(1));
            http.perform(patch("/v1/moderation/reports/{id}",report).with(session(OWNER,"aal1"))
                    .contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(
                            java.util.Map.of("action","REMOVE","removeSharedPhoto",true)))).andExpect(status().isNoContent());
        } finally {
            org.springframework.test.util.ReflectionTestUtils.setField(controller,"async",false);
        }
        assertThat(jdbc.sql("select count(*) from rounds where not moderation_round_visible(id,asset_id)")
                .query(Integer.class).single()).isEqualTo(2);
        http.perform(get("/v1/media/{id}", asset).with(session(AUTHOR, "aal1"))).andExpect(status().isNotFound());
        http.perform(get("/v1/media/{id}", asset).param("variant", "THUMBNAIL").with(session(AUTHOR, "aal1")))
                .andExpect(status().isNotFound());
        assertThat(jdbc.sql("select count(*) from reports where resolved_at is null and not round_photo")
                .query(Integer.class).single()).isOne();
        jdbc.sql("update moderation_reviews set resolution='OVERTURNED' where surface='PHOTO'").update();
        assertThat(jdbc.sql("select count(*) from rounds where moderation_round_visible(id,asset_id)")
                .query(Integer.class).single()).isEqualTo(2);
    }

    @Test
    void retentionPurgesExpiredEvidenceAndPreservesOpenAppealsAndHolds() {
        for (boolean openAppeal : java.util.List.of(false,true)) {
            UUID round = jdbc.sql("""
                    insert into rounds(owner_id,title,created_at,closes_at,text_moderation_at,text_moderation_result)
                    values(:owner,'Fixture',now()-interval '92 days',now()-interval '91 days',now()-interval '91 days','{"outcome":"flag"}') returning id
                    """).param("owner",AUTHOR).query(UUID.class).single();
            jdbc.sql("""
                    insert into moderation_reviews(owner_id,surface,target_id,revision,rule_revision,state,reason,evidence,
                        reviewed_text,decided_at,appeal_until,appealed_at)
                    values(:owner,'ROUND',:round,1,0,'REMOVED','Fixture finding','{"outcome":"flag"}','{"title":"Fixture"}',
                        now()-interval '91 days',now()-interval '1 day',case when :appeal then now()-interval '3 days' end)
                    """).param("owner",AUTHOR).param("round",round).param("appeal",openAppeal).update();
            context.getBean(CreatorDecisions.class).purgeExpiredEvidence();
            assertThat(jdbc.sql("""
                    select num_nonnulls(v.evidence,v.reviewed_text,r.text_moderation_result)
                    from moderation_reviews v join rounds r on r.id=v.target_id where r.id=:round
                    """).param("round",round).query(Integer.class).single()).isEqualTo(openAppeal ? 3 : 0);
            assertThat(jdbc.sql("select moderation_round_visible(:round,null)").param("round",round)
                    .query(Boolean.class).single()).isFalse();
        }
    }

    @Test
    void accessOwnerReviewsSingleReportThroughHtmlWithCsrfAndCannotUseJsonApi() throws Exception {
        UUID asset = jdbc.sql("""
                insert into media_assets(id,owner_id,kind,ready,moderation_result) values(gen_random_uuid(),:owner,'ROUND',true,
                    '{"version":1,"mode":"observe","variants":{"main":{"singGuard":"gore","singGuardVerdictScore":0.93,"ocr":"read",
                    "openModerate":{"outcome":"flag","categories":["gore"],
                    "scores":{"gore":{"confidence":0.94,"threshold":0.725},"weapons":{"confidence":0.32,"threshold":0.65},
                    "violence":{"confidence":0.62,"threshold":0.62}}}},
                    "thumbnail":{"derivedFrom":"main"}},"fixture":"<script>Evidence fixture</script>"}')
                    returning id
                """).param("owner", OWNER).query(UUID.class).single();
        UUID round = jdbc.sql("""
                insert into rounds(owner_id,title,closes_at,asset_id,text_moderation_at,text_moderation_result)
                values(:owner,'<script>Private fixture</script>',now()+interval '1 day',:asset,now(),
                  '{"version":1,"provider":"configured_terms","outcome":"flag","ruleRevision":5,"matchedRules":[
                    {"id":"11111111-1111-1111-1111-111111111111","name":"Fixture review rule","mode":"FLAG"},
                    {"id":"22222222-2222-2222-2222-222222222222","name":"Fixture count rule","mode":"COUNT"}]}')
                returning id
                """).param("owner", OWNER).param("asset", asset).query(UUID.class).single();
        jdbc.sql("insert into round_recipients(round_id,user_id) values(:round,:reporter)")
                .param("round", round).param("reporter", AUTHOR).update();
        http.perform(post("/v1/reports").with(session(AUTHOR, "aal1")).contentType(MediaType.APPLICATION_JSON)
                .content("""
                        {"targetType":"ROUND", "targetId":"%s", "category":"SAFETY_THREAT", "reason":"Fixture report"}
                        """.formatted(round))).andExpect(status().isNoContent());

        String path = "/moderation-console";
        http.perform(get(path)).andExpect(status().isUnauthorized());
        http.perform(get(path).header("Cf-Access-Authenticated-User-Email", "owner@example.test"))
                .andExpect(status().isUnauthorized());
        http.perform(get(path).header("Authorization", "Bearer ignored-bearer-fixture"))
                .andExpect(status().isUnauthorized());
        http.perform(get(path).with(access("someone-else@example.test", "moderation-fixture")))
                .andExpect(status().isUnauthorized());
        http.perform(get(path).with(access("owner@example.test", "wrong-audience"))).andExpect(status().isUnauthorized());
        var owner = access("owner@example.test", "moderation-fixture");
        http.perform(get("/v1/moderation/reports/page").with(owner)).andExpect(status().isUnauthorized());
        http.perform(get(path).with(owner)).andExpect(status().isOk())
                .andExpect(content().string(containsString("Urgent")))
                .andExpect(header().string("Cache-Control", containsString("no-store")));
        UUID report = jdbc.sql("select id from reports").query(UUID.class).single();
        String review = path + "/cases/" + report;
        var page = http.perform(get(review).with(owner)).andExpect(status().isOk())
                .andExpect(content().string(containsString("&lt;script&gt;Private fixture&lt;/script&gt;")))
                .andExpect(content().string(containsString("93.0% confidence")))
                .andExpect(content().string(containsString("Remove round")))
                .andExpect(content().string(not(containsString("review guide"))))
                .andExpect(content().string(containsString("OpenModerate flagged main photo · gore")))
                .andExpect(content().string(containsString("More details")))
                .andExpect(content().string(containsString("OpenModerate category scores")))
                .andExpect(content().string(containsString("aria-valuetext=\"94.0%, at or above 72.5% cutoff\"")))
                .andExpect(content().string(containsString("aria-valuetext=\"32.0%, below 65.0% cutoff\"")))
                .andExpect(content().string(containsString("aria-valuetext=\"62.0%, at or above 62.0% cutoff\"")))
                .andExpect(content().string(containsString("Text in image")))
                .andExpect(content().string(containsString("Generated from the main photo")))
                .andExpect(content().string(containsString("Configured phrases")))
                .andExpect(content().string(containsString("Sent to review")))
                .andExpect(content().string(containsString("Count only")))
                .andExpect(content().string(containsString("Observation mode")))
                .andExpect(content().string(containsString("Full evidence JSON")))
                .andExpect(content().string(containsString("singGuardVerdictScore")))
                .andExpect(content().string(containsString("&lt;script&gt;Evidence fixture&lt;/script&gt;")))
                .andExpect(content().string(containsString("Fixture report"))).andReturn().getResponse();
        http.perform(get(review + "/view-photo")).andExpect(status().isUnauthorized());
        http.perform(get(review + "/photo")).andExpect(status().isUnauthorized());
        http.perform(get(review + "/view-photo").with(owner)).andExpect(status().isOk())
                .andExpect(content().string(containsString("Back to case")))
                .andExpect(content().string(containsString("src=\"" + review + "/photo\"")));
        http.perform(get(review + "/view-photo").param("variant", "THUMBNAIL").with(owner)).andExpect(status().isOk())
                .andExpect(content().string(containsString("href=\"" + review + "\"")))
                .andExpect(content().string(containsString("src=\"" + review + "/photo?variant=THUMBNAIL\"")));
        var cookie = page.getCookie("__Host-moderation-csrf");
        assertThat(cookie).isNotNull();
        String csrf = java.util.regex.Pattern.compile("name=\"_csrf\" value=\"([^\"]+)\"")
                .matcher(page.getContentAsString()).results().findFirst().orElseThrow().group(1);
        http.perform(post(review + "/resolve").with(owner).param("decision", "REMOVE"))
                .andExpect(status().isForbidden());
        http.perform(post(review + "/resolve").with(owner).cookie(cookie).param("_csrf", csrf)
                .param("decision", "REMOVE").param("policyReason", "Please review the wording")).andExpect(status().isBadRequest())
                .andExpect(content().string(containsString("value=\"Please review the wording\"")))
                .andExpect(content().string(containsString("Fixture report")))
                .andExpect(content().string(containsString("Confirm the removal before submitting your decision.")))
                .andExpect(content().string(containsString("aria-describedby=\"removal-error\"")))
                .andExpect(content().string(containsString("action=\"" + review + "/resolve\"")));
        assertThat(jdbc.sql("select resolved_at is null from reports where id=:id").param("id", report)
                .query(Boolean.class).single()).isTrue();
        http.perform(post(review + "/resolve").with(owner).cookie(cookie).param("_csrf", csrf)
                .param("decision","REMOVE").param("confirmRemoval","true").param("rationale","SAFETY")
                .param("policyReason","Please review the wording")
                .param("reviewBatchId",java.util.regex.Pattern.compile("name=\"reviewBatchId\" value=\"([^\"]+)\"")
                        .matcher(page.getContentAsString()).results().findFirst().orElseThrow().group(1)))
                .andExpect(status().isSeeOther()).andExpect(header().string("Location", path));
        assertThat(jdbc.sql("select moderation_round_visible(id,asset_id) from rounds where id=:id")
                .param("id",round).query(Boolean.class).single()).isFalse();
        http.perform(get(path+"/history").with(owner)).andExpect(status().isOk())
                .andExpect(content().string(containsString("Lift restriction")));
        http.perform(get(path+"/quality").with(owner)).andExpect(status().isOk())
                .andExpect(content().string(containsString("SAFETY THREAT")));

        String rules = path + "/rules";
        http.perform(get(rules).with(owner)).andExpect(status().isOk())
                .andExpect(content().string(containsString("Imported matching can find phrases inside words.")))
                .andExpect(content().string(containsString("Draft rules")))
                .andExpect(content().string(containsString("Live · Count matches")))
                .andExpect(content().string(containsString("Live · Send to review")))
                .andExpect(content().string(containsString("Evaluate filters")));
        String revision = json.readTree(http.perform(get("/v1/moderation/rules").with(session(OWNER, "aal1")))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString()).get("revision").asString();
        http.perform(post(rules).with(owner).cookie(cookie).param("_csrf", csrf)
                .param("revision", revision).param("rows", "1").param("action", "evaluate")
                .param("name0", "Draft fixture").param("phrases0", "sample dangerous phrase")
                .param("surface0", "ROUND").param("mode0", "FLAG"))
                .andExpect(status().isOk()).andExpect(content().string(containsString("Missed reviews")))
                .andExpect(content().string(containsString("Draft · Send to review")));
        http.perform(post(rules).with(owner).cookie(cookie).param("_csrf", csrf)
                .param("revision", revision).param("rows", "1").param("action", "evaluate")
                .param("name0", " " + "n".repeat(60)).param("phrases0", "phrase")
                .param("surface0", "ROUND").param("mode0", "COUNT"))
                .andExpect(status().isBadRequest());
        http.perform(post(rules).with(owner).cookie(cookie).param("_csrf", csrf)
                .param("revision", revision).param("rows", "1").param("action", "evaluate")
                .param("name0", "Phrase rule").param("phrases0", " " + "p".repeat(120))
                .param("surface0", "ROUND").param("mode0", "COUNT"))
                .andExpect(status().isBadRequest());
        http.perform(post(rules).with(owner).cookie(cookie).param("_csrf", csrf)
                .param("revision", revision).param("rows", "1").param("action", "evaluate")
                .param("name0", "😀".repeat(31)).param("phrases0", "a" + "🚀".repeat(60) + "b")
                .param("surface0", "ROUND").param("mode0", "COUNT"))
                .andExpect(status().isBadRequest());
        http.perform(post(rules).with(owner).cookie(cookie).param("_csrf", csrf)
                .param("revision", revision).param("rows", "1").param("action", "evaluate")
                .param("name0", "😀".repeat(30)).param("phrases0", "a" + "🚀".repeat(59) + "b")
                .param("surface0", "ROUND").param("mode0", "COUNT"))
                .andExpect(status().isOk()).andExpect(content().string(containsString("Filter evaluation")));
        jdbc.sql("update accounts set suspended_at=now() where id=:owner").param("owner", OWNER).update();
        http.perform(get(path).with(owner)).andExpect(status().isForbidden());
    }

    @Test
    void betaSettingsRequireStoreModeAndCurrentOwnerOnReadAndWrite() throws Exception {
        String path = "/moderation-console/settings";
        var owner = access("owner@example.test", "moderation-fixture");
        http.perform(get(path).with(owner)).andExpect(status().isNotFound());
        var view = context.getBean(ModerationWebController.class);
        org.springframework.test.util.ReflectionTestUtils.setField(view, "prePublish", true);
        try {
            http.perform(get(path).with(access("other@example.test", "moderation-fixture")))
                    .andExpect(status().isUnauthorized());
            var page = http.perform(get(path).with(owner)).andExpect(status().isOk())
                    .andExpect(header().string("Cache-Control", containsString("no-store")))
                    .andReturn().getResponse();
            var cookie = page.getCookie("__Host-moderation-csrf");
            String csrf = java.util.regex.Pattern.compile("name=\"_csrf\" value=\"([^\"]+)\"")
                    .matcher(page.getContentAsString()).results().findFirst().orElseThrow().group(1);
            http.perform(post(path).with(owner)).andExpect(status().isForbidden());
            var form = new org.springframework.util.LinkedMultiValueMap<String, String>();
            form.set("_csrf", csrf);
            form.set("revision", "0");
            form.set("action", "save");
            form.set("selfRating", "block");
            form.set("insultScope", "ALL");
            for (String category : app.howuliking.media.BetaModerationSettings.CATEGORIES) {
                form.set("limit_" + category, category.equals("suggestive") ? "75" : "");
            }
            http.perform(post(path).with(owner).cookie(cookie).params(form)).andExpect(status().isSeeOther());
            http.perform(get(path).with(owner)).andExpect(status().isOk())
                    .andExpect(content().string(containsString("Live · 75%")));
            http.perform(post(path).with(owner).cookie(cookie).params(form)).andExpect(status().isConflict());
            jdbc.sql("update accounts set suspended_at=now() where id=:owner").param("owner", OWNER).update();
            http.perform(get(path).with(owner)).andExpect(status().isForbidden());
            form.set("revision", "1");
            form.set("selfRating", "allow");
            http.perform(post(path).with(owner).cookie(cookie).params(form)).andExpect(status().isForbidden());
        } finally {
            org.springframework.test.util.ReflectionTestUtils.setField(view, "prePublish", false);
        }
    }

    private static RequestPostProcessor access(String email, String audience) throws JOSEException {
        var claims = new JWTClaimsSet.Builder().issuer(issuer).audience(audience).subject("access-owner-fixture")
                .claim("email", email).claim("type", "app").expirationTime(Date.from(Instant.now().plusSeconds(120))).build();
        var token = new SignedJWT(new JWSHeader.Builder(JWSAlgorithm.RS256).keyID(accessKey.getKeyID()).build(), claims);
        token.sign(new RSASSASigner(accessKey));
        return request -> {
            request.addHeader("Cf-Access-Jwt-Assertion", token.serialize());
            return request;
        };
    }

    @Test
    void gdprConsoleShowsDeliveryActivityToTheActiveBrowserOwner() throws Exception {
        UUID ready = jdbc.sql("""
                insert into data_exports (account_id, state, reviewed_at, expires_at, email_sent_at, download_token_hash,
                    first_link_opened_at, completed_downloads, last_downloaded_at)
                values (:account, 'READY', now(), now()+interval '1 hour', now(), repeat('a',64), now(), 2, now())
                returning id
                """).param("account", AUTHOR).query(UUID.class).single();
        UUID referral = jdbc.sql("""
                insert into data_exports (account_id, state, recipient_email)
                values (:account, 'CONTACT_SUPPORT', 'private-address@example.test') returning id
                """).param("account", AUTHOR).query(UUID.class).single();
        jdbc.sql("""
                insert into data_exports (account_id, state, requested_at)
                select :account, 'EXPIRED', now()-make_interval(hours => n) from generate_series(1,24) n
                """).param("account", AUTHOR).update();
        String path = "/moderation-console/gdpr";
        var owner = access("owner@example.test", "moderation-fixture");
        http.perform(get(path)).andExpect(status().isUnauthorized());
        http.perform(get(path).with(owner)).andExpect(status().isOk())
                .andExpect(content().string(containsString("Privacy requests needing attention")))
                .andExpect(content().string(containsString(referral.toString())))
                .andExpect(content().string(not(containsString(ready.toString()))));
        var page = http.perform(get(path).param("filter", "ALL").with(owner)).andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", containsString("no-store")))
                .andExpect(content().string(containsString("GDPR export requests")))
                .andExpect(content().string(containsString("Older requests")))
                .andExpect(content().string(containsString("First email link open")))
                .andExpect(content().string(containsString("Last ZIP download")))
                .andExpect(content().string(containsString("<dd>2</dd>")))
                .andExpect(content().string(org.hamcrest.Matchers.not(containsString("private-address@example.test"))))
                .andExpect(content().string(org.hamcrest.Matchers.not(containsString("a".repeat(64)))))
                .andReturn().getResponse().getContentAsString();
        String older = java.util.regex.Pattern.compile("href=\"([^\"]+)\">Older requests")
                .matcher(page).results().findFirst().orElseThrow().group(1).replace("&amp;", "&");
        http.perform(get(java.net.URI.create(older)).with(owner)).andExpect(status().isOk())
                .andExpect(content().string(org.hamcrest.Matchers.not(containsString(ready.toString()))))
                .andExpect(content().string(org.hamcrest.Matchers.not(containsString("Older requests"))));
        http.perform(get(path).param("reference", ready.toString()).with(owner)).andExpect(status().isOk())
                .andExpect(content().string(containsString(ready.toString())))
                .andExpect(content().string(org.hamcrest.Matchers.not(containsString(referral.toString()))));
        http.perform(get(path).param("filter", "SUPPORT").with(owner)).andExpect(status().isOk())
                .andExpect(content().string(containsString(referral.toString())))
                .andExpect(content().string(org.hamcrest.Matchers.not(containsString(ready.toString()))));
        http.perform(get("/v1/moderation/data-exports").with(session(OWNER, "aal1"))).andExpect(status().isForbidden());
        jdbc.sql("update accounts set suspended_at=now() where id=:owner").param("owner", OWNER).update();
        http.perform(get(path).with(owner)).andExpect(status().isForbidden());
    }

    @Test
    void gdprErasureConsoleShowsRecordedCleanupAndReceiptStatusToTheActiveBrowserOwner() throws Exception {
        UUID accepted = UUID.randomUUID();
        UUID queued = UUID.randomUUID();
        UUID elapsed = UUID.randomUUID();
        UUID unavailable = UUID.randomUUID();
        UUID remainingCleanup = UUID.randomUUID();
        for (UUID account : new UUID[]{accepted, queued, elapsed, unavailable, remainingCleanup}) {
            jdbc.sql("insert into accounts(id,auth_subject) values (:id,cast(:id as text))").param("id", account).update();
        }
        jdbc.sql("""
                insert into account_deletions (account_id, requested_by, database_pending, database_after, next_attempt_at)
                values (:account, :operator, true, now()+interval '1 minute', 'infinity')
                """).param("account", AUTHOR).param("operator", OWNER).update();
        jdbc.sql("""
                insert into account_deletions (account_id, database_pending, next_attempt_at)
                values (:account, false, now()+interval '4 minutes')
                """).param("account", remainingCleanup).update();
        jdbc.sql("""
                insert into account_deletions (account_id, created_at, completed_at, completion_email, email_after, email_sent_at)
                values (:accepted, now()-interval '2 hours', now()-interval '1 hour', null, null, now()),
                    (:queued, now()-interval '2 hours', now(), 'private-address@example.test', now()+interval '30 minutes', null),
                    (:elapsed, now()-interval '5 days', now()-interval '4 days', 'private-address@example.test', now(), null),
                    (:unavailable, now()-interval '15 days', now()-interval '14 days', null, null, null)
                """).param("accepted", accepted).param("queued", queued).param("elapsed", elapsed)
                .param("unavailable", unavailable).update();
        jdbc.sql("""
                with subjects as (
                    insert into accounts (id, auth_subject)
                    select id, id::text from (select gen_random_uuid() as id from generate_series(1,18)) fixtures returning id
                )
                insert into account_deletions (account_id, created_at, completed_at)
                select id, now()-interval '4 hours', now()-interval '3 hours' from subjects
                """).update();

        String path = "/moderation-console/gdpr/erasure";
        var owner = access("owner@example.test", "moderation-fixture");
        http.perform(get(path)).andExpect(status().isUnauthorized());
        var page = http.perform(get(path).with(owner)).andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", containsString("no-store")))
                .andReturn().getResponse().getContentAsString();
        assertThat(page).contains("GDPR erasure requests", "Older requests", "Accepted by mail server",
                "<dd>Queued</dd>", "Receipt eligible from")
                .doesNotContain(unavailable.toString(), "private-address@example.test");
        String older = java.util.regex.Pattern.compile("href=\"([^\"]+)\">Older requests")
                .matcher(page).results().findFirst().orElseThrow().group(1).replace("&amp;", "&");
        var olderPage = http.perform(get(java.net.URI.create(older)).with(owner)).andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString();
        assertThat(olderPage).contains(elapsed.toString(), "Retry window elapsed", unavailable.toString(),
                "No acceptance or queued receipt recorded").doesNotContain(accepted.toString(), "private-address@example.test", "Older requests");

        var pending = http.perform(get(path).param("reference", AUTHOR.toString()).with(owner)).andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString();
        assertThat(pending).contains(AUTHOR.toString(), "In progress", "<dd>Support</dd>", "<dd>Pending</dd>",
                "Database cleanup eligible from", "Awaiting erasure completion",
                "/moderation-console/gdpr/support?accountReference=" + AUTHOR)
                .doesNotContain(OWNER.toString(), accepted.toString(), "Receipt eligible from", "Live account erasure completed");
        var inCleanup = http.perform(get(path).param("reference", remainingCleanup.toString()).with(owner))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        assertThat(inCleanup).contains("<dd>Completed</dd>", "Remaining cleanup eligible from", "In progress")
                .doesNotContain("Live account erasure completed");
        var completed = http.perform(get(path).param("reference", accepted.toString()).with(owner)).andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString();
        assertThat(completed).contains(accepted.toString(), "<dd>Self-service</dd>", "Live account erasure completed",
                "Receipt acceptance recorded").doesNotContain(AUTHOR.toString(), "Receipt eligible from");
        http.perform(get(path).param("reference", UUID.randomUUID().toString()).with(owner)).andExpect(status().isOk())
                .andExpect(content().string(containsString("No erasure request found with that account reference.")));
        jdbc.sql("update accounts set suspended_at=now() where id=:owner").param("owner", OWNER).update();
        http.perform(get(path).with(owner)).andExpect(status().isForbidden());
    }

    @Test
    void gdprSupportConsoleRecordsFormalCaseStepsAndPurgesOnlyOldClosedMetadata() throws Exception {
        String path = "/moderation-console/gdpr/support";
        var owner = access("owner@example.test", "moderation-fixture");
        http.perform(get(path)).andExpect(status().isUnauthorized());
        var page = http.perform(get(path).with(owner)).andExpect(status().isOk())
                .andExpect(content().string(containsString("Privacy support cases")))
                .andReturn().getResponse();
        var cookie = page.getCookie("__Host-moderation-csrf");
        assertThat(cookie).isNotNull();
        String csrf = java.util.regex.Pattern.compile("name=\"_csrf\" value=\"([^\"]+)\"")
                .matcher(page.getContentAsString()).results().findFirst().orElseThrow().group(1);
        UUID caseId = UUID.randomUUID();
        String received = java.time.LocalDate.now(java.time.ZoneId.of("Europe/Amsterdam")).minusDays(2).toString();
        http.perform(post(path).with(owner).param("caseId", caseId.toString()))
                .andExpect(status().isForbidden());
        http.perform(post(path).with(owner).cookie(cookie).param("_csrf", csrf)
                        .param("caseId", caseId.toString()).param("kind", "ACCESS").param("source", "EMAIL")
                        .param("receivedOn", received).param("contactReference", "invalid ticket"))
                .andExpect(status().isBadRequest())
                .andExpect(content().string(containsString("value=\"invalid ticket\"")))
                .andExpect(content().string(containsString("value=\"" + caseId + "\"")))
                .andExpect(content().string(containsString("Use a support ticket identifier")));
        http.perform(post(path).with(owner).cookie(cookie).param("_csrf", csrf)
                        .param("caseId", caseId.toString()).param("kind", "ACCESS").param("source", "EMAIL")
                        .param("contactReference", "CASE-FIXTURE-1").param("receivedOn", received))
                .andExpect(status().isSeeOther()).andExpect(header().string("Location", path + "/" + caseId));
        http.perform(get(path + "/" + caseId).with(owner)).andExpect(status().isOk())
                .andExpect(content().string(containsString("Ordinary response target")))
                .andExpect(content().string(not(containsString("value=\"FULFILLED\""))))
                .andExpect(content().string(containsString("value=\"WITHDRAWN\"")))
                .andExpect(content().string(containsString("CASE-FIXTURE-1")));
        http.perform(post(path + "/" + caseId + "/close").with(owner).cookie(cookie).param("_csrf", csrf)
                        .param("disposition", "FULFILLED").param("respondedOn", received).param("confirmResponse", "true"))
                .andExpect(status().isConflict())
                .andExpect(content().string(containsString("CASE-FIXTURE-1")))
                .andExpect(content().string(containsString("value=\"" + received + "\"")));
        http.perform(post(path + "/" + caseId + "/verify").with(owner).cookie(cookie).param("_csrf", csrf)
                        .param("method", "VERIFIED_EMAIL").param("confirmVerification", "true"))
                .andExpect(status().isSeeOther());
        http.perform(post(path + "/" + caseId + "/close").with(owner).cookie(cookie).param("_csrf", csrf)
                        .param("disposition", "FULFILLED").param("respondedOn", received).param("confirmResponse", "true"))
                .andExpect(status().isSeeOther());
        http.perform(get(path + "/" + caseId).with(owner)).andExpect(status().isOk())
                .andExpect(content().string(containsString("Fulfilled")));

        UUID openCase = UUID.randomUUID();
        http.perform(post(path).with(owner).cookie(cookie).param("_csrf", csrf)
                        .param("caseId", openCase.toString()).param("kind", "ACCESS").param("source", "EMAIL")
                        .param("contactReference", "CASE-FIXTURE-2").param("receivedOn", received))
                .andExpect(status().isSeeOther());
        jdbc.sql("update gdpr_support_cases set received_on=current_date-45, due_on=current_date-15").update();
        http.perform(get("/moderation-console/gdpr").with(owner)).andExpect(status().isOk())
                .andExpect(content().string(containsString(path + "/" + openCase)))
                .andExpect(content().string(not(containsString(path + "/" + caseId))));
        retention.purgeClosedCases();
        assertThat(jdbc.sql("select count(*) from gdpr_support_cases").query(Long.class).single()).isEqualTo(2);
        jdbc.sql("update gdpr_support_cases set closed_at=now()-interval '91 days' where id=:id")
                .param("id", caseId).update();
        retention.purgeClosedCases();
        assertThat(jdbc.sql("select id from gdpr_support_cases").query(UUID.class).list()).containsExactly(openCase);
    }

    @Autowired WebApplicationContext context;
    @Autowired JdbcClient jdbc;
    @Autowired io.micrometer.core.instrument.MeterRegistry meters;
    @Autowired ObjectMapper json;
    @Autowired GdprSupportCaseRetention retention;
    MockMvc http;

    @BeforeEach
    void prepare() {
        http = MockMvcBuilders.webAppContextSetup(context).apply(springSecurity()).build();
        jdbc.sql("truncate accounts cascade").update();
        for (UUID account : new UUID[]{OWNER, AUTHOR}) {
            jdbc.sql("insert into accounts(id,auth_subject) values (:id,cast(:id as text))").param("id",account).update();
        }
    }

    @Test
    void ownerCanReviewAndDismissWithEmailWhileOtherAccountsAndSupportErasureAreDenied() throws Exception {
        var round = jdbc.sql("""
                insert into rounds(owner_id,title,closes_at,text_moderation_at,text_moderation_result)
                values (:author,'Private fixture wording',now()+interval '1 day',now(),'{"version":1,"outcome":"flag"}') returning id
                """).param("author",AUTHOR).query(UUID.class).single();
        var asset = jdbc.sql("""
                insert into media_assets(id,owner_id,kind,moderation_result)
                values(gen_random_uuid(),:author,'ROUND','{"version":1,"status":"pending"}') returning id
                """).param("author", AUTHOR).query(UUID.class).single();
        jdbc.sql("update rounds set asset_id=:asset where id=:id").param("asset",asset).param("id",round).update();
        http.perform(get("/v1/moderation/flags").with(session(AUTHOR,"aal2"))).andExpect(status().isForbidden());
        http.perform(get("/v1/moderation/flags")).andExpect(status().isUnauthorized());
        http.perform(delete("/v1/moderation/accounts/{id}",AUTHOR).with(session(OWNER,"aal1"))).andExpect(status().isForbidden());
        var response = http.perform(get("/v1/moderation/flags").with(session(OWNER,"aal1"))).andExpect(status().isOk())
                .andExpect(header().string("Cache-Control","no-store")).andExpect(jsonPath("$.items[0].result.text.outcome").value("flag"))
                .andReturn().getResponse().getContentAsString();
        assertThat(response).doesNotContain("Private fixture wording");
        assertThat(jdbc.sql("select count(*) from reports").query(Integer.class).single()).isZero();
        var listedFlag = json.readValue(response, ModerationFlagPage.class).getItems().getFirst();
        assertThat(listedFlag.getTargetType()).isEqualTo(ModerationFlagTargetType.ROUND);
        UUID flag = listedFlag.getId();
        Callable<String> open = () -> http.perform(post("/v1/moderation/flags/{id}/review",flag).with(session(OWNER,"aal1")))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        String report;
        try (var pool = Executors.newFixedThreadPool(2)) {
            var first = pool.submit(open);
            var second = pool.submit(open);
            report = json.readTree(first.get()).get("id").asString();
            assertThat(json.readTree(second.get()).get("id").asString()).isEqualTo(report);
        }
        var browser = access("owner@example.test", "moderation-fixture");
        http.perform(get("/moderation-console").param("source", "FLAGS").with(browser))
                .andExpect(status().isOk())
                .andExpect(content().string(containsString("/moderation-console/cases/" + report)))
                .andExpect(content().string(not(containsString("/flags/" + flag + "/review"))));
        http.perform(get("/moderation-console").param("source", "REPORTS").with(browser))
                .andExpect(status().isOk())
                .andExpect(content().string(not(containsString("/moderation-console/cases/" + report))));
        var reviewResponse = http.perform(get("/v1/moderation/reports/{id}/review",report).with(session(OWNER,"aal1")))
                .andExpect(status().isOk()).andExpect(jsonPath("$.title").value("Private fixture wording"))
                .andExpect(jsonPath("$.source").value("MODEL_FLAG"))
                .andExpect(jsonPath("$.recipientCount").value(0))
                .andExpect(jsonPath("$.evidence.text.outcome").value("flag"))
                .andExpect(jsonPath("$.evidence.photo.status").value("pending"))
                .andExpect(jsonPath("$.evidence.photo.variants").doesNotExist())
                .andExpect(jsonPath("$.evidence.text.matchedRules").doesNotExist())
                .andReturn().getResponse().getContentAsString();
        assertThat(json.readValue(reviewResponse, ReportReview.class).getEvidence()).isEqualTo(listedFlag.getResult());
        var decisions = meters.counter("rating.moderation.review.decisions", "source", "text_rule", "category", "phrase_match", "action", "dismiss");
        double before = decisions.count();
        http.perform(patch("/v1/moderation/reports/{id}",report).with(session(OWNER,"aal1"))
                .contentType(MediaType.APPLICATION_JSON).content("{\"action\":\"DISMISS\"}")).andExpect(status().isNoContent());
        assertThat(decisions.count()).isEqualTo(before + 1);
        http.perform(get("/v1/moderation/flags").with(session(OWNER,"aal1"))).andExpect(jsonPath("$.items").isEmpty());
        http.perform(post("/v1/moderation/flags/{id}/review",flag).with(session(OWNER,"aal1"))).andExpect(status().isNotFound());
        assertThat(jdbc.sql("select status from rounds where id=:id").param("id",round).query(String.class).single()).isEqualTo("OPEN");

        jdbc.sql("""
                update media_assets set moderation_result='{"version":1,"variants":{"main":{"singGuard":"gore"}}}' where id=:asset
                """).param("asset",asset).update();
        http.perform(get("/v1/moderation/flags").with(session(OWNER,"aal1")))
                .andExpect(jsonPath("$.items[0].result.photo.variants.main.singGuard").value("gore"));
        jdbc.sql("update accounts set deleted_at=now() where id=:id").param("id",AUTHOR).update();
        http.perform(get("/v1/moderation/flags").with(session(OWNER,"aal1"))).andExpect(jsonPath("$.items").isEmpty());
    }

    @Test
    void oneRecipientReportOpensWithAudienceAndMainPhotoEvidenceEvenWhenBothModelsAllowedIt() throws Exception {
        UUID asset = jdbc.sql("""
                insert into media_assets(id,owner_id,kind,moderation_result) values(gen_random_uuid(),:author,'ROUND',
                    '{"version":1,"variants":{"main":{"openModerate":{"outcome":"allow"},"singGuard":"allow",
                    "singGuardVerdictScore":0.87}}}') returning id
                """).param("author", AUTHOR).query(UUID.class).single();
        UUID round = jdbc.sql("""
                insert into rounds(owner_id,title,closes_at,asset_id) values(:author,'Synthetic report',now()+interval '1 day',:asset)
                returning id
                """).param("author", AUTHOR).param("asset", asset).query(UUID.class).single();
        jdbc.sql("insert into round_recipients(round_id,user_id) values(:round,:recipient)")
                .param("round", round).param("recipient", OWNER).update();
        http.perform(post("/v1/reports").with(session(OWNER,"aal1")).contentType(MediaType.APPLICATION_JSON)
                .content("{\"targetType\":\"ROUND\",\"targetId\":\"" + round + "\",\"reason\":\"Photo shared without permission\"}"))
                .andExpect(status().isNoContent());
        var queue = http.perform(get("/v1/moderation/reports/page").with(session(OWNER,"aal1")))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items.length()").value(1))
                .andExpect(jsonPath("$.items[0].reason").value("Photo shared without permission"))
                .andReturn().getResponse().getContentAsString();
        UUID report = UUID.fromString(json.readTree(queue).at("/items/0/id").asString());
        http.perform(get("/v1/moderation/reports/{id}/review",report).with(session(AUTHOR,"aal2")))
                .andExpect(status().isForbidden());
        http.perform(get("/v1/moderation/reports/{id}/review",report).with(session(OWNER,"aal1")))
                .andExpect(status().isOk()).andExpect(header().string("Cache-Control","no-store"))
                .andExpect(jsonPath("$.source").value("REPORT")).andExpect(jsonPath("$.recipientCount").value(1))
                .andExpect(jsonPath("$.evidence.photo.variants.main.singGuard").value("allow"))
                .andExpect(jsonPath("$.evidence.photo.variants.main.singGuardVerdictScore").value(0.87));
        http.perform(get("/v1/moderation/flags").with(session(OWNER,"aal1"))).andExpect(jsonPath("$.items").isEmpty());
    }

    @Test
    void categoryCanStandAloneAndMustMatchAnIdempotentRetry() throws Exception {
        UUID round = jdbc.sql("""
                insert into rounds(owner_id,title,closes_at) values(:owner,'Synthetic report',now()+interval '1 day')
                returning id
                """).param("owner", OWNER).query(UUID.class).single();
        String report = "{\"targetType\":\"ROUND\",\"targetId\":\"" + round + "\"";
        String key = UUID.randomUUID().toString();
        http.perform(post("/v1/reports").with(session(OWNER,"aal1")).contentType(MediaType.APPLICATION_JSON)
                .content(report + "}")).andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("REPORT_REASON_REQUIRED"));
        http.perform(post("/v1/reports").with(session(AUTHOR,"aal1")).contentType(MediaType.APPLICATION_JSON)
                .content(report + ",\"category\":\"SAFETY_THREAT\"}")).andExpect(status().isNotFound());
        http.perform(post("/v1/reports").with(session(OWNER,"aal1")).contentType(MediaType.APPLICATION_JSON)
                .header("Idempotency-Key", key).content(report + ",\"category\":\"SAFETY_THREAT\"}"))
                .andExpect(status().isNoContent());
        http.perform(post("/v1/reports").with(session(OWNER,"aal1")).contentType(MediaType.APPLICATION_JSON)
                .header("Idempotency-Key", key).content(report + ",\"category\":\"SAFETY_THREAT\",\"reason\":\" \"}"))
                .andExpect(status().isNoContent());
        http.perform(post("/v1/reports").with(session(OWNER,"aal1")).contentType(MediaType.APPLICATION_JSON)
                .header("Idempotency-Key", key).content(report + ",\"category\":\"PHOTO_WITHOUT_PERMISSION\"}"))
                .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("IDEMPOTENCY_MISMATCH"));
        http.perform(get("/v1/moderation/reports/page").with(session(OWNER,"aal1"))).andExpect(status().isOk())
                .andExpect(jsonPath("$.items.length()").value(1))
                .andExpect(jsonPath("$.items[0].category").value("SAFETY_THREAT"))
                .andExpect(jsonPath("$.items[0].reason").value(""))
                .andExpect(jsonPath("$.items[0].urgent").value(true))
                .andExpect(jsonPath("$.items[0].reporterCount").value(1));
        assertThat(jdbc.sql("select report_count from account_action_budgets where account_id=:id")
                .param("id", OWNER).query(Integer.class).single()).isEqualTo(1);
        assertThat(jdbc.sql("select status from rounds where id=:id").param("id", round)
                .query(String.class).single()).isEqualTo("OPEN");
    }

    @Test
    void groupsOpenUserReportsAndReviewsAndResolvesTheirOriginalRowsIndependentlyOfFlags() throws Exception {
        UUID round = jdbc.sql("""
                insert into rounds(owner_id,title,closes_at,text_moderation_at,text_moderation_result)
                values (:author,'Private fixture wording',now()+interval '1 day',now(),'{"version":1,"outcome":"flag"}')
                returning id
                """).param("author", AUTHOR).query(UUID.class).single();
        String modelCase = openOnlyFlag();
        UUID routine = reportFixture(UUID.randomUUID(), OWNER, "OTHER", "Old routine report", 6);
        UUID canonical = reportFixture(round, OWNER, null, "Original reason", 5);
        UUID photo = reportFixture(round, OWNER, "PHOTO_WITHOUT_PERMISSION", "Photo details", 3);
        UUID threat = reportFixture(round, AUTHOR, "SAFETY_THREAT", "Threat details", 2);
        UUID newerUrgent = reportFixture(UUID.randomUUID(), OWNER, "SAFETY_THREAT", "New urgent report", 1);

        http.perform(get("/v1/moderation/reports/page").with(session(OWNER,"aal1"))).andExpect(status().isOk())
                .andExpect(jsonPath("$.items.length()").value(4))
                .andExpect(jsonPath("$.items[0].id").value(canonical.toString()))
                .andExpect(jsonPath("$.items[0].category").value("PHOTO_WITHOUT_PERMISSION"))
                .andExpect(jsonPath("$.items[0].reason").value("Photo details"))
                .andExpect(jsonPath("$.items[0].urgent").value(true))
                .andExpect(jsonPath("$.items[0].reporterCount").value(2))
                .andExpect(jsonPath("$.items[1].id").value(newerUrgent.toString()))
                .andExpect(jsonPath("$.items[2].id").value(routine.toString()))
                .andExpect(jsonPath("$.items[2].urgent").value(false))
                .andExpect(jsonPath("$.items[3].id").value(modelCase));
        http.perform(get("/v1/moderation/reports/{id}/review", canonical).with(session(OWNER,"aal1")))
                .andExpect(status().isOk()).andExpect(jsonPath("$.submissions.length()").value(3))
                .andExpect(jsonPath("$.submissions[0].reason").value("Original reason"))
                .andExpect(jsonPath("$.submissions[0].reporterId").doesNotExist())
                .andExpect(jsonPath("$.submissions[1].reason").value("Photo details"))
                .andExpect(jsonPath("$.submissions[2].category").value("SAFETY_THREAT"))
                .andExpect(jsonPath("$.submissions[2].reason").value("Threat details"));
        assertThat(jdbc.sql("select report_id from report_review_access where surface='review'")
                .query(UUID.class).list()).containsExactlyInAnyOrder(canonical, photo, threat);

        UUID followUp = reportFixture(round, AUTHOR, "SAFETY_THREAT", "New allegation", 0);
        http.perform(patch("/v1/moderation/reports/{id}", canonical).with(session(OWNER,"aal1"))
                .contentType(MediaType.APPLICATION_JSON).content("{\"action\":\"DISMISS\"}"))
                .andExpect(status().isNoContent());
        assertThat(jdbc.sql("select id from reports where resolved_by=:owner and action='DISMISS'")
                .param("owner", OWNER).query(UUID.class).list()).containsExactlyInAnyOrder(canonical, photo, threat);
        http.perform(get("/v1/moderation/reports/{id}/review", photo).with(session(OWNER,"aal1")))
                .andExpect(status().isNotFound());
        http.perform(get("/v1/moderation/reports/{id}/review", modelCase).with(session(OWNER,"aal1")))
                .andExpect(status().isOk()).andExpect(jsonPath("$.source").value("MODEL_FLAG"));

        http.perform(patch("/v1/moderation/reports/{id}", canonical).with(session(OWNER,"aal1"))
                .contentType(MediaType.APPLICATION_JSON).content("{\"action\":\"DISMISS\"}"))
                .andExpect(status().isNotFound());
        http.perform(get("/v1/moderation/reports/page").with(session(OWNER,"aal1"))).andExpect(status().isOk())
                .andExpect(jsonPath("$.items[1].id").value(followUp.toString()))
                .andExpect(jsonPath("$.items[1].urgent").value(true))
                .andExpect(jsonPath("$.items[1].reporterCount").value(1));
        http.perform(get("/v1/moderation/reports/{id}/review", followUp).with(session(OWNER,"aal1")))
                .andExpect(status().isOk()).andExpect(jsonPath("$.submissions.length()").value(1))
                .andExpect(jsonPath("$.submissions[0].reason").value("New allegation"));
    }

    @Test
    void decisionUsesOneReviewedBatchAndRejectsChangedWordingAndOverlappingTabs() throws Exception {
        UUID round = jdbc.sql("""
                insert into rounds(owner_id,title,closes_at) values(:owner,'First wording',now()+interval '1 day') returning id
                """).param("owner",AUTHOR).query(UUID.class).single();
        UUID anchor=reportFixture(round,OWNER,"OTHER","First report",2);
        String url="/v1/moderation/reports/"+anchor;
        var reviewer=session(OWNER,"aal1");
        var first=json.readTree(http.perform(get(url+"/review").with(reviewer)).andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString()).get("reviewBatchId").asString();
        jdbc.sql("update rounds set title='Changed wording' where id=:id").param("id",round).update();
        http.perform(patch(url).with(reviewer).contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(java.util.Map.of("action","DISMISS","reviewBatchId",first))))
                .andExpect(status().isConflict());
        var current=json.readTree(http.perform(get(url+"/review").with(reviewer)).andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString()).get("reviewBatchId").asString();
        UUID later=reportFixture(round,AUTHOR,"SAFETY_THREAT","New report",1);
        http.perform(get(url+"/review").with(reviewer)).andExpect(status().isOk())
                .andExpect(jsonPath("$.submissions.length()").value(2));
        http.perform(patch(url).with(reviewer).contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(java.util.Map.of("action","DISMISS","reviewBatchId",current))))
                .andExpect(status().isNoContent());
        assertThat(jdbc.sql("select id from reports where resolved_at is null").query(UUID.class).list()).containsExactly(later);
        assertThat(jdbc.sql("select count(*) from review_events").query(Integer.class).single()).isEqualTo(1);
    }

    @Test
    void warningsArePrivateAndReopeningWithdrawsTheNotice() throws Exception {
        UUID round = jdbc.sql("""
                insert into rounds(owner_id,title,closes_at) values(:owner,'Wording',now()+interval '1 day') returning id
                """).param("owner",AUTHOR).query(UUID.class).single();
        var report=reportFixture(round,OWNER,"OTHER","Private report",1);
        var owner=access("owner@example.test","moderation-fixture");
        String path="/moderation-console/cases/"+report;
        var form=http.perform(get(path).with(owner)).andExpect(status().isOk()).andReturn().getResponse();
        var cookie=form.getCookie("__Host-moderation-csrf");
        String token=java.util.regex.Pattern.compile("name=\"_csrf\" value=\"([^\"]+)\"")
                .matcher(form.getContentAsString()).results().findFirst().orElseThrow().group(1);
        String batch=java.util.regex.Pattern.compile("name=\"reviewBatchId\" value=\"([^\"]+)\"")
                .matcher(form.getContentAsString()).results().findFirst().orElseThrow().group(1);
        http.perform(post(path+"/resolve").with(owner).cookie(cookie).param("_csrf",token)
                .param("decision","WARN").param("reviewBatchId",batch).param("rationale","CONSENT")
                .param("confirmRemoval","true").param("policyReason","Ask first").param("note","Private note"))
                .andExpect(status().isSeeOther());
        String warnings="/v1/me/moderation-warnings";
        http.perform(get(warnings).with(session(OWNER,"aal1"))).andExpect(jsonPath("$").isEmpty());
        http.perform(get(warnings).with(session(AUTHOR,"aal1"))).andExpect(status().isOk())
                .andExpect(jsonPath("$[0].message").value("Ask first"))
                .andExpect(content().string(not(containsString("Private"))));
        UUID event=jdbc.sql("select id from review_events").query(UUID.class).single();
        String correct="/moderation-console/history/"+event+"/correct";
        http.perform(post(correct).with(owner).param("reason","Recheck").param("confirm","true"))
                .andExpect(status().isForbidden());
        http.perform(post(correct).with(owner).cookie(cookie).param("_csrf",token)
                .param("reason","Recheck").param("confirm","true")).andExpect(status().isSeeOther());
        http.perform(get(warnings).with(session(AUTHOR,"aal1"))).andExpect(jsonPath("$").isEmpty());
        http.perform(get("/moderation-console").with(owner).param("source","FOLLOW_UP"))
                .andExpect(content().string(containsString(path)));
    }

    @Test
    void largeCasesShowAnAuditedBatchAndKeepOverflowInTheQueue() throws Exception {
        UUID round = UUID.randomUUID();
        UUID anchor = reportFixture(round, OWNER, "OTHER", "Oldest report", 3);
        jdbc.sql("""
                insert into reports(reporter_id, target_type, target_id, reason, category, created_at)
                select :reporter, 'ROUND', :target, 'Older routine submission ' || n, 'OTHER', now() - interval '1 day'
                from generate_series(1,100) as fixture(n)
                """).param("target", round).param("reporter", AUTHOR).update();
        UUID urgent = reportFixture(round, AUTHOR, "SAFETY_THREAT", "Newest urgent report", 0);

        http.perform(get("/v1/moderation/reports/{id}/review", anchor).with(session(OWNER,"aal1")))
                .andExpect(status().isOk()).andExpect(jsonPath("$.submissions.length()").value(100))
                .andExpect(jsonPath("$.submissions[0].reason").value("Oldest report"))
                .andExpect(jsonPath("$.submissions[99].reason").value("Newest urgent report"))
                .andExpect(jsonPath("$.moreSubmissions").value(true));
        var reviewed = jdbc.sql("select report_id from report_review_access where surface='review'").query(UUID.class).list();
        assertThat(reviewed).hasSize(100).contains(anchor, urgent);

        http.perform(patch("/v1/moderation/reports/{id}", anchor).with(session(OWNER,"aal1"))
                .contentType(MediaType.APPLICATION_JSON).content("{\"action\":\"DISMISS\"}"))
                .andExpect(status().isNoContent());
        var queue = http.perform(get("/v1/moderation/reports/page").with(session(OWNER,"aal1")))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items.length()").value(1))
                .andExpect(jsonPath("$.items[0].urgent").value(false)).andReturn().getResponse().getContentAsString();
        String followUp = json.readTree(queue).at("/items/0/id").asString();
        http.perform(get("/v1/moderation/reports/{id}/review", followUp).with(session(OWNER,"aal1")))
                .andExpect(status().isOk()).andExpect(jsonPath("$.submissions.length()").value(2))
                .andExpect(jsonPath("$.moreSubmissions").value(false));
    }

    @Test
    void urgentQueueCursorContinuesAcrossTiesAndIntoEarlierRoutineReports() throws Exception {
        UUID routine = reportFixture(UUID.randomUUID(), OWNER, "OTHER", "Old routine report", 6);
        jdbc.sql("""
                insert into reports(reporter_id, target_type, target_id, reason, category, created_at)
                select :reporter, 'ROUND', gen_random_uuid(), 'Synthetic urgency', 'SAFETY_THREAT', now()
                from generate_series(1,101)
                """).param("reporter", OWNER).update();
        var first = http.perform(get("/v1/moderation/reports/page").with(session(OWNER,"aal1")))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items.length()").value(100))
                .andExpect(jsonPath("$.items[99].urgent").value(true)).andReturn().getResponse().getContentAsString();
        var page = json.readTree(first);
        String anchorId = page.at("/items/99/id").asString();
        http.perform(patch("/v1/moderation/reports/{id}", anchorId).with(session(OWNER,"aal1"))
                .contentType(MediaType.APPLICATION_JSON).content("{\"action\":\"DISMISS\"}"))
                .andExpect(status().isNoContent());
        var second = http.perform(get("/v1/moderation/reports/page").with(session(OWNER,"aal1"))
                .param("cursor", page.get("nextCursor").asString()))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items.length()").value(2))
                .andExpect(jsonPath("$.items[0].urgent").value(true))
                .andExpect(jsonPath("$.items[1].id").value(routine.toString()))
                .andReturn().getResponse().getContentAsString();
        assertThat(anchorId).isLessThan(json.readTree(second).at("/items/0/id").asString());
    }

    private UUID reportFixture(UUID target, UUID reporter, String category, String reason, int daysAgo) {
        return jdbc.sql("""
                insert into reports(reporter_id, target_type, target_id, reason, category, created_at)
                values (:reporter, 'ROUND', :target, :reason, :category, now() - :days * interval '1 day') returning id
                """).param("reporter", reporter).param("target", target).param("reason", reason)
                .param("category", category).param("days", daysAgo).query(UUID.class).single();
    }

    @Test
    void changedAvatarCannotBeRemovedUsingAnOldCaseAndRemovingPhotoKeepsAccountActive() throws Exception {
        var first = avatarOrRound("AVATAR");
        var second = avatarOrRound("AVATAR");
        jdbc.sql("update accounts set avatar_id=:asset where id=:author").param("asset",first).param("author",AUTHOR).update();
        var caseId = openOnlyFlag();
        jdbc.sql("update accounts set avatar_id=:asset where id=:author").param("asset",second).param("author",AUTHOR).update();
        http.perform(patch("/v1/moderation/reports/{id}",caseId).with(session(OWNER,"aal1")).contentType(MediaType.APPLICATION_JSON)
                .content("{\"action\":\"REMOVE\"}")).andExpect(status().isNotFound());
        http.perform(patch("/v1/moderation/reports/{id}",openOnlyFlag()).with(session(OWNER,"aal1"))
                .contentType(MediaType.APPLICATION_JSON).content("{\"action\":\"REMOVE\"}")).andExpect(status().isNoContent());
        assertThat(jdbc.sql("select avatar_id is null and suspended_at is null from accounts where id=:id")
                .param("id",AUTHOR).query(Boolean.class).single()).isTrue();
        assertThat(jdbc.sql("select not ready from media_assets where id=:id").param("id",second).query(Boolean.class).single()).isTrue();
    }

    @Test
    void editingAFlaggedTemplateInvalidatesAnOpenCase() throws Exception {
        var template = jdbc.sql("""
                insert into templates(owner_id,name,visibility,public_token,text_moderation_at,text_moderation_result)
                values (:author,'First revision','PUBLIC',gen_random_uuid()::text,now(),'{"version":1,"outcome":"flag"}')
                returning id
                """).param("author", AUTHOR).query(UUID.class).single();
        var report = openOnlyFlag();
        jdbc.sql("update templates set name='Edited', text_moderation_at=clock_timestamp() where id=:id")
                .param("id", template).update();
        http.perform(get("/v1/moderation/reports/{id}/review", report).with(session(OWNER,"aal1")))
                .andExpect(status().isNotFound());
        http.perform(patch("/v1/moderation/reports/{id}", report).with(session(OWNER,"aal1")).contentType(MediaType.APPLICATION_JSON)
                .content("{\"action\":\"REMOVE\"}")).andExpect(status().isNotFound());
        assertThat(jdbc.sql("select visibility from templates where id=:id").param("id",template)
                .query(String.class).single()).isEqualTo("PUBLIC");
    }

    private String openOnlyFlag() throws Exception {
        var response = http.perform(get("/v1/moderation/flags").with(session(OWNER,"aal1")))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        String id = json.readTree(response).at("/items/0/id").asString();
        var opened = http.perform(post("/v1/moderation/flags/{id}/review",id).with(session(OWNER,"aal1")))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        return json.readTree(opened).get("id").asString();
    }

    private UUID avatarOrRound(String kind) {
        return jdbc.sql("""
                insert into media_assets(id,owner_id,kind,moderation_result)
                values(gen_random_uuid(),:owner,:kind,'{"version":1,"variants":{"main":{"singGuard":"gore"}}}') returning id
                """).param("owner",AUTHOR).param("kind",kind).query(UUID.class).single();
    }

    private static RequestPostProcessor session(UUID id, String aal) {
        return jwt().jwt(j -> j.subject(id.toString()).claim("sid",id.toString()).claim("aal",aal)
                .claim("email",id+"@example.test").claim("session_end",Instant.now().plusSeconds(3600).toString()));
    }
}
