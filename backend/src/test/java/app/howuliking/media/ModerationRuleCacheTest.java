package app.howuliking.media;

import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import app.howuliking.ApiFailure;
import app.howuliking.BetaTestImages;
import app.howuliking.generated.model.ModerationRuleAction;
import app.howuliking.generated.model.ModerationRuleMode;
import app.howuliking.generated.model.ModerationRuleSurface;
import app.howuliking.generated.model.ModerationRulesPreviewInput;
import app.howuliking.generated.model.ModerationRulesUpdate;
import app.howuliking.generated.model.ModerationTextRule;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.context.annotation.AnnotationConfigApplicationContext;
import org.springframework.core.env.MapPropertySource;
import org.springframework.data.redis.RedisConnectionFailureException;
import org.springframework.data.redis.connection.lettuce.LettuceConnectionFactory;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.transaction.annotation.EnableTransactionManagement;
import org.springframework.transaction.support.TransactionTemplate;
import org.testcontainers.containers.GenericContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.postgresql.PostgreSQLContainer;
import tools.jackson.databind.ObjectMapper;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.AdditionalAnswers.delegatesTo;
import static org.mockito.ArgumentMatchers.contains;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.spy;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;

@Testcontainers(parallel = true)
class ModerationRuleCacheTest {
    @Container static final PostgreSQLContainer postgres = BetaTestImages.postgres();
    @Container static final GenericContainer<?> redis = new GenericContainer<>("docker.io/library/redis:8.10.1-alpine")
            .withExposedPorts(6379);
    private static final UUID OWNER = UUID.randomUUID();
    private static final long LONG_REFRESH_MS = 60_000;
    private static final String ACTIVE_QUERY = "from moderation_text_rule_revisions order by revision desc limit 1";
    private static final String WORDING = "Synthetic cache test";
    private static JdbcClient jdbc;
    private static TransactionTemplate transactions;

    @BeforeAll
    static void prepareDatabase() {
        var source = new DriverManagerDataSource(postgres.getJdbcUrl(), postgres.getUsername(), postgres.getPassword());
        Flyway.configure().schemas("howuliking").dataSource(source).load().migrate();
        source.setSchema("howuliking");
        jdbc = JdbcClient.create(source);
        transactions = new TransactionTemplate(new DataSourceTransactionManager(source));
        jdbc.sql("""
                insert into accounts(id, auth_subject, username, display_name)
                values (:id, :subject, 'cache_owner', 'Synthetic owner')
                """).param("id", OWNER).param("subject", OWNER.toString()).update();
    }

    @BeforeEach
    void resetRevisions() {
        jdbc.sql("truncate moderation_text_rule_revisions").update();
    }

    @Test
    void settingsAndPhrasesPreserveOneAnotherAcrossRevisions() {
        var rules = new ModerationTextRules(jdbc, new ObjectMapper(), ignored -> {}, null, true, false, true, 0);
        var strict = new BetaModerationSettings(false, BetaModerationSettings.InsultScope.ALL, Map.of("suggestive", 70));
        assertThat(rules.settings(null).settings()).isEqualTo(BetaModerationSettings.DEFAULTS);
        transactions.executeWithoutResult(tx -> rules.activateSettings(OWNER, 0, strict));
        assertThat(rules.photoPolicy(true).prohibited().test("Rate my face")).isTrue();
        assertThat(rules.settings(0L).settings()).isEqualTo(BetaModerationSettings.DEFAULTS);
        assertThatThrownBy(() -> transactions.executeWithoutResult(tx -> rules.activate(OWNER, draft())))
                .isInstanceOf(ApiFailure.class);
        transactions.executeWithoutResult(tx -> rules.activate(OWNER, draft().expectedRevision(1L)));
        assertThat(rules.settings(null).settings()).isEqualTo(strict);
        assertThatThrownBy(() -> transactions.executeWithoutResult(tx ->
                rules.activateSettings(OWNER, 1, BetaModerationSettings.DEFAULTS))).isInstanceOf(ApiFailure.class);
        transactions.executeWithoutResult(tx -> rules.activateSettings(OWNER, 2, BetaModerationSettings.DEFAULTS));
        assertThat(rules.observe(ModerationRuleSurface.ROUND, List.of(), WORDING).result().getAction())
                .isEqualTo(ModerationRuleAction.FLAG);
        assertThat(rules.photoPolicy(true).prohibited().test("Rate my face")).isFalse();
    }

    @Test
    void preexistingJsonRulesLoadAndResponseEditsCannotChangeThePublicationCache() {
        UUID id = UUID.randomUUID();
        jdbc.sql("""
                insert into moderation_text_rule_revisions(revision, rules, created_by)
                values (1, jsonb_build_array(jsonb_build_object('id', :id, 'name', 'Existing rule',
                    'mode', 'FLAG', 'surfaces', jsonb_build_array('ROUND'), 'phrases', jsonb_build_array(:phrase))), :owner)
                """).param("id", id).param("phrase", WORDING).param("owner", OWNER).update();
        try (var reader = replica(LONG_REFRESH_MS, false)) {
            assertThat(observe(reader).result().getAction()).isEqualTo(ModerationRuleAction.FLAG);
            var rule = reader.rules().state(null).getRules().getFirst();
            assertThat(rule.getId()).isEqualTo(id);
            rule.setMode(ModerationRuleMode.OFF);
            rule.getSurfaces().clear();
            rule.getPhrases().clear();

            var active = reader.rules().state(null).getRules().getFirst();
            assertThat(active.getMode()).isEqualTo(ModerationRuleMode.FLAG);
            assertThat(active.getSurfaces()).containsExactly(ModerationRuleSurface.ROUND);
            assertThat(active.getPhrases()).containsExactly(WORDING);
            assertThat(observe(reader).result().getAction()).isEqualTo(ModerationRuleAction.FLAG);
        }
    }

