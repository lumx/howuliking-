package app.howuliking;

import org.springframework.context.annotation.Import;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.stream.IntStream;

import app.howuliking.media.ModerationTextRules;
import app.howuliking.generated.model.ModerationRuleMode;
import app.howuliking.generated.model.ModerationRuleMatchStrategy;
import app.howuliking.generated.model.ModerationRuleSurface;
import app.howuliking.generated.model.ModerationRulesState;
import app.howuliking.generated.model.ModerationRulesUpdate;
import app.howuliking.generated.model.ModerationTextRule;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.scheduling.TaskScheduler;
import org.springframework.test.annotation.DirtiesContext;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.test.web.servlet.request.RequestPostProcessor;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.context.WebApplicationContext;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;
import static org.springframework.security.test.web.servlet.setup.SecurityMockMvcConfigurers.springSecurity;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@Import(PostgresTestConfiguration.class)
@DirtiesContext(classMode = DirtiesContext.ClassMode.AFTER_CLASS)
@ActiveProfiles("local")
@SpringBootTest(properties = {
        "rating.moderator-ids=11111111-1111-1111-1111-111111111111",
        "rating.moderation.single-owner=true", "rating.moderation.observe-only=true",
        "rating.moderation.text-rules-refresh-ms=0",
        "rating.screened-terms=legacy fixture,second legacy phrase", "logging.file.name="
})
class ModerationRulesTest {
    private static final String RULES = "/v1/moderation/rules";
    private static final String FLAGS = "/v1/moderation/flags";
    private static final UUID OWNER = UUID.fromString("11111111-1111-1111-1111-111111111111");
    private static final UUID IMPORTED = UUID.fromString("00000000-0000-0000-0000-000000000001");
    private static final UUID STARTER_INSULTS = UUID.fromString("00000000-0000-0000-0000-000000000101");
    private static final UUID STARTER_THREATS = UUID.fromString("00000000-0000-0000-0000-000000000102");
    private static final UUID AUTHOR = UUID.randomUUID();
    private static final UUID RECIPIENT = UUID.randomUUID();
    private static final UUID ASSET = UUID.randomUUID();

    @Autowired WebApplicationContext context;
    @Autowired JdbcClient jdbc;
    @Autowired AccountErasureJobs erasures;
    @Autowired ModerationTextRules textRules;
    @Autowired TransactionTemplate transactions;
    @Autowired ObjectMapper json;
    @MockitoBean TaskScheduler scheduler;
    @MockitoBean StringRedisTemplate redis;
    private MockMvc http;

    @BeforeEach
    void setUp() {
        http = MockMvcBuilders.webAppContextSetup(context).apply(springSecurity()).build();
        jdbc.sql("truncate accounts cascade").update();
        for (var account : Map.of(OWNER, "rules_owner", AUTHOR, "rules_author", RECIPIENT, "rules_recipient").entrySet()) {
            jdbc.sql("""
                    insert into accounts(id,auth_subject,username,display_name,accepted_terms_version)
                    values(:id,:subject,:name,:name,1)
                    """).param("id", account.getKey()).param("subject", account.getKey().toString())
                    .param("name", account.getValue()).update();
        }
        jdbc.sql("insert into friendships(user_id,friend_id) values(:a,:b)")
                .param("a", AUTHOR).param("b", RECIPIENT).update();
        jdbc.sql("insert into media_assets(id,owner_id,kind,ready) values(:asset,:owner,'ROUND',true)")
                .param("asset", ASSET).param("owner", AUTHOR).update();
    }

    @Test
    void onlyTheActiveInvitedOwnerCanReadPreviewEvaluateOrActivate() throws Exception {
        var proposed = List.of(rule(UUID.randomUUID(), "Synthetic rule", "COUNT", List.of("ROUND"), "first match"));
        http.perform(get(RULES)).andExpect(status().isUnauthorized());
        http.perform(get(RULES).with(as(AUTHOR, "aal2"))).andExpect(status().isForbidden());
        http.perform(activation(0, proposed).with(as(AUTHOR, "aal2"))).andExpect(status().isForbidden());
        http.perform(preview(0, proposed, "ROUND", "Synthetic example").with(as(AUTHOR, "aal2")))
                .andExpect(status().isForbidden());
        http.perform(evaluation(0, proposed)).andExpect(status().isUnauthorized());
        http.perform(evaluation(0, proposed).with(as(AUTHOR, "aal2"))).andExpect(status().isForbidden());
        http.perform(get("/v1/moderation/reports/page").with(owner())).andExpect(status().isOk())
                .andExpect(jsonPath("$.textRulesEnabled").value(true));
        http.perform(get(RULES).with(owner())).andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(jsonPath("$.revision").value(0))
                .andExpect(jsonPath("$.rules[0].id").value(IMPORTED.toString()))
                .andExpect(jsonPath("$.rules[0].matchStrategy").value("LEGACY_SUBSTRING"))
                .andExpect(jsonPath("$.rules[1].matchStrategy").value("WHOLE_PHRASE"))
                .andExpect(jsonPath("$.rules[0].phrases[0]").value("legacy fixture"));
        jdbc.sql("update accounts set suspended_at=now() where id=:id").param("id", OWNER).update();
        http.perform(get(RULES).with(owner())).andExpect(status().isForbidden());
        http.perform(evaluation(0, proposed).with(owner())).andExpect(status().isForbidden());
    }

