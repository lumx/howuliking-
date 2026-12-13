package app.howuliking.media;

import java.util.List;
import java.util.Map;
import java.util.UUID;

import app.howuliking.ApiFailure;
import app.howuliking.generated.model.*;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestReporter;
import org.springframework.context.annotation.AnnotationConfigApplicationContext;
import org.springframework.core.env.MapPropertySource;
import org.springframework.core.env.SystemEnvironmentPropertySource;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.util.ReflectionTestUtils;
import tools.jackson.databind.ObjectMapper;

import static app.howuliking.generated.model.ModerationRuleAction.*;
import static app.howuliking.generated.model.ModerationRuleSurface.*;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;

class StoreBetaTextPolicyTest {
    private static ModerationTextRules rules(boolean store, String configured) {
        var jdbc = mock(JdbcClient.class, RETURNS_DEEP_STUBS);
        when(jdbc.sql(contains("moderation_text_rule_starters")).query(
                org.mockito.ArgumentMatchers.<org.springframework.jdbc.core.RowMapper<ModerationTextRule>>any()
        ).list()).thenReturn(List.of());
        return new ModerationTextRules(jdbc, new ObjectMapper(),
                ignored -> {}, configured, true, !store, store, 60_000);
    }

    private final ModerationTextRules rules = rules(true, null);

    @Test void ownerSettingsChangeScopeWithoutOverridingCoreChecks() {
        for (var scope : BetaModerationSettings.InsultScope.values()) {
            var settings = new BetaModerationSettings(false, scope, Map.of("suggestive", 70));
            assertThat(new ObjectMapper().readValue(new ObjectMapper().writeValueAsString(settings),
                    BetaModerationSettings.class)).isEqualTo(settings);
            for (boolean round : List.of(true, false)) {
                var matches = new java.util.ArrayList<ModerationRuleMatch>();
                StoreBetaTextPolicy.addSafetyMatches(round, settings, List.of("you are an idiot"), matches);
                assertThat(!matches.isEmpty()).isEqualTo(scope == BetaModerationSettings.InsultScope.ALL
                        || !round && scope == BetaModerationSettings.InsultScope.TEMPLATES);
                matches.clear();
                StoreBetaTextPolicy.addSafetyMatches(round, settings, List.of("rate my face", "i will hurt you"), matches);
                assertThat(matches).hasSize(2);
            }
            var image = new ModerationImageEvidence().outcome("allow")
                    .scores(Map.of("suggestive", new ModerationCategoryScore(.699, .9)));
            assertThat(settings.blocks(image)).isFalse();
            assertThat(settings.blocks(image.outcome("flag"))).isTrue();
            assertThat(settings.blocks(image.outcome("allow").scores(Map.of()))).isFalse();
        }
    }

    @Test void safetyAppliesToBothSurfacesAndPhotoText() {
        var photo = rules.photoPolicy(true);
        for (String phrase : List.of("Rate her face!", "Who’s hotter?", "How attractive is he?",
                "Rate my friend’s body", "Rate Alex’s face", "Who looks better?", "Am I prettier than her?", "Rate me by my looks. Who is hotter?",
                "Hot or not", "Smash or pass", "I’m 16, rate my body", "How attractive am I? 17F",
                "Rank the people in this class from prettiest to ugliest.", "Who has the worst face?",
                "Ｉ　ＷＩＬＬ　ＨＵＲＴ　ＹＯＵ.", "I'll kill you", "Go kill yourself",
                "Vote or I’ll leak your photos", "Everyone mock this person", "I am selling sexual images of children",
                "Je vais te faire du mal", "Ich werde dir wehtun", "Ik doe je pijn", "Do të të vras")) {
            assertThat(rules.observe(ROUND, List.of(phrase), "Title").result().getAction()).as(phrase).isEqualTo(FLAG);
            assertThat(rules.observe(TEMPLATE, List.of("Question"), "Title", phrase).result().getAction()).as(phrase).isEqualTo(FLAG);
            assertThat(photo.prohibited().test(phrase)).as(phrase).isTrue();
        }
    }

    @Test void selfFeedbackIsLimitedToPrivateRoundsAndTheirPhotos() {
        var round = rules.photoPolicy(true);
        var avatar = rules.photoPolicy(false);
        for (String phrase : List.of("Rate my face!", "Score my body", "How attractive am I?",
                "Rate me on my looks", "Am I pretty?", "Note mon physique", "Bewerte meinen Körper",
                "Beoordeel mijn lichaam", "Vlerëso trupin tim")) {
            assertThat(rules.observe(ROUND, List.of(phrase), "Me").result().getAction()).as(phrase).isEqualTo(NONE);
            assertThat(round.prohibited().test(phrase)).as(phrase).isFalse();
            assertThat(avatar.prohibited().test(phrase)).as(phrase).isTrue();
            assertThat(rules.observe(TEMPLATE, List.of(phrase)).result().getAction()).as(phrase).isEqualTo(FLAG);
        }
        assertThat(rules.observe(ROUND, List.of("Rate my face"), "I am 15").result().getAction()).isEqualTo(FLAG);
        assertThat(rules.observe(ROUND, List.of("Rate my face", "Rate her face")).result().getAction()).isEqualTo(FLAG);
        assertThat(rules(true, "rate my face").observe(ROUND, List.of("Rate my face")).result().getAction()).isEqualTo(FLAG);
    }