    @Test
    void concurrentPublicationsShareARefreshAndOnlyCommittedActivationInvalidatesBothReplicas() throws Exception {
        try (var writer = replica(LONG_REFRESH_MS, false); var reader = replica(LONG_REFRESH_MS, true)) {
            try (var workers = Executors.newVirtualThreadPerTaskExecutor()) {
                Callable<ModerationTextRules.TextObservation> observe = () -> observe(reader);
                for (var result : workers.invokeAll(Collections.nCopies(32, observe))) {
                    assertThat(result.get().revision()).isZero();
                }
            }
            verify(reader.queries(), times(1)).sql(contains(ACTIVE_QUERY));
            assertThat(observe(writer).revision()).isZero();
            var edit = draft();

            transactions.executeWithoutResult(transaction -> {
                assertThat(writer.rules().activate(OWNER, edit).getRevision()).isEqualTo(1);
                assertThat(observe(writer).revision()).isZero();
                transaction.setRollbackOnly();
            });
            assertThat(observe(writer).revision()).isZero();
            assertThat(observe(reader).revision()).isZero();
            verify(reader.queries(), times(1)).sql(contains(ACTIVE_QUERY));
            assertThat(jdbc.sql("select count(*) from moderation_text_rule_revisions").query(Long.class).single()).isZero();

            transactions.executeWithoutResult(transaction -> writer.rules().activate(OWNER, edit));
            assertThat(observe(writer).revision()).isEqualTo(1);
            assertThat(observe(writer).result().getAction()).isEqualTo(ModerationRuleAction.FLAG);
            assertThat(awaitRevision(reader, 1).result().getAction()).isEqualTo(ModerationRuleAction.FLAG);
            verify(reader.queries(), times(2)).sql(contains(ACTIVE_QUERY));
        }
    }

    @Test
    void redisOutageLeavesActivationCommittedAndOtherReplicasRefreshOnExpiry() throws Exception {
        try (var writer = replica(LONG_REFRESH_MS, false);
             var disconnected = replica(LONG_REFRESH_MS, false);
             var expiring = replica(100, false)) {
            assertThat(observe(disconnected).revision()).isZero();
            assertThat(observe(expiring).revision()).isZero();
            doThrow(new RedisConnectionFailureException("Synthetic Redis outage"))
                    .when(writer.context().getBean(StringRedisTemplate.class))
                    .convertAndSend(ModerationRuleInvalidation.CHANNEL, "1");
            var edit = draft();
            transactions.executeWithoutResult(transaction -> writer.rules().activate(OWNER, edit));

            assertThat(observe(writer).revision()).isEqualTo(1);
            assertThat(observe(disconnected).revision()).isZero();
            assertThat(disconnected.rules().state(null).getRevision()).isEqualTo(1);
            var preview = new ModerationRulesPreviewInput().expectedRevision(0L).rules(edit.getRules())
                    .surface(ModerationRuleSurface.ROUND).text(WORDING);
            assertThatThrownBy(() -> disconnected.rules().preview(preview))
                    .isInstanceOfSatisfying(ApiFailure.class, failure ->
                            assertThat(failure.code()).isEqualTo("MODERATION_RULES_CHANGED"));
            assertThat(awaitRevision(expiring, 1).result().getAction()).isEqualTo(ModerationRuleAction.FLAG);
        }
    }

    private static ModerationRulesUpdate draft() {
        var rule = new ModerationTextRule().id(UUID.randomUUID()).name("Synthetic test rule").mode(ModerationRuleMode.FLAG)
                .surfaces(List.of(ModerationRuleSurface.ROUND)).phrases(List.of(WORDING));
        return new ModerationRulesUpdate().expectedRevision(0L).rules(List.of(rule));
    }

    private static ModerationTextRules.TextObservation observe(Replica replica) {
        return replica.rules().observe(ModerationRuleSurface.ROUND, List.of(), WORDING);
    }

    private static ModerationTextRules.TextObservation awaitRevision(Replica replica, long revision) throws InterruptedException {
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(5);
        var observation = observe(replica);
        while (observation.revision() != revision && System.nanoTime() < deadline) {
            Thread.sleep(10);
            observation = observe(replica);
        }
        assertThat(observation.revision()).isEqualTo(revision);
        return observation;
    }

    private static Replica replica(long refreshMs, boolean subscribe) {
        var context = new AnnotationConfigApplicationContext();
        context.getEnvironment().getPropertySources().addFirst(new MapPropertySource("cache-test", Map.of(
                "rating.moderation.single-owner", "true", "rating.moderation.observe-only", "true")));
        var queries = mock(JdbcClient.class, delegatesTo(jdbc));
        context.register(TransactionEvents.class, ModerationRuleInvalidation.class);
        context.registerBean(ModerationTextRules.class,
                () -> new ModerationTextRules(queries, new ObjectMapper(), context, "", true, true, false, refreshMs));
        context.registerBean(LettuceConnectionFactory.class,
                () -> new LettuceConnectionFactory(redis.getHost(), redis.getMappedPort(6379)));
        context.registerBean(StringRedisTemplate.class,
                () -> spy(new StringRedisTemplate(context.getBean(LettuceConnectionFactory.class))));
        context.refresh();
        if (subscribe) context.getBean(ModerationRuleInvalidation.class).reconcile();
        return new Replica(context, context.getBean(ModerationTextRules.class), queries);
    }

    @EnableTransactionManagement
    static class TransactionEvents {}

    private record Replica(AnnotationConfigApplicationContext context, ModerationTextRules rules, JdbcClient queries)
            implements AutoCloseable {
        @Override public void close() { context.close(); }
    }
}