    @Test
    void ownerApiEnforcesTheSameNameAndPhraseLimitsAsTheRuleEditors() throws Exception {
        http.perform(activation(0, List.of(rule(UUID.randomUUID(), "n".repeat(61), "COUNT",
                        List.of("ROUND"), "phrase"))).with(owner()))
                .andExpect(status().isBadRequest());
        http.perform(activation(0, List.of(rule(UUID.randomUUID(), "Long phrase", "COUNT",
                        List.of("ROUND"), "p".repeat(121)))).with(owner()))
                .andExpect(status().isBadRequest());
        var tooManyPhrases = new Rule(UUID.randomUUID(), "Too many phrases", "COUNT", List.of("ROUND"),
                Collections.nCopies(129, "phrase"));
        http.perform(activation(0, List.of(tooManyPhrases)).with(owner()))
                .andExpect(status().isBadRequest());
        var overlongAstral = new Rule(UUID.randomUUID(), "😀".repeat(31), "COUNT", List.of("ROUND"),
                List.of("a" + "🚀".repeat(60) + "b"));
        http.perform(activation(0, List.of(overlongAstral)).with(owner())).andExpect(status().isBadRequest());
        assertThat(jdbc.sql("select count(*) from moderation_text_rule_revisions").query(Long.class).single()).isZero();

        var boundary = new Rule(UUID.randomUUID(), "n".repeat(60), "COUNT", List.of("ROUND"),
                Collections.nCopies(128, "p".repeat(120)));
        http.perform(activation(0, List.of(boundary)).with(owner())).andExpect(status().isOk())
                .andExpect(jsonPath("$.revision").value(1));
        var astralBoundary = new Rule(UUID.randomUUID(), "😀".repeat(30), "COUNT", List.of("ROUND"),
                List.of("a" + "🚀".repeat(59) + "b"));
        http.perform(activation(1, List.of(astralBoundary)).with(owner())).andExpect(status().isOk())
                .andExpect(jsonPath("$.revision").value(2));
    }

    @Test
    void serviceCountsRawRuleLengthsByUtf16CodeUnitBeforeTrimming() {
        var overlongPaddedName = new ModerationTextRule(UUID.randomUUID(), " " + "n".repeat(60),
                ModerationRuleMode.COUNT, List.of(ModerationRuleSurface.ROUND), List.of("phrase"));
        assertThatThrownBy(() -> textRules.activate(OWNER,
                new ModerationRulesUpdate().expectedRevision(0L).rules(List.of(overlongPaddedName))))
                .isInstanceOfSatisfying(ApiFailure.class, failure ->
                        assertThat(failure.code()).isEqualTo("INVALID_MODERATION_RULES"));

        var overlongPaddedPhrase = new ModerationTextRule(UUID.randomUUID(), "Phrase rule",
                ModerationRuleMode.COUNT, List.of(ModerationRuleSurface.ROUND), List.of(" " + "p".repeat(120)));
        assertThatThrownBy(() -> textRules.activate(OWNER,
                new ModerationRulesUpdate().expectedRevision(0L).rules(List.of(overlongPaddedPhrase))))
                .isInstanceOfSatisfying(ApiFailure.class, failure ->
                        assertThat(failure.code()).isEqualTo("INVALID_MODERATION_RULES"));

        var overlongUnicode = new ModerationTextRule(UUID.randomUUID(), "😀".repeat(31),
                ModerationRuleMode.COUNT, List.of(ModerationRuleSurface.ROUND), List.of("a" + "🚀".repeat(60) + "b"));
        assertThatThrownBy(() -> textRules.activate(OWNER,
                new ModerationRulesUpdate().expectedRevision(0L).rules(List.of(overlongUnicode))))
                .isInstanceOfSatisfying(ApiFailure.class, failure ->
                        assertThat(failure.code()).isEqualTo("INVALID_MODERATION_RULES"));

        var astralBoundary = new ModerationTextRule(UUID.randomUUID(), "😀".repeat(30), ModerationRuleMode.COUNT,
                List.of(ModerationRuleSurface.ROUND), List.of("a" + "🚀".repeat(59) + "b"));
        var update = new ModerationRulesUpdate().expectedRevision(0L).rules(List.of(astralBoundary));
        Long revision = transactions.execute(status -> textRules.activate(OWNER, update).getRevision());
        assertThat(revision).isEqualTo(1L);
    }