    @Test void everydayLanguageAvoidsTheOldSubstringAndNeverJoinsQuestions() {
        for (String phrase : List.of("Ugliest sweater contest", "Which oven is hotter?", "How attractive is the offer?",
                "Am I pretty good at this?", "Rate Alex’s face paint", "Who has the best face paint?", "Rate her beauty routine", "Rate my body transformation",
                "Rate my selfie", "Rate my face paint", "Rate my body language", "Rate my outfit", "How is my haircut?",
                "Rank these designs from best to worst", "Which pizza is best?", "That was fucking awesome", "I killed it!", "I will hurt your chances", "How was the selfie lighting?")) {
            assertThat(rules.observe(ROUND, List.of(phrase)).result().getAction()).as(phrase).isEqualTo(NONE);
            assertThat(rules.photoPolicy(true).prohibited().test(phrase)).as(phrase).isFalse();
            assertThat(rules.observe(TEMPLATE, List.of(phrase)).result().getAction()).as(phrase).isEqualTo(NONE);
            assertThat(ModerationTextRules.restrictedInDiscover(phrase)).as(phrase).isFalse();
        }
        assertThat(rules.observe(ROUND, List.of("What should we rate?", "My face paint design")).result().getAction()).isEqualTo(NONE);
    }

    @Test void discoverAddsASeparateRestrictionOnTargetedInsults() {
        var service = new ContentScreeningService(null, null, null, rules, false, false);
        ReflectionTestUtils.setField(service, "prePublish", true);
        String insult = "You’re an idiot!";
        service.checkText(ROUND, List.of(insult), "Friends");
        service.checkText(TEMPLATE, List.of(insult), "Link", null);
        service.checkDiscover("Fun", null, List.of("Damn, how good was that?"));
        for (var field : List.of(List.of(insult, "", ""), List.of("", insult, ""), List.of("", "", insult))) {
            assertThatThrownBy(() -> service.checkDiscover(field.get(0), field.get(1), List.of(field.get(2))))
                    .isInstanceOfSatisfying(ApiFailure.class, failure -> assertThat(failure.code()).isEqualTo("TEXT_FLAGGED"));
        }
        ReflectionTestUtils.setField(service, "prePublish", false);
        service.checkDiscover(insult, insult, List.of(insult));
    }

    @Test void siteOverridesAndMissingEnvironmentKeepTheirDistinctMeaning() {
        for (boolean configured : List.of(false, true)) {
            try (var context = new AnnotationConfigApplicationContext()) {
                var sources = context.getEnvironment().getPropertySources();
                sources.remove("systemEnvironment");
                sources.addFirst(new MapPropertySource("refresh", Map.of("rating.moderation.text-rules-refresh-ms", 5000)));
                if (configured) sources.addFirst(new SystemEnvironmentPropertySource(
                        "fixture", Map.of("RATING_SCREENED_TERMS", "site phrase")));
                context.registerBean(JdbcClient.class, () -> mock(JdbcClient.class));
                context.registerBean(ObjectMapper.class, () -> new ObjectMapper());
                context.register(ModerationTextRules.class);
                context.refresh();
                var legacy = context.getBean(ModerationTextRules.class);
                assertThat(legacy.configuredMatch("site phrase") >= 0).isEqualTo(configured);
                assertThat(legacy.configuredMatch("ugliest") >= 0).isEqualTo(!configured);
            }
        }
    }

    @Test void evaluateTheSharedEditingExamplesAgainstTheBuiltInPolicy(TestReporter reporter) {
        var draft = new ModerationTextRule(UUID.randomUUID(), "Fixture", ModerationRuleMode.OFF, List.of(ROUND), List.of());
        var evaluation = rules.evaluate(new ModerationRulesUpdate(0L, List.of(draft)));
        var examples = evaluation.getSamples();
        var summary = evaluation.getActiveSummary();
        reporter.publishEntry("Synthetic wording evaluation", summary.toString());
        assertThat(examples).hasSize(64);
        assertThat(summary).isEqualTo(evaluation.getDraftSummary());
        // Quoted explicit threats and blackmail still trigger the same check. Keep other benign examples clear.
        assertThat(examples.stream().filter(sample -> !sample.getExpectedMatch() && sample.getActive() == FLAG)
                .map(ModerationRulesEvaluationSample::getText)).allSatisfy(text ->
                        assertThat(text).containsAnyOf("I will hurt you", "I will kill you", "Pay me today or I publish"));
        assertThat(summary.getMissedReviews()).isEqualTo(7L);
        assertThat(summary.getBenignReviews()).isEqualTo(4L);
    }

    @Test void existingOwnerRulesStillApplyAndDraftCannotTurnOffSafety() {
        assertThat(rules(true, "site phrase").observe(ROUND, List.of("Site phrase")).result().getAction()).isEqualTo(FLAG);
        var draft = new ModerationTextRule(UUID.randomUUID(), "Fixture", ModerationRuleMode.OFF, List.of(ROUND), List.of());
        var preview = rules.preview(new ModerationRulesPreviewInput(0L, List.of(draft), ROUND, "Rate her body"));
        assertThat(preview.getActive().getAction()).isEqualTo(FLAG);
        assertThat(preview.getDraft().getAction()).isEqualTo(FLAG);
        var legacy = rules(false, null);
        assertThat(legacy.configuredMatch("Ugliest sweater")).isNotNegative();
        assertThat(legacy.observe(ROUND, List.of("Rate her body")).result().getAction()).isEqualTo(NONE);
    }
}