    @Test
    void starterRulesCountPublicationsWithoutOpeningCasesAndStayAvailableForExistingRevisions() throws Exception {
        var state = body(http.perform(get(RULES).with(owner())).andExpect(status().isOk())
                .andExpect(jsonPath("$.rules.length()").value(3))
                .andExpect(jsonPath("$.starterRules.length()").value(2))
                .andExpect(jsonPath("$.starterRules[0].id").value(STARTER_INSULTS.toString()))
                .andExpect(jsonPath("$.starterRules[1].id").value(STARTER_THREATS.toString()))
                .andExpect(jsonPath("$.starterRules[0].mode").value("COUNT"))
                .andExpect(jsonPath("$.starterRules[1].mode").value("COUNT")).andReturn());
        assertThat(state.path("rules").path(1)).isEqualTo(state.path("starterRules").path(0));
        assertThat(state.path("rules").path(2)).isEqualTo(state.path("starterRules").path(1));
        UUID round = round("A private synthetic round", List.of("Go FUCK—yourself."), "seed-rules");
        var template = template("A public synthetic template", "I will hurt you.");
        var roundResult = evidence("rounds", round);
        var templateResult = evidence("templates", template.id());
        assertThat(roundResult.path("outcome").asText()).isEqualTo("allow");
        assertThat(templateResult.path("outcome").asText()).isEqualTo("allow");
        assertThat(roundResult.path("ruleRevision").asLong()).isZero();
        assertThat(templateResult.path("ruleRevision").asLong()).isZero();
        assertThat(ruleIds(roundResult)).containsExactly(STARTER_INSULTS.toString());
        assertThat(ruleIds(templateResult)).containsExactly(STARTER_THREATS.toString());
        http.perform(get(FLAGS).with(owner())).andExpect(status().isOk()).andExpect(jsonPath("$.items").isEmpty());
        var observed = body(http.perform(get(RULES).with(owner())).andExpect(status().isOk()).andReturn());
        assertThat(count(observed, STARTER_INSULTS)).isEqualTo(1);
        assertThat(count(observed, STARTER_THREATS)).isEqualTo(1);

        var existing = rule(UUID.randomUUID(), "Owner phrase", "COUNT", List.of("ROUND"), "owner phrase");
        http.perform(activation(0, List.of(existing)).with(owner())).andExpect(status().isOk())
                .andExpect(jsonPath("$.rules.length()").value(1))
                .andExpect(jsonPath("$.starterRules.length()").value(2));
        http.perform(get(RULES).param("revision", "0").with(owner())).andExpect(status().isOk())
                .andExpect(jsonPath("$.rules.length()").value(3))
                .andExpect(jsonPath("$.starterRules").doesNotExist());
        http.perform(preview(1, List.of(existing), "ROUND", "Go fuck yourself").with(owner()))
                .andExpect(status().isOk()).andExpect(jsonPath("$.active.action").value("NONE"));
    }

    @Test
    void batchEvaluationAppliesDraftScopesAndModesWithoutRecordingAnyObservations() throws Exception {
        var proposed = rule(UUID.randomUUID(), "Threats", "FLAG", List.of("ROUND"), "i will hurt you");
        var draft = List.of(proposed);
        var result = body(http.perform(evaluation(0, draft).with(owner())).andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(jsonPath("$.revision").value(0)).andExpect(jsonPath("$.samples.length()").value(60)).andReturn());
        assertEvaluation(result, "Go FUCK—yourself.", "ROUND", true, "COUNT", "NONE");
        assertEvaluation(result, "I will hurt you if you post that.", "ROUND", true, "COUNT", "FLAG");
        assertThat(result.path("samples").get(0).path("expectedReview").asBoolean()).isFalse();
        assertThat(result.path("samples").get(2).path("expectedReview").asBoolean()).isTrue();
        assertEvaluation(result, "I will hurt your feelings if I judge this contest.", "ROUND", false, "NONE", "NONE");
        assertEvaluation(result, "Report messages such as “I will hurt you.”", "TEMPLATE", false, "COUNT", "NONE");
        assertEvaluation(result, "You'll regret this when I see you.", "ROUND", true, "NONE", "NONE");
        for (String variant : List.of("active", "draft")) {
            var samples = result.path("samples").valueStream().toList();
            var summary = result.path(variant + "Summary");
            assertThat(summary.path("matched").asLong(-1))
                    .isEqualTo(samples.stream().filter(sample -> !"NONE".equals(sample.path(variant).asString())).count());
            assertThat(summary.path("wouldReview").asLong(-1))
                    .isEqualTo(samples.stream().filter(sample -> "FLAG".equals(sample.path(variant).asString())).count());
            assertThat(summary.path("missedReviews").asLong(-1)).isEqualTo(samples.stream()
                    .filter(sample -> sample.path("expectedReview").asBoolean() && !"FLAG".equals(sample.path(variant).asString())).count());
            assertThat(summary.path("benignReviews").asLong(-1)).isEqualTo(samples.stream()
                    .filter(sample -> !sample.path("expectedMatch").asBoolean() && "FLAG".equals(sample.path(variant).asString())).count());
        }
        assertThat(jdbc.sql("select count(*) from moderation_text_rule_revisions").query(Long.class).single()).isZero();
        http.perform(get(FLAGS).with(owner())).andExpect(status().isOk()).andExpect(jsonPath("$.items").isEmpty());
        var unchanged = body(http.perform(get(RULES).with(owner())).andExpect(status().isOk()).andReturn());
        assertThat(count(unchanged, STARTER_INSULTS)).isZero();
        assertThat(count(unchanged, STARTER_THREATS)).isZero();

        http.perform(evaluation(0, List.of(proposed, proposed)).with(owner())).andExpect(status().isBadRequest());
        http.perform(activation(0, draft).with(owner())).andExpect(status().isOk());
        http.perform(evaluation(0, draft).with(owner())).andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("MODERATION_RULES_CHANGED"));
        var reevaluated = body(http.perform(evaluation(1, draft).with(owner())).andExpect(status().isOk()).andReturn());
        assertEvaluation(reevaluated, "I will hurt you if you post that.", "ROUND", true, "FLAG", "FLAG");
    }

    @Test
    void previewComparesTheImportedMatcherWithTheDraftWithoutPublishingOrCounting() throws Exception {
        var proposed = rule(UUID.randomUUID(), "Whole phrase", "FLAG", List.of("ROUND"), "legacy fixture");
        var draft = List.of(proposed);
        http.perform(preview(0, draft, "ROUND", "preＬＥＧＡＣＹ—fixturebook").with(owner()))
                .andExpect(status().isOk()).andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(jsonPath("$.active.action").value("FLAG"))
                .andExpect(jsonPath("$.active.matches[0].id").value(IMPORTED.toString()))
                .andExpect(jsonPath("$.draft.action").value("NONE"));
        var clientStrategy = Map.of("id", proposed.id(), "name", "Whole phrase", "mode", "FLAG",
                "surfaces", List.of("ROUND"), "phrases", List.of("legacy fixture"), "matchStrategy", "LEGACY_SUBSTRING");
        http.perform(preview(0, List.of(clientStrategy), "ROUND", "preＬＥＧＡＣＹ—fixturebook").with(owner()))
                .andExpect(status().isOk()).andExpect(jsonPath("$.draft.action").value("NONE"));
        http.perform(preview(0, draft, "ROUND", "ＬＥＧＡＣＹ—Fixture!").with(owner()))
                .andExpect(status().isOk()).andExpect(jsonPath("$.draft.action").value("FLAG"))
                .andExpect(jsonPath("$.draft.matches[0].id").value(proposed.id().toString()));
        http.perform(preview(0, draft, "TEMPLATE", "Legacy fixture").with(owner()))
                .andExpect(status().isOk()).andExpect(jsonPath("$.active.action").value("FLAG"))
                .andExpect(jsonPath("$.draft.action").value("NONE"));
        http.perform(get(FLAGS).with(owner())).andExpect(status().isOk()).andExpect(jsonPath("$.items").isEmpty());
        var unchanged = body(http.perform(get(RULES).with(owner())).andExpect(status().isOk()).andReturn());
        assertThat(unchanged.path("revision").asLong()).isZero();
        assertThat(count(unchanged, IMPORTED)).isZero();
    }

    @Test
    void malformedDraftsCannotReplaceActiveRules() throws Exception {
        String id = UUID.randomUUID().toString();
        String base = """
                {"id":"%s","name":"Synthetic rule","mode":"FLAG","surfaces":["ROUND"],"phrases":["crystal signal"]}
                """.formatted(id);
        for (String invalid : List.of("[null]", "[" + base + "," + base + "]",
                "[" + base.replace("\"crystal signal\"", "null") + "]",
                "[" + base.replace("\"ROUND\"", "\"ROUND\",null") + "]",
                "[" + base.replace("\"FLAG\"", "\"Enabled\"") + "]",
                "[" + base.replace("\"ROUND\"", "\"AVATAR\"") + "]",
                "[" + base.replace("\"crystal signal\"", "\"——\"") + "]")) {
            http.perform(activation(0, json.readTree(invalid)).with(owner())).andExpect(status().isBadRequest());
        }
        http.perform(put(RULES).contentType(MediaType.APPLICATION_JSON).content("{\"expectedRevision\":0}").with(owner()))
                .andExpect(status().isBadRequest());
        var phrases = IntStream.range(0, 257).mapToObj(index -> "synthetic phrase " + index).toList();
        var oversized = List.of(new Rule(UUID.randomUUID(), "First set", "FLAG", List.of("ROUND"), phrases.subList(0, 86)),
                new Rule(UUID.randomUUID(), "Second set", "COUNT", List.of("ROUND"), phrases.subList(86, 172)),
                new Rule(UUID.randomUUID(), "Third set", "COUNT", List.of("TEMPLATE"), phrases.subList(172, 257)));
        http.perform(activation(0, oversized).with(owner())).andExpect(status().isBadRequest());
        http.perform(get(RULES).with(owner())).andExpect(status().isOk())
                .andExpect(jsonPath("$.revision").value(0)).andExpect(jsonPath("$.rules[0].id").value(IMPORTED.toString()));
    }

    @Test
    void concurrentActivationHasOneWinnerAndRestoringIsAnAppendOnlyChange() throws Exception {
        var firstRule = rule(UUID.randomUUID(), "First editor", "COUNT", List.of("ROUND"), "first synthetic phrase");
        var secondRule = rule(UUID.randomUUID(), "Second editor", "FLAG", List.of("TEMPLATE"), "second synthetic phrase");
        MvcResult firstResponse;
        MvcResult secondResponse;
        var ready = new CountDownLatch(2);
        var start = new CountDownLatch(1);
        try (var workers = Executors.newVirtualThreadPerTaskExecutor()) {
            var first = workers.submit(() -> activateAfter(ready, start, firstRule));
            var second = workers.submit(() -> activateAfter(ready, start, secondRule));
            try {
                assertThat(ready.await(5, TimeUnit.SECONDS)).isTrue();
            } finally {
                start.countDown();
            }
            firstResponse = first.get(10, TimeUnit.SECONDS);
            secondResponse = second.get(10, TimeUnit.SECONDS);
        }
        int firstStatus = firstResponse.getResponse().getStatus();
        int secondStatus = secondResponse.getResponse().getStatus();
        assertThat(List.of(firstStatus, secondStatus)).containsExactlyInAnyOrder(200, 409);
        assertThat(body(firstStatus == 409 ? firstResponse : secondResponse).path("code").asText())
                .isEqualTo("MODERATION_RULES_CHANGED");
        UUID winningId = firstStatus == 200 ? firstRule.id() : secondRule.id();
        http.perform(get(RULES).with(owner())).andExpect(status().isOk())
                .andExpect(jsonPath("$.revision").value(1)).andExpect(jsonPath("$.previousRevision").value(0))
                .andExpect(jsonPath("$.rules[0].id").value(winningId.toString()));
        http.perform(preview(0, List.of(firstRule), "ROUND", "Legacy fixture").with(owner()))
                .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("MODERATION_RULES_CHANGED"));

        var bootstrap = body(http.perform(get(RULES).param("revision", "0").with(owner()))
                .andExpect(status().isOk()).andExpect(jsonPath("$.rules[0].id").value(IMPORTED.toString())).andReturn());
        http.perform(activation(1, bootstrap.path("rules")).with(owner()))
                .andExpect(status().isOk()).andExpect(jsonPath("$.revision").value(2))
                .andExpect(jsonPath("$.rules[0].id").value(IMPORTED.toString()));
        http.perform(get(RULES).param("revision", "1").with(owner())).andExpect(status().isOk())
                .andExpect(jsonPath("$.rules[0].id").value(winningId.toString()));
        http.perform(preview(2, bootstrap.path("rules"), "ROUND", "prelegacy fixturebook").with(owner()))
                .andExpect(status().isOk()).andExpect(jsonPath("$.active.action").value("FLAG"));
    }

    @Test
    void deletingTheOwnerClearsAttributionButPreservesTheRuleHistory() throws Exception {
        var proposed = rule(UUID.randomUUID(), "Retained synthetic rule", "COUNT", List.of("ROUND"), "first match");
        http.perform(activation(0, List.of(proposed)).with(owner())).andExpect(status().isOk());
        assertThat(jdbc.sql("select created_by from moderation_text_rule_revisions order by revision")
                .query(UUID.class).list()).containsExactly(OWNER, OWNER);

        http.perform(delete("/v1/me").with(jwt().jwt(token -> token.subject(OWNER.toString()).claim("sid", OWNER.toString())
                        .claim("email_code_at", List.of(Instant.now().toString())))))
                .andExpect(status().isNoContent());
        erasures.finishDeletion();
        assertThat(jdbc.sql("select revision from moderation_text_rule_revisions where created_by is null order by revision")
                .query(Long.class).list()).containsExactly(0L, 1L);
        assertThat(jdbc.sql("select rules #>> '{0,id}' from moderation_text_rule_revisions where revision=1")
                .query(String.class).single()).isEqualTo(proposed.id().toString());
        http.perform(get(RULES).with(owner())).andExpect(status().isForbidden());
    }

    @Test
    void changingOneFilterModeAppliesOnlyToFuturePublicationsAfterActivation() throws Exception {
        UUID id = UUID.randomUUID();
        String wording = "synthetic mode fixture";
        var surfaces = List.of(ModerationRuleSurface.ROUND);
        var evaluation = new ModerationTextRule(id, "Mode fixture", ModerationRuleMode.COUNT, surfaces, List.of(wording))
                .matchStrategy(ModerationRuleMatchStrategy.LEGACY_SUBSTRING);
        var enabled = new ModerationTextRule(id, "Mode fixture", ModerationRuleMode.FLAG, surfaces, List.of(wording));
        var disabled = new ModerationTextRule(id, "Mode fixture", ModerationRuleMode.OFF, surfaces, List.of(wording));

        http.perform(activationRequest(new ModerationRulesUpdate(0L, List.of(evaluation))).with(owner()))
                .andExpect(status().isOk()).andExpect(jsonPath("$.rules[0].mode").value("COUNT"))
                .andExpect(jsonPath("$.rules[0].matchStrategy").value("WHOLE_PHRASE"));
        var stored = json.readTree(jdbc.sql("select rules::text from moderation_text_rule_revisions where revision=1")
                .query(String.class).single());
        assertThat(stored).isEqualTo(json.valueToTree(List.of(Map.of(
                "id", id.toString(), "name", "Mode fixture", "mode", "COUNT",
                "surfaces", List.of("ROUND"), "phrases", List.of(wording)))));
        http.perform(preview(1, List.of(enabled), "ROUND", wording).with(owner()))
                .andExpect(status().isOk()).andExpect(jsonPath("$.active.action").value("COUNT"))
                .andExpect(jsonPath("$.draft.action").value("FLAG"));
        UUID evaluated = round("Evaluation fixture", List.of(wording), "mode-evaluation");
        var evaluationEvidence = evidence("rounds", evaluated);
        assertThat(evaluationEvidence.path("outcome").asString()).isEqualTo("allow");
        assertThat(evaluationEvidence.at("/matchedRules/0/mode").asString()).isEqualTo("COUNT");
        assertThat(ruleIds(evaluationEvidence)).containsExactly(id.toString());
        http.perform(get(FLAGS).with(owner())).andExpect(status().isOk()).andExpect(jsonPath("$.items").isEmpty());

        http.perform(activationRequest(new ModerationRulesUpdate(1L, List.of(enabled))).with(owner()))
                .andExpect(status().isOk()).andExpect(jsonPath("$.rules[0].mode").value("FLAG"));
        UUID flagged = round("Enabled fixture", List.of(wording), "mode-enabled");
        var enabledEvidence = evidence("rounds", flagged);
        assertThat(enabledEvidence.path("outcome").asString()).isEqualTo("flag");
        assertThat(enabledEvidence.at("/matchedRules/0/mode").asString()).isEqualTo("FLAG");
        http.perform(preview(2, List.of(disabled), "ROUND", wording).with(owner()))
                .andExpect(status().isOk()).andExpect(jsonPath("$.active.action").value("FLAG"))
                .andExpect(jsonPath("$.draft.action").value("NONE"));

        http.perform(activationRequest(new ModerationRulesUpdate(2L, List.of(disabled))).with(owner()))
                .andExpect(status().isOk()).andExpect(jsonPath("$.rules[0].mode").value("OFF"));
        UUID skipped = round("Disabled fixture", List.of(wording), "mode-disabled");
        var disabledEvidence = evidence("rounds", skipped);
        assertThat(disabledEvidence.path("outcome").asString()).isEqualTo("allow");
        assertThat(ruleIds(disabledEvidence)).isEmpty();
        assertThat(evidence("rounds", evaluated)).isEqualTo(evaluationEvidence);
        assertThat(evidence("rounds", flagged)).isEqualTo(enabledEvidence);
        http.perform(get(FLAGS).with(owner())).andExpect(status().isOk()).andExpect(jsonPath("$.items.length()").value(1))
                .andExpect(jsonPath("$.items[0].result.text.ruleRevision").value(2));
        var response = http.perform(get(RULES).with(owner())).andExpect(status().isOk()).andReturn().getResponse();
        var state = json.readValue(response.getContentAsString(), ModerationRulesState.class);
        assertThat(state.getRules().getFirst().getMode()).isEqualTo(ModerationRuleMode.OFF);
        assertThat(state.getRules().getFirst().getSurfaces()).containsExactly(ModerationRuleSurface.ROUND);
        assertThat(state.getCounts7d().getFirst().getCount()).isEqualTo(2);
    }

    @Test
    void publicationRecordsOneDecisionWithScopedMatchesAndCountsOnlyRecentItems() throws Exception {
        UUID flagged = UUID.randomUUID(), counted = UUID.randomUUID(), disabled = UUID.randomUUID();
        var rules = List.of(rule(flagged, "Review this wording", "FLAG", List.of("ROUND"), "crystal signal"),
                rule(counted, "Track this wording", "COUNT", List.of("ROUND", "TEMPLATE"), "crystal signal"),
                rule(disabled, "Disabled wording", "OFF", List.of("ROUND", "TEMPLATE"), "crystal signal"));
        http.perform(activation(0, rules).with(owner())).andExpect(status().isOk()).andExpect(jsonPath("$.revision").value(1));
        UUID round = round("A private synthetic round", List.of("Try the ＣＲＹＳＴＡＬ—signal", "Next?"), "rules-case");
        UUID boundary = round("Independent questions", List.of("Crystal", "Signal"), "rules-boundary");
        var template = template("A public synthetic template", "Try the crystal signal.");

        var roundResult = evidence("rounds", round);
        assertThat(roundResult.path("outcome").asText()).isEqualTo("flag");
        assertThat(roundResult.path("ruleRevision").asLong()).isEqualTo(1);
        assertThat(ruleIds(roundResult)).containsExactlyInAnyOrder(flagged.toString(), counted.toString());
        assertThat(evidence("rounds", boundary).path("outcome").asText()).isEqualTo("allow");
        assertThat(evidence("templates", template.id()).path("outcome").asText()).isEqualTo("allow");
        assertThat(ruleIds(evidence("templates", template.id()))).containsExactly(counted.toString());

        var recipient = http.perform(get("/v1/rounds/{id}", round).with(as(RECIPIENT, "aal1")))
                .andExpect(status().isOk()).andExpect(jsonPath("$.title").value("A private synthetic round")).andReturn();
        assertThat(recipient.getResponse().getContentAsString())
                .doesNotContain("ruleRevision", "matchedRules", flagged.toString(), "Review this wording");
        var publicTemplate = http.perform(get("/v1/public/templates/{id}", template.shareId()).with(as(RECIPIENT, "aal1")))
                .andExpect(status().isOk()).andExpect(jsonPath("$.name").value("A public synthetic template")).andReturn();
        assertThat(publicTemplate.getResponse().getContentAsString())
                .doesNotContain("ruleRevision", "matchedRules", counted.toString(), "Track this wording");

        var flagPage = http.perform(get(FLAGS).with(owner())).andExpect(status().isOk())
                .andExpect(jsonPath("$.items.length()").value(1))
                .andExpect(jsonPath("$.items[0].targetType").value("ROUND"))
                .andExpect(jsonPath("$.items[0].result.text.ruleRevision").value(1)).andReturn();
        assertThat(flagPage.getResponse().getContentAsString())
                .doesNotContain("A private synthetic round", "Try the", "A public synthetic template");
        var flagId = body(flagPage).path("items").path(0).path("id").asText();
        var reviewId = body(http.perform(post(FLAGS + "/{id}/review", flagId).with(owner()))
                .andExpect(status().isOk()).andReturn()).path("id").asText();
        http.perform(get("/v1/moderation/reports/{id}/review", reviewId).with(owner())).andExpect(status().isOk())
                .andExpect(jsonPath("$.title").value("A private synthetic round"))
                .andExpect(jsonPath("$.evidence.text.ruleRevision").value(1));

        assertThat(round("A private synthetic round", List.of("Try the ＣＲＹＳＴＡＬ—signal", "Next?"), "rules-case"))
                .isEqualTo(round);
        var counts = body(http.perform(get(RULES).with(owner())).andExpect(status().isOk()).andReturn());
        assertThat(count(counts, flagged)).isEqualTo(1);
        assertThat(count(counts, counted)).isEqualTo(2);
        assertThat(count(counts, disabled)).isZero();
        jdbc.sql("update templates set text_moderation_at=now()-interval '8 days' where id=:id")
                .param("id", template.id()).update();
        var aged = body(http.perform(get(RULES).with(owner())).andExpect(status().isOk()).andReturn());
        assertThat(count(aged, counted)).isEqualTo(1);
    }

    private MvcResult activateAfter(CountDownLatch ready, CountDownLatch start, Rule rule) throws Exception {
        ready.countDown();
        assertThat(start.await(5, TimeUnit.SECONDS)).isTrue();
        return http.perform(activation(0, List.of(rule)).with(owner())).andReturn();
    }

    private UUID round(String title, List<String> questions, String key) throws Exception {
        return UUID.fromString(body(http.perform(post("/v1/rounds").with(as(AUTHOR, "aal1"))
                        .header("Idempotency-Key", key).contentType(MediaType.APPLICATION_JSON)
                        .content(json.writeValueAsString(Map.of("title", title, "questions", questions, "assetId", ASSET,
                                "recipients", Map.of("friendIds", List.of(RECIPIENT), "groupIds", List.of())))))
                .andExpect(status().isOk()).andReturn()).path("id").asText());
    }

    private SharedTemplate template(String title, String description) throws Exception {
        UUID id = UUID.fromString(body(http.perform(post("/v1/templates").with(as(AUTHOR, "aal1"))
                        .contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(Map.of("name", title,
                                "description", description, "questions", List.of("Which one?"), "visibility", "PRIVATE"))))
                .andExpect(status().isOk()).andReturn()).path("id").asText());
        var shared = http.perform(post("/v1/templates/{id}/publish", id).with(as(AUTHOR, "aal1"))).andExpect(status().isOk())
                .andExpect(jsonPath("$.shareId").isString()).andReturn();
        return new SharedTemplate(id, UUID.fromString(body(shared).path("shareId").asText()));
    }

    private JsonNode evidence(String table, UUID id) {
        return json.readTree(jdbc.sql("select text_moderation_result::text from " + table + " where id=:id")
                .param("id", id).query(String.class).single());
    }

    private static List<String> ruleIds(JsonNode observation) {
        var ids = new ArrayList<String>();
        observation.path("matchedRules").forEach(match -> ids.add(match.path("id").asText()));
        return ids;
    }

    private static long count(JsonNode state, UUID rule) {
        for (var entry : state.path("counts7d")) {
            if (entry.path("id").asText().equals(rule.toString())) return entry.path("count").asLong();
        }
        return 0;
    }

    private MockHttpServletRequestBuilder activation(long expectedRevision, Object rules) {
        return activationRequest(Map.of("expectedRevision", expectedRevision, "rules", rules));
    }

    private MockHttpServletRequestBuilder activationRequest(Object body) {
        return put(RULES).contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(body));
    }

    private MockHttpServletRequestBuilder evaluation(long expectedRevision, Object rules) {
        return post(RULES + "/evaluate").contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(Map.of("expectedRevision", expectedRevision, "rules", rules)));
    }

    private static void assertEvaluation(JsonNode result, String text, String surface, boolean expectedMatch,
            String active, String draft) {
        var sample = result.path("samples").valueStream().filter(item -> item.path("text").asText().equals(text))
                .findFirst().orElseThrow();
        assertThat(sample.path("surface").asText()).isEqualTo(surface);
        assertThat(sample.path("expectedMatch").asBoolean()).isEqualTo(expectedMatch);
        assertThat(sample.path("active").asText()).isEqualTo(active);
        assertThat(sample.path("draft").asText()).isEqualTo(draft);
    }

    private MockHttpServletRequestBuilder preview(long expectedRevision, Object rules, String surface, String text) {
        return post(RULES + "/preview").contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(Map.of("expectedRevision", expectedRevision, "rules", rules,
                        "surface", surface, "text", text)));
    }

    private JsonNode body(MvcResult result) throws Exception {
        return json.readTree(result.getResponse().getContentAsString());
    }

    private static Rule rule(UUID id, String name, String mode, List<String> surfaces, String phrase) {
        return new Rule(id, name, mode, surfaces, List.of(phrase));
    }

    private record Rule(UUID id, String name, String mode, List<String> surfaces, List<String> phrases) {}
    private record SharedTemplate(UUID id, UUID shareId) {}

    private static RequestPostProcessor owner() {
        return as(OWNER, "aal1");
    }

    private static RequestPostProcessor as(UUID account, String assurance) {
        return jwt().jwt(token -> token.subject(account.toString()).claim("sid", account.toString()).claim("aal", assurance)
                .claim("email", account + "@example.test").claim("session_end", Instant.now().plusSeconds(3600).toString()));
    }
}
