package app.howuliking;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.contains;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;
import static org.springframework.security.test.web.servlet.setup.SecurityMockMvcConfigurers.springSecurity;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.nio.file.Path;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import java.util.concurrent.Callable;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.UUID;

import app.howuliking.activity.ActivityWriter;
import app.howuliking.rounds.RoundService;
import app.howuliking.rounds.RoundSummaries;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.annotation.DirtiesContext;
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
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.postgresql.PostgreSQLContainer;
import org.testcontainers.utility.MountableFile;
import tools.jackson.databind.ObjectMapper;

// Close the scheduled workers and connection pool before the class-scoped database stops.
@Testcontainers
@DirtiesContext(classMode = DirtiesContext.ClassMode.AFTER_CLASS)
@SpringBootTest(properties = {
        "rating.ios-app-id=TEST123456.com.howuliking.app.local",
        "rating.moderator-ids=11111111-1111-1111-1111-111111111111",
        "rating.push-enabled=true",
        "rating.round-summary-poll-ms=3600000",
        "rating.product-analytics.enabled=true",
        "logging.file.name="
})
@ActiveProfiles("local")
class ModerationActivityTest {
    private static final UUID MODERATOR = UUID.fromString("11111111-1111-1111-1111-111111111111");

    @Container
    static final PostgreSQLContainer postgres = BetaTestImages.postgres();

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
    @Autowired PlatformTransactionManager transactions;
    @Autowired RoundSummaries roundSummaries;

    private MockMvc http;

    @BeforeEach
    void setUp() {
        jdbc.sql("truncate table accounts cascade").update();
        http = MockMvcBuilders.webAppContextSetup(context).apply(springSecurity()).build();
    }

    @Test
    void peopleSearchRanksMatchesAndRespectsVisibility() throws Exception {
        UUID viewer = profile(UUID.randomUUID(), "jet_viewer");
        UUID exact = profile(UUID.randomUUID(), "jet");
        UUID handle = profile(UUID.randomUUID(), "jet_cargo");
        UUID name = profile(UUID.randomUUID(), "display_match");
        UUID blocked = profile(UUID.randomUUID(), "jet_blocked");
        UUID blocker = profile(UUID.randomUUID(), "jet_blocker");
        UUID suspended = profile(UUID.randomUUID(), "jet_suspended");
        jdbc.sql("update accounts set display_name = 'Jeta Example 50%!' where id = :id").param("id", name).update();
        jdbc.sql("update accounts set suspended_at = now() where id = :id").param("id", suspended).update();
        http.perform(put("/v1/blocks/{id}", blocked).with(as(viewer))).andExpect(status().isNoContent());
        http.perform(put("/v1/blocks/{id}", viewer).with(as(blocker))).andExpect(status().isNoContent());

        http.perform(get("/v1/people/search").param("q", "jet")).andExpect(status().isUnauthorized());
        http.perform(get("/v1/people/search").param("q", "je").with(as(viewer))).andExpect(status().isBadRequest());
        http.perform(get("/v1/people/search").param("q", " @JeT ").with(as(viewer))).andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(3))
                .andExpect(jsonPath("$[0].id").value(exact.toString()))
                .andExpect(jsonPath("$[1].id").value(handle.toString()))
                .andExpect(jsonPath("$[2].id").value(name.toString()));
        http.perform(get("/v1/people/search").param("q", "TA EX").with(as(viewer))).andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(1)).andExpect(jsonPath("$[0].id").value(name.toString()));
        http.perform(get("/v1/people/search").param("q", "je_").with(as(viewer))).andExpect(status().isOk())
                .andExpect(jsonPath("$").isEmpty());
        http.perform(get("/v1/people/search").param("q", "_CA").with(as(viewer))).andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(1)).andExpect(jsonPath("$[0].id").value(handle.toString()));
        http.perform(get("/v1/people/search").param("q", "%et").with(as(viewer))).andExpect(status().isOk())
                .andExpect(jsonPath("$").isEmpty());
        http.perform(get("/v1/people/search").param("q", "50%!").with(as(viewer))).andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(1)).andExpect(jsonPath("$[0].id").value(name.toString()));
    }

    @Test
    void peopleSearchFillsThePageBeyondBlockedMatches() throws Exception {
        UUID viewer = profile(UUID.randomUUID(), "bulk_viewer");
        jdbc.sql("""
                insert into accounts(id, auth_subject, username, display_name)
                select gen_random_uuid(), 'fixture-bulk-' || n, 'bulk_' || lpad(n::text, 2, '0'),
                    'Bulk ' || lpad(n::text, 2, '0')
                from generate_series(1, 85) n
                """).update();
        jdbc.sql("""
                insert into blocks(blocker_id, blocked_id)
                select :viewer, id from accounts where username between 'bulk_01' and 'bulk_32'
                union all
                select id, :viewer from accounts where username between 'bulk_33' and 'bulk_64'
                """).param("viewer", viewer).update();

        http.perform(get("/v1/people/search").param("q", "bulk").with(as(viewer)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(20))
                .andExpect(jsonPath("$[0].username").value("bulk_65"))
                .andExpect(jsonPath("$[19].username").value("bulk_84"));
    }

    @Test
    void friendRequestAndAcceptanceQueuePushForTheOtherAccount() throws Exception {
        UUID sender = profile(UUID.randomUUID(), "fixture_sender");
        UUID recipient = profile(UUID.randomUUID(), "fixture_recipient");
        var sent = http.perform(post("/v1/friend-requests").with(as(sender)).contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(Map.of("recipientId", recipient)))).andExpect(status().isOk()).andReturn();
        String id = json.readTree(sent.getResponse().getContentAsString()).get("id").asString();

        http.perform(get("/v1/people/search").param("q", "recipient").with(as(sender))).andExpect(status().isOk())
                .andExpect(jsonPath("$[0].relationship").value("OUTGOING"))
                .andExpect(jsonPath("$[0].pendingRequestId").value(id));
        http.perform(get("/v1/people/search").param("q", "sender").with(as(recipient))).andExpect(status().isOk())
                .andExpect(jsonPath("$[0].relationship").value("INCOMING"))
                .andExpect(jsonPath("$[0].pendingRequestId").value(id));
        http.perform(post("/v1/friend-requests/{id}/decision", id).with(as(recipient)).contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(Map.of("decision", "ACCEPT")))).andExpect(status().isOk());
        http.perform(get("/v1/people/search").param("q", "sender").with(as(recipient))).andExpect(status().isOk())
                .andExpect(jsonPath("$[0].relationship").value("FRIENDS"))
                .andExpect(jsonPath("$[0].pendingRequestId").doesNotExist());

        assertThat(jdbc.sql("""
                select a.kind || ':' || a.user_id
                from notification_intents i join activity_items a on a.id = i.activity_id
                where a.entity_id = :id
                """).param("id", UUID.fromString(id)).query(String.class).list())
                .containsExactlyInAnyOrder("FRIEND_REQUEST:" + recipient, "FRIEND_ACCEPTED:" + sender);
    }

    @Test
    void expiredRoundsShareOnePushBatchAndRespectOwnerPreferences() throws Exception {
        UUID owner = profile(UUID.randomUUID(), "expiry_owner");
        UUID muted = profile(UUID.randomUUID(), "expiry_muted");
        UUID voter = profile(UUID.randomUUID(), "expiry_voter");
        jdbc.sql("insert into notification_preferences(user_id, round_updates) values (:muted, false)")
                .param("muted", muted).update();
        UUID first = round(owner, voter);
        UUID second = round(owner, voter);
        UUID silent = round(muted, voter);
        UUID future = round(owner, voter);

        RoundService rounds = context.getBean(RoundService.class);
        new TransactionTemplate(transactions).executeWithoutResult(tx -> {
            jdbc.sql("update rounds set closes_at = now() - interval '1 minute' where id in (:due)")
                    .param("due", List.of(first, second, silent)).update();
            rounds.closeExpired();
        });
        rounds.closeExpired();

        assertThat(jdbc.sql("select id from rounds where status = 'OPEN'").query(UUID.class).list())
                .containsExactly(future);
        assertThat(jdbc.sql("select user_id || ':' || entity_id from activity_items where kind = 'ROUND_CLOSED'")
                .query(String.class).list())
                .containsExactlyInAnyOrder(owner + ":" + first, owner + ":" + second, muted + ":" + silent);
        assertThat(jdbc.sql("""
                select a.entity_id from notification_intents i join activity_items a on a.id = i.activity_id
                where a.kind = 'ROUND_CLOSED'
                """).query(UUID.class).list()).containsExactlyInAnyOrder(first, second);
        assertThat(jdbc.sql("select distinct batch_id from notification_intents").query(UUID.class).list()).hasSize(1);
    }

    @Test
    void concurrentExpirySweepsCommitDisjointBatchesAndQueueEachEligibleRoundOnce() throws Exception {
        UUID owner = profile(UUID.randomUUID(), "concurrent_expiry");
        UUID muted = profile(UUID.randomUUID(), "concurrent_expiry_muted");
        jdbc.sql("insert into notification_preferences(user_id, round_updates) values (:muted, false)")
                .param("muted", muted).update();
        var untouched = jdbc.sql("""
                insert into rounds(owner_id, title, status, closes_at) values
                    (:owner, 'Future round', 'OPEN', now() + interval '1 day'),
                    (:owner, 'Already closed', 'CLOSED', now() - interval '1 day'),
                    (:owner, 'Deleted round', 'DELETED', now() - interval '1 day')
                returning id, status
                """).param("owner", owner)
                .query((row, index) -> Map.entry(row.getObject("id", UUID.class), row.getString("status"))).list();
        var due = jdbc.sql("""
                with seeded as (
                    insert into rounds(owner_id, title, status, closes_at)
                    select case when n in (100, 200) then :muted else :owner end,
                        'Due round ' || n, 'OPEN', now() - interval '1 second' * (300 - n)
                    from generate_series(1,202) n returning id, owner_id, closes_at
                )
                select id, owner_id from seeded order by closes_at
                """).param("owner", owner).param("muted", muted)
                .query((row, index) -> new ActivityWriter.Target(row.getObject("owner_id", UUID.class),
                        row.getObject("id", UUID.class))).list();
        var dueIds = due.stream().map(ActivityWriter.Target::entityId).toList();
        Callable<List<UUID>> closedDue = () -> jdbc.sql("""
                select id from rounds where status = 'CLOSED' and id in (:due) order by closes_at
                """).param("due", dueIds).query(UUID.class).list();

        RoundService rounds = context.getBean(RoundService.class);
        try (var workers = Executors.newVirtualThreadPerTaskExecutor()) {
            var first = transactions.getTransaction(null);
            try {
                rounds.closeExpired();
                assertThat(closedDue.call()).containsExactlyElementsOf(dueIds.subList(0, 100));

                // The second sweep must commit while the first still holds its round locks.
                var second = workers.submit(() -> {
                    rounds.closeExpired();
                    return closedDue.call();
                });
                assertThat(second.get(5, TimeUnit.SECONDS)).containsExactlyElementsOf(dueIds.subList(100, 200));
                transactions.commit(first);
            } finally {
                if (!first.isCompleted()) transactions.rollback(first);
            }
        }

        assertThat(closedDue.call()).containsExactlyElementsOf(dueIds.subList(0, 200));
        rounds.closeExpired();
        rounds.closeExpired();
        assertThat(closedDue.call()).containsExactlyElementsOf(dueIds);
        assertThat(jdbc.sql("select id, status from rounds where id in (:untouched)")
                .param("untouched", untouched.stream().map(Map.Entry::getKey).toList())
                .query((row, index) -> Map.entry(row.getObject("id", UUID.class), row.getString("status"))).list())
                .containsExactlyInAnyOrderElementsOf(untouched);
        assertThat(jdbc.sql("select user_id, entity_id from activity_items where kind = 'ROUND_CLOSED'")
                .query((row, index) -> new ActivityWriter.Target(row.getObject("user_id", UUID.class),
                        row.getObject("entity_id", UUID.class))).list()).containsExactlyInAnyOrderElementsOf(due);
        assertThat(jdbc.sql("""
                select array_agg(a.entity_id order by r.closes_at) as round_ids
                from notification_intents i join activity_items a on a.id = i.activity_id
                join rounds r on r.id = a.entity_id where a.kind = 'ROUND_CLOSED' group by i.batch_id
                """).query((row, index) -> List.of((UUID[]) row.getArray("round_ids").getArray())).list())
                .containsExactlyInAnyOrder(dueIds.subList(0, 99), dueIds.subList(100, 199), dueIds.subList(200, 202));
    }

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

        http.perform(post("/v1/reports").with(as(reporter)).contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(Map.of("targetType", "ROUND", "targetId", round,
                        "reason", "synthetic local report"))))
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

        http.perform(patch("/v1/moderation/reports/{id}", report).with(moderator())
                .contentType(MediaType.APPLICATION_JSON).content("{\"action\":\"REMOVE\"}"))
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
        var created = http.perform(post("/v1/templates").with(as(owner)).contentType(MediaType.APPLICATION_JSON)
                .content("""
                    {"name":"Local shared template","questions":["First question"]}
                    """)).andExpect(status().isOk()).andReturn();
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

    @Test
    void committedFinalBallotsCreateOneHostUpdateAndLegacyActivityStaysCompatible() throws Exception {
        UUID host = profile(UUID.randomUUID(), "completion_host");
        UUID first = profile(UUID.randomUUID(), "completion_first");
        UUID second = profile(UUID.randomUUID(), "completion_second");
        jdbc.sql("insert into friendships(user_id, friend_id) values (:host, :second)")
                .param("host", host).param("second", second).update();
        String selection = json.writeValueAsString(Map.of("friendIds", List.of(second), "groupIds", List.of()));

        UUID single = round(host, first);
        castRoundVote(first, single, 1);
        castRoundVote(first, single, 1);
        http.perform(post("/v1/rounds/{id}/invites", single).with(as(host)).header("Idempotency-Key", "expand-completed")
                .contentType(MediaType.APPLICATION_JSON).content(selection))
                .andExpect(status().isOk()).andExpect(jsonPath("$.addedCount").value(1));
        castRoundVote(second, single, 2);

        UUID pair = round(host, first);
        http.perform(post("/v1/rounds/{id}/invites", pair).with(as(host)).header("Idempotency-Key", "add-second")
                .contentType(MediaType.APPLICATION_JSON).content(selection))
                .andExpect(status().isOk()).andExpect(jsonPath("$.addedCount").value(1));
        castRoundVote(first, pair, 1);
        var hostUpdates = jdbc.sql("select kind from activity_items where user_id=:host and entity_id=:round").param("host", host);
        assertThat(hostUpdates.param("round", single).query(String.class).list()).containsExactly("ALL_VOTES_IN");
        assertThat(hostUpdates.param("round", pair).query(String.class).list()).containsExactly("FIRST_BALLOT");
        http.perform(put("/v1/notification-preferences").with(as(host)).contentType(MediaType.APPLICATION_JSON)
                .content("""
                        {"friendActivity":true,"roundInvites":true,"roundUpdates":false}
                        """)).andExpect(status().isOk());
        castRoundVote(second, pair, 2);
        castRoundVote(second, pair, 2);
        assertThat(hostUpdates.param("round", pair).query(String.class).list())
                .containsExactlyInAnyOrder("FIRST_BALLOT", "ALL_VOTES_IN");
        assertThat(jdbc.sql("""
                select a.entity_id from activity_items a join notification_intents i on i.activity_id=a.id
                where a.user_id=:host and a.kind='ALL_VOTES_IN'
                """).param("host", host).query(UUID.class).list()).containsExactly(single);

        String feed = "/v1/activity/feed?view=NOTIFICATIONS";
        String count = "/v1/activity/unread-count";
        String open = "/v1/activity/inbox/open";
        http.perform(get("/v1/activity").with(as(host))).andExpect(status().isOk())
                .andExpect(jsonPath("$[*].kind").value(contains("FIRST_BALLOT")));
        http.perform(get("/v1/activity").with(as(host)).param("includeAllVotesIn", "true")).andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(3));
        http.perform(get(feed).with(as(host))).andExpect(status().isOk())
                .andExpect(jsonPath("$.items[*].kind").value(contains("FIRST_BALLOT")));
        http.perform(get(feed).with(as(host)).param("includeAllVotesIn", "true").param("q", "All votes in"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items.length()").value(2));
        http.perform(get(count).with(as(host))).andExpect(status().isOk()).andExpect(jsonPath("$.unreadCount").value(1));
        http.perform(get(count).with(as(host)).param("includeAllVotesIn", "true"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.unreadCount").value(3));
        http.perform(post(open).with(as(host))).andExpect(status().isOk())
                .andExpect(jsonPath("$.items[*].kind").value(contains("FIRST_BALLOT")));
        http.perform(get(count).with(as(host)).param("includeAllVotesIn", "true"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.unreadCount").value(2));
        http.perform(post(open).with(as(host)).param("includeAllVotesIn", "true"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items.length()").value(3));
        http.perform(get(count).with(as(host)).param("includeAllVotesIn", "true"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.unreadCount").value(0));

        activity.add(first, "ALL_VOTES_IN", single, false);
        http.perform(get(feed).with(as(first)).param("includeAllVotesIn", "true"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items[?(@.kind == 'ALL_VOTES_IN')]").isEmpty());
    }

    @Test
    void remindersAreHostOnlyOncePerRoundAndDisappearAfterVoting() throws Exception {
        UUID host = profile(UUID.randomUUID(), "reminder_host");
        UUID voted = profile(UUID.randomUUID(), "reminder_voted");
        UUID waiting = profile(UUID.randomUUID(), "reminder_waiting");
        UUID round = round(host, voted);
        jdbc.sql("insert into round_recipients(round_id, user_id) values (:round, :waiting)")
                .param("round", round).param("waiting", waiting).update();
        activity.add(voted, "ROUND_INVITE", round, false);
        activity.add(waiting, "ROUND_INVITE", round, false);
        castRoundVote(voted, round, 1);

        http.perform(get("/v1/rounds/{id}", round).with(as(host)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.remindedCount").value(0));
        http.perform(get("/v1/rounds/{id}", round).with(as(waiting)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.remindedCount").doesNotHaveJsonPath());
        http.perform(put("/v1/rounds/{id}/reminder", round).with(as(waiting))).andExpect(status().isNotFound());
        for (int i = 0; i < 2; i++) {
            http.perform(put("/v1/rounds/{id}/reminder", round).with(as(host)))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.remindedCount").value(1));
        }
        http.perform(get("/v1/rounds/{id}", round).with(as(host)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.remindedCount").value(1));
        http.perform(get("/v1/rounds/{id}", round).with(as(waiting)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.remindedCount").doesNotHaveJsonPath());
        assertThat(jdbc.sql("select user_id from activity_items where entity_id=:round and kind='ROUND_REMINDER'")
                .param("round", round).query(UUID.class).list()).containsExactly(waiting);
        String feed = "/v1/activity/feed?view=NOTIFICATIONS";
        http.perform(get(feed).with(as(waiting))).andExpect(status().isOk())
                .andExpect(jsonPath("$.items[?(@.kind == 'ROUND_REMINDER')]").isEmpty());
        http.perform(get(feed).with(as(waiting)).param("includeRoundDelivery", "true")).andExpect(status().isOk())
                .andExpect(jsonPath("$.items[?(@.kind == 'ROUND_REMINDER')].pending").value(contains(true)));

        castRoundVote(waiting, round, 2);
        http.perform(get(feed).with(as(waiting)).param("includeRoundDelivery", "true")).andExpect(status().isOk())
                .andExpect(jsonPath("$.items[?(@.kind == 'ROUND_REMINDER')]").isEmpty());
    }

    private void castRoundVote(UUID voter, UUID round, int expectedVotes) throws Exception {
        UUID question = jdbc.sql("select id from round_questions where round_id=:round")
                .param("round", round).query(UUID.class).single();
        var ballot = Map.of("scores", List.of(Map.of("questionId", question, "score", 2)));
        http.perform(put("/v1/rounds/{id}/ballot", round).with(as(voter)).contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(ballot))).andExpect(status().isOk());
        roundSummaries.refreshPending();
        http.perform(get("/v1/rounds/{id}/results", round).with(as(voter))).andExpect(status().isOk())
                .andExpect(jsonPath("$.summary.votedCount").value(expectedVotes));
    }

    @Test
    void activityReadStateSyncsAcrossSessionsWithoutTouchingOtherAccountsOrHiddenItems() throws Exception {
        UUID owner = profile(UUID.randomUUID(), "read_owner");
        UUID recipient = profile(UUID.randomUUID(), "read_recipient");
        UUID round = round(owner, recipient);
        UUID hidden = round(owner, recipient);
        activity.add(recipient, "ROUND_INVITE", round, false);
        activity.add(recipient, "ROUND_INVITE", hidden, false);
        activity.add(owner, "FIRST_BALLOT", round, false);
        UUID item = jdbc.sql("select id from activity_items where user_id = :user and entity_id = :round")
                .param("user", recipient).param("round", round).query(UUID.class).single();
        UUID hiddenItem = jdbc.sql("select id from activity_items where user_id = :user and entity_id = :round")
                .param("user", recipient).param("round", hidden).query(UUID.class).single();
        UUID ownerItem = jdbc.sql("select id from activity_items where user_id = :user and entity_id = :round")
                .param("user", owner).param("round", round).query(UUID.class).single();
        jdbc.sql("update round_recipients set status = 'DECLINED' where round_id = :round and user_id = :user")
                .param("round", hidden).param("user", recipient).update();
        var firstPhone = as(recipient);
        var secondPhone = jwt().jwt(token -> token.subject(recipient.toString()).claim("sid", UUID.randomUUID().toString()));
        String count = "/v1/activity/unread-count";
        String read = "/v1/activity/{id}/read";
        String feed = "/v1/activity/feed?view=NOTIFICATIONS";

        http.perform(get(count)).andExpect(status().isUnauthorized());
        http.perform(get(count).with(secondPhone)).andExpect(status().isOk())
                .andExpect(jsonPath("$.unreadCount").value(1));
        http.perform(get(feed).with(firstPhone)).andExpect(status().isOk())
                .andExpect(jsonPath("$.items[0].entityId").value(round.toString()))
                .andExpect(jsonPath("$.items[0].unread").value(true));
        http.perform(put(read, item).with(as(owner))).andExpect(status().isNoContent());
        http.perform(put(read, ownerItem).with(firstPhone)).andExpect(status().isNoContent());
        http.perform(get(count).with(as(owner))).andExpect(status().isOk())
                .andExpect(jsonPath("$.unreadCount").value(1));
        http.perform(put(read, hiddenItem).with(firstPhone)).andExpect(status().isNoContent());
        http.perform(get(count).with(firstPhone)).andExpect(status().isOk())
                .andExpect(jsonPath("$.unreadCount").value(1));

        http.perform(put(read, item).with(firstPhone)).andExpect(status().isNoContent());
        var storedRead = jdbc.sql("select read_at from activity_items where user_id = :user and entity_id = :round")
                .param("user", recipient).param("round", round).query(OffsetDateTime.class).single();
        http.perform(put(read, item).with(secondPhone)).andExpect(status().isNoContent());
        http.perform(get(count).with(secondPhone)).andExpect(status().isOk())
                .andExpect(jsonPath("$.unreadCount").value(0));
        http.perform(get(feed).with(secondPhone)).andExpect(status().isOk())
                .andExpect(jsonPath("$.items[0].unread").value(false));
        assertThat(jdbc.sql("select read_at from activity_items where user_id = :user and entity_id = :round")
                .param("user", recipient).param("round", round).query(OffsetDateTime.class).single()).isEqualTo(storedRead);
        assertThat(jdbc.sql("select read_at is null from activity_items where user_id = :user and entity_id = :round")
                .param("user", recipient).param("round", hidden).query(Boolean.class).single()).isTrue();
    }

    @Test
    void openingInboxMarksAllVisiblePagesAndKeepsLaterArrivalsUnread() throws Exception {
        UUID recipient = profile(UUID.randomUUID(), "inbox_recipient");
        UUID other = profile(UUID.randomUUID(), "inbox_other");
        jdbc.sql("""
                with rounds_for_inbox as (
                    insert into rounds(owner_id, title, status, closes_at)
                    select :recipient, 'Inbox fixture ' || n, 'OPEN', now() + interval '1 day'
                    from generate_series(1,105) n returning id
                )
                insert into activity_items(user_id, kind, entity_id)
                select :recipient, 'FIRST_BALLOT', id from rounds_for_inbox
                """).param("recipient", recipient).update();
        UUID hidden = round(other, recipient);
        activity.add(recipient, "ROUND_INVITE", hidden, false);
        activity.add(other, "FIRST_BALLOT", hidden, false);
        jdbc.sql("update round_recipients set status = 'DECLINED' where round_id = :round and user_id = :user")
                .param("round", hidden).param("user", recipient).update();
        String open = "/v1/activity/inbox/open";
        String count = "/v1/activity/unread-count";
        String feed = "/v1/activity/feed";

        http.perform(post(open)).andExpect(status().isUnauthorized());
        http.perform(get(feed).param("view", "NOTIFICATIONS").with(as(recipient))).andExpect(status().isOk())
                .andExpect(jsonPath("$.items[0].unread").value(true));
        http.perform(get(count).with(as(recipient))).andExpect(jsonPath("$.unreadCount").value(105));

        var first = http.perform(post(open).with(as(recipient))).andExpect(status().isOk())
                .andExpect(jsonPath("$.items[0].unread").value(false)).andReturn();
        var page = json.readTree(first.getResponse().getContentAsString());
        String firstStamp = page.path("markedReadAt").asText();
        assertThat(firstStamp).isNotBlank();
        assertThat(page.path("items").get(0).path("readAt").asText()).isEqualTo(firstStamp);
        http.perform(get(feed).param("view", "NOTIFICATIONS").param("cursor", page.path("nextCursor").asText())
                .with(as(recipient))).andExpect(status().isOk())
                .andExpect(jsonPath("$.items[0].readAt").value(firstStamp));
        http.perform(get(count).with(as(recipient))).andExpect(jsonPath("$.unreadCount").value(0));
        http.perform(get(count).with(as(other))).andExpect(jsonPath("$.unreadCount").value(1));
        assertThat(jdbc.sql("select read_at is null from activity_items where user_id = :user and entity_id = :round")
                .param("user", recipient).param("round", hidden).query(Boolean.class).single()).isTrue();

        UUID later = round(recipient, other);
        activity.add(recipient, "FIRST_BALLOT", later, false);
        http.perform(get(feed).param("view", "NOTIFICATIONS").with(as(recipient))).andExpect(status().isOk())
                .andExpect(jsonPath("$.items[0].entityId").value(later.toString()))
                .andExpect(jsonPath("$.items[0].unread").value(true));
        http.perform(get(count).with(as(recipient))).andExpect(jsonPath("$.unreadCount").value(1));
        var second = http.perform(post(open).with(as(recipient))).andExpect(status().isOk())
                .andExpect(jsonPath("$.items[0].unread").value(false)).andReturn();
        var nextPage = json.readTree(second.getResponse().getContentAsString());
        assertThat(nextPage.path("markedReadAt").asText()).isNotBlank().isNotEqualTo(firstStamp);
        assertThat(nextPage.path("items").get(0).path("readAt").asText()).isEqualTo(nextPage.path("markedReadAt").asText());
        assertThat(nextPage.path("items").get(1).path("readAt").asText()).isEqualTo(firstStamp);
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

    @Test
    void subscriptionsFollowEachPhoneAndDeletionClearsEveryDelivery() throws Exception {
        UUID owner = profile(UUID.randomUUID(), "push_owner");
        UUID host = profile(UUID.randomUUID(), "push_host");
        UUID first = UUID.randomUUID(), second = UUID.randomUUID();
        var firstSession = as(owner);
        var newSession = jwt().jwt(token -> token.subject(owner.toString())
                .claim("sid", UUID.randomUUID().toString()).claim("session_end", Instant.now().plusSeconds(3600).toString()));
        subscribe(first, firstSession, "first");
        subscribe(second, newSession, "second");
        http.perform(get("/v1/devices/{id}", first).with(as(host))).andExpect(status().isOk())
                .andExpect(jsonPath("$.registered").value(false));
        UUID invite = round(host, owner);
        activity.add(owner, "ROUND_INVITE", invite);
        assertThat(intentCount()).isOne();
        assertThat(jdbc.sql("select count(*) from push_deliveries").query(Long.class).single()).isZero();
        http.perform(delete("/v1/devices/{id}", first).with(firstSession)).andExpect(status().isNoContent());
        assertThat(intentCount()).isOne();
        http.perform(get("/v1/devices/{id}", second).with(newSession)).andExpect(status().isOk())
                .andExpect(jsonPath("$.registered").value(true));
        subscribe(first, firstSession, "rotated");
        subscribe(first, newSession, "rotated");
        http.perform(get("/v1/devices/{id}", first).with(firstSession)).andExpect(status().isOk())
                .andExpect(jsonPath("$.registered").value(false));
        http.perform(delete("/v1/devices/{id}", first).with(firstSession)).andExpect(status().isNoContent());
        UUID departing = UUID.randomUUID();
        subscribe(departing, firstSession, "departing");
        UUID unbound = jdbc.sql("""
                insert into push_devices(id, user_id, token) values (gen_random_uuid(), :owner, 'legacy-fixture') returning id
                """).param("owner", owner).query(UUID.class).single();
        http.perform(delete("/v1/me/session").with(jwt().jwt(token -> token.subject(owner.toString())
                .claim("sid", owner.toString()).claim("session_end", Instant.now().plusSeconds(3600).toString())
                .expiresAt(Instant.now().plusSeconds(300))))).andExpect(status().isNoContent());
        http.perform(get("/v1/devices/{id}", departing).with(newSession)).andExpect(status().isOk())
                .andExpect(jsonPath("$.registered").value(false));
        http.perform(get("/v1/devices/{id}", unbound).with(newSession)).andExpect(status().isOk())
                .andExpect(jsonPath("$.registered").value(false));
        http.perform(get("/v1/devices/{id}", first).with(newSession)).andExpect(status().isOk())
                .andExpect(jsonPath("$.registered").value(true));
        // Model a second intent already expanded by the separate sender. The first intent is still pending.
        UUID expanded = round(host, owner);
        activity.add(owner, "ROUND_INVITE", expanded);
        assertThat(jdbc.sql("""
                with expanded as (
                    delete from notification_intents i using activity_items a
                    where i.activity_id = a.id and a.entity_id = :round and a.user_id = :owner
                    returning i.activity_id
                )
                insert into push_deliveries(activity_id, device_id)
                select e.activity_id, d.id from expanded e cross join push_devices d where d.user_id = :owner
                """).param("round", expanded).param("owner", owner).update()).isEqualTo(2);
        for (String category : java.util.List.of("friendActivity", "roundInvites", "roundUpdates")) {
            http.perform(patch("/v1/notification-preferences").with(newSession).contentType(MediaType.APPLICATION_JSON)
                    .content(json.writeValueAsString(Map.of("category", category, "enabled", false))))
                    .andExpect(status().isOk());
        }
        var muted = round(host, owner);
        activity.add(owner, "ROUND_INVITE", muted);
        assertThat(intentCount()).isOne();
        http.perform(get("/v1/notification-preferences").with(newSession)).andExpect(status().isOk())
                .andExpect(jsonPath("$.friendActivity").value(false)).andExpect(jsonPath("$.roundInvites").value(false))
                .andExpect(jsonPath("$.roundUpdates").value(false));
        http.perform(get("/v1/activity").with(newSession)).andExpect(status().isOk())
                .andExpect(jsonPath("$[?(@.entityId == '" + muted + "')]").isNotEmpty());
        http.perform(delete("/v1/me").with(jwt().jwt(token -> token.subject(owner.toString())
                .claim("sid", UUID.randomUUID().toString()).claim("email_code_at", java.util.List.of(Instant.now().toString())))))
                .andExpect(status().isNoContent());
        assertThat(intentCount()).isZero();
        assertThat(jdbc.sql("select count(*) from push_deliveries").query(Long.class).single()).isZero();
        assertThat(jdbc.sql("select count(*) from push_devices").query(Long.class).single()).isZero();
        assertThat(jdbc.sql("select count(*) from notification_preferences").query(Long.class).single()).isZero();
        http.perform(put("/v1/devices/{id}", second).with(newSession).contentType(MediaType.APPLICATION_JSON)
                .content("{\"fcmToken\":\"late-refresh\"}")).andExpect(status().isForbidden());
    }

    @Test
    void expiredSessionCannotRefreshAndCleanupPreservesTheOtherPhone() throws Exception {
        UUID owner = profile(UUID.randomUUID(), "expiry_owner");
        UUID first = UUID.randomUUID(), second = UUID.randomUUID();
        var end = Instant.now().plusSeconds(600).truncatedTo(java.time.temporal.ChronoUnit.SECONDS);
        var session = jwt().jwt(token -> token.subject(owner.toString()).claim("sid", owner.toString())
                .claim("session_end", end.toString()));
        subscribe(first, session, "first");
        subscribe(second, as(owner), "second");
        assertThat(jdbc.sql("select expires_at from push_devices where id=:id").param("id", first)
                .query((row, i) -> row.getTimestamp(1).toInstant()).single()).isEqualTo(end);
        jdbc.sql("update push_devices set expires_at=now() where id=:id").param("id", first).update();
        http.perform(get("/v1/devices/{id}", first).with(session)).andExpect(status().isOk())
                .andExpect(jsonPath("$.registered").value(false));
        var expired = jwt().jwt(token -> token.subject(owner.toString()).claim("sid", owner.toString())
                .claim("session_end", Instant.now().minusSeconds(1).toString()));
        http.perform(put("/v1/devices/{id}", first).with(expired).contentType(MediaType.APPLICATION_JSON)
                .content("{\"fcmToken\":\"late\"}")).andExpect(status().isForbidden());
        context.getBean(SessionRevocations.class).purgeExpired();
        assertThat(jdbc.sql("select id from push_devices").query(UUID.class).list()).containsExactly(second);
    }

    private long intentCount() {
        return jdbc.sql("select count(*) from notification_intents").query(Long.class).single();
    }

    private void subscribe(UUID device, RequestPostProcessor session, String token) throws Exception {
        http.perform(put("/v1/devices/{id}", device).with(session).contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(Map.of("fcmToken", token)))).andExpect(status().isNoContent());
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

    @Test
    void productChoiceIsSharedAndOldRevisionsCannotResumeCollection() throws Exception {
        UUID owner = profile(UUID.randomUUID(), "analytics_tester");
        UUID other = profile(UUID.randomUUID(), "analytics_other");
        String path = "/v1/me/product-analytics";
        http.perform(get(path).with(as(owner))).andExpect(jsonPath("$.decided").value(false));
        var consent = http.perform(put(path).with(as(owner)).contentType(MediaType.APPLICATION_JSON)
                .content("{\"enabled\":true,\"noticeVersion\":3}")).andExpect(status().isOk()).andReturn();
        String revision = json.readTree(consent.getResponse().getContentAsString()).get("revision").asString();
        var occurred = jdbc.sql("select changed_at from product_consent where account_id=:id")
                .param("id", owner).query(java.time.OffsetDateTime.class).single().minusSeconds(1);
        var event = Map.of("revision",revision,"id",UUID.randomUUID(),"name","COMPOSER_OPEN",
                "platform","IOS","build","1.0.0","occurredAt",occurred.toString());
        String payload = json.writeValueAsString(event);
        String events = "/v1/product-analytics/events";
        http.perform(post(events).with(as(other)).contentType(MediaType.APPLICATION_JSON).content(payload))
                .andExpect(status().isForbidden());
        http.perform(post(events).with(as(owner)).contentType(MediaType.APPLICATION_JSON)
                .content(payload.replace("COMPOSER_OPEN","PRIVATE_TEXT"))).andExpect(status().isBadRequest());
        http.perform(post(events).with(as(owner)).contentType(MediaType.APPLICATION_JSON)
                .content(payload.replace("{","{\"description\":\"test\","))).andExpect(status().isBadRequest());
        for (int attempt=0;attempt<2;attempt++) {
            http.perform(post(events).with(as(owner)).contentType(MediaType.APPLICATION_JSON).content(payload))
                    .andExpect(status().isNoContent());
        }
        assertThat(jdbc.sql("select count(*) from product_export").query(Long.class).single()).isEqualTo(1);
        UUID audience = UUID.fromString(json.readTree(consent.getResponse().getContentAsString()).get("analyticsId").asString());
        UUID pendingRevision = jdbc.sql("select revision from product_export_pending where audience_id=:id")
                .param("id", audience).query(UUID.class).single();
        var secondPhone = jwt().jwt(token -> token.subject(owner.toString()).claim("sid",UUID.randomUUID().toString())
                .claim("session_end",Instant.now().plusSeconds(3600).toString()));
        http.perform(get(path).with(secondPhone)).andExpect(jsonPath("$.revision").value(revision));
        var off = http.perform(put(path).with(secondPhone).contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(Map.of("revision",revision,"enabled",false,"noticeVersion",3))))
                .andExpect(status().isOk()).andReturn();
        assertThat(jdbc.sql("select count(*) from product_events").query(Long.class).single()).isZero();
        assertThat(jdbc.sql("delete from product_export_pending where audience_id=:id and revision=:old")
                .param("id", audience).param("old", pendingRevision).update()).isZero();
        assertThat(jdbc.sql("select count(*) from product_export_pending where audience_id=:id")
                .param("id", audience).query(Long.class).single()).isOne();
        var offRevision = json.readTree(off.getResponse().getContentAsString()).get("revision").asString();
        http.perform(put(path).with(as(owner)).contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(Map.of("enabled",true,"revision",revision,"noticeVersion",3))))
                .andExpect(status().isConflict());
        http.perform(put(path).with(as(owner)).contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(Map.of("enabled",true,"revision",offRevision,"noticeVersion",3))))
                .andExpect(status().isOk());
        http.perform(post(events).with(as(owner)).contentType(MediaType.APPLICATION_JSON).content(payload))
                .andExpect(status().isForbidden());
    }

    @Test
    void expandedNotificationNoticeRequiresRenewalAndPreservesPriorDeclines() throws Exception {
        UUID granted = profile(UUID.randomUUID(),"prior_grant");
        UUID declined = profile(UUID.randomUUID(),"prior_decline");
        jdbc.sql("""
                insert into product_consent(account_id,enabled,notice_version) values(:granted,true,1),(:declined,false,1)
                """).param("granted",granted).param("declined",declined).update();
        String path = "/v1/me/product-analytics";
        http.perform(get(path).with(as(granted))).andExpect(jsonPath("$.enabled").value(false))
                .andExpect(jsonPath("$.decided").value(false)).andExpect(jsonPath("$.analyticsId").doesNotExist());
        http.perform(get(path).with(as(declined))).andExpect(jsonPath("$.enabled").value(false))
                .andExpect(jsonPath("$.decided").value(true));
        assertThat(jdbc.sql("select count(*) from measured_accounts").query(Integer.class).single()).isZero();
    }

    @Test
    void notificationJourneyBelongsToOneGrantAndOneAuthorizedDestination() throws Exception {
        UUID host = profile(UUID.randomUUID(),"push_host");
        UUID voter = profile(UUID.randomUUID(),"push_voter");
        UUID a = round(host,voter), b = round(host,voter);
        UUID dispatch = UUID.randomUUID();
        String path="/v1/me/product-analytics";
        var choice = http.perform(put(path).with(as(voter)).contentType(MediaType.APPLICATION_JSON)
                .content("{\"enabled\":true,\"noticeVersion\":3}")).andExpect(status().isOk()).andReturn();
        var body = json.readTree(choice.getResponse().getContentAsString());
        UUID audience = UUID.fromString(body.get("analyticsId").asString());
        UUID revision = UUID.fromString(body.get("revision").asString());
        assertThat(audience).isNotEqualTo(voter);
        jdbc.sql("""
                with activity as (insert into activity_items(user_id,kind,entity_id)
                    values(:voter,'ROUND_INVITE',:round) returning id)
                insert into product_push_receipts(dispatch_id,audience_id,activity_id) select :id,:audience,id from activity
                """).param("voter",voter).param("id",dispatch).param("audience",audience).param("round",a).update();
        Instant tap = Instant.now().truncatedTo(java.time.temporal.ChronoUnit.MILLIS);
        notificationEvent(voter,revision,dispatch,b,"PUSH_OPEN",tap);
        assertThat(jdbc.sql("select count(opened_at) from product_push_receipts").query(Integer.class).single()).isZero();
        notificationEvent(voter,revision,dispatch,a,"PUSH_OPEN",tap.plusSeconds(1));
        var firstReceipt = jdbc.sql("select received_at from product_push_receipts").query(OffsetDateTime.class).single();
        notificationEvent(voter,revision,dispatch,a,"PUSH_OPEN",tap);
        assertThat(jdbc.sql("select received_at from product_push_receipts").query(OffsetDateTime.class).single())
                .isEqualTo(firstReceipt);
        submitVoteFromInvite(voter,b,revision,dispatch);
        assertThat(jdbc.sql("select count(ballot_id) from product_push_receipts").query(Integer.class).single()).isZero();
        notificationEvent(voter,revision,dispatch,a,"PUSH_BALLOT_READY",tap);
        submitVoteFromInvite(voter,a,revision,dispatch);
        submitVoteFromInvite(voter,a,revision,dispatch);
        jdbc.sql("update product_push_receipts set accepted_at=now()").update();
        assertThat(jdbc.sql("select name from product_export where audience_id=:id").param("id",audience)
                .query(String.class).list()).containsExactlyInAnyOrder("VOTE_SUBMITTED","VOTE_SUBMITTED","PUSH_OPENED_ROUND_INVITE",
                        "PUSH_ACCEPTED_ROUND_INVITE","PUSH_BALLOT_READY_ROUND_INVITE","PUSH_VOTE_ROUND_INVITE");
        jdbc.sql("update rounds set status='DELETED' where id=:id").param("id",a).update();
        notificationEvent(voter,revision,dispatch,a,"PUSH_OPEN",tap.minusSeconds(5));
        assertThat(jdbc.sql("select opened_at from product_push_receipts").query(java.time.OffsetDateTime.class)
                .single().toInstant().toEpochMilli()).isEqualTo(tap.toEpochMilli());
        http.perform(put(path).with(as(voter)).contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(Map.of("enabled",false,"noticeVersion",3,"revision",revision))))
                .andExpect(status().isOk()).andExpect(jsonPath("$.analyticsId").doesNotExist());
        assertThat(jdbc.sql("select count(*) from product_push_receipts").query(Integer.class).single()).isZero();
        assertThat(jdbc.sql("select count(*) from product_export").query(Integer.class).single()).isZero();
    }

    @Test
    void hostRetainsScoresWhenAVotersProfileNeedsRepair() throws Exception {
        UUID host = profile(UUID.randomUUID(), "history_host");
        UUID voter = profile(UUID.randomUUID(), "history_voter");
        UUID round = round(host, voter);
        submitVoteFromInvite(voter, round, UUID.randomUUID(), UUID.randomUUID());
        jdbc.sql("update accounts set username=null where id=:id").param("id", voter).update();
        http.perform(get("/v1/rounds/{id}/results", round).with(as(host))).andExpect(status().isOk())
                .andExpect(jsonPath("$.summary.votedCount").value(1)).andExpect(jsonPath("$.ballots").isEmpty());
        jdbc.sql("update accounts set username='history_voter', suspended_at=now() where id=:id")
                .param("id", voter).update();
        http.perform(get("/v1/rounds/{id}/results", round).with(as(host))).andExpect(status().isOk())
                .andExpect(jsonPath("$.summary.votedCount").value(1))
                .andExpect(jsonPath("$.ballots[0].voter.username").value("history_voter"));
    }

    @Test
    void queuedReadinessCanArriveAfterTheVote() throws Exception {
        var host = profile(UUID.randomUUID(),"readiness_host");
        var voter = profile(UUID.randomUUID(),"readiness_voter");
        var round = round(host,voter);
        var revision = jdbc.sql("""
                insert into product_consent(account_id,enabled,notice_version,changed_at)
                values (:voter,true,2,now()-interval '1 minute') returning revision
                """).param("voter",voter).query(UUID.class).single();
        submitVoteFromInvite(voter,round,revision,UUID.randomUUID());
        var submitted = jdbc.sql("select submitted_at from ballots where round_id=:round and voter_id=:voter")
                .param("round", round).param("voter", voter).query(OffsetDateTime.class).single()
                .toInstant().truncatedTo(java.time.temporal.ChronoUnit.MILLIS);
        // The stored submission is the ordering boundary even if the host and database clocks differ.
        var observed = submitted.minusMillis(1);
        for (var time : java.util.List.of(observed, submitted.plusMillis(1))) {
            var event = Map.of("id",UUID.randomUUID(),"name","BALLOT_READY_FAST","revision",revision,
                    "platform","IOS","build","1.0.0","occurredAt",time.toString(),"roundId",round,"visitId",UUID.randomUUID());
            http.perform(post("/v1/product-analytics/events").with(as(voter)).contentType(MediaType.APPLICATION_JSON)
                    .content(json.writeValueAsString(event))).andExpect(status().isNoContent());
        }
        assertThat(jdbc.sql("select occurred_at from product_events").query(OffsetDateTime.class).single().toInstant()
                .toEpochMilli()).isEqualTo(observed.toEpochMilli());
    }

    @Test
    void weeklyReportUsesRetainedHistoryAndCountsEarlyTapsAtTheSnapshot() throws Exception {
        var voter = profile(UUID.randomUUID(), "report_voter");
        var audience = jdbc.sql("""
                insert into product_consent(account_id,enabled,notice_version,changed_at)
                values (:voter,true,2,now()-interval '10 days') returning audience_id
                """).param("voter",voter).query(UUID.class).single();
        var activityId = jdbc.sql("""
                insert into activity_items(user_id,kind,entity_id) values (:voter,'ROUND_INVITE',gen_random_uuid()) returning id
                """).param("voter",voter).query(UUID.class).single();
        var day = OffsetDateTime.now(ZoneOffset.UTC).toLocalDate().minusDays(5).atTime(12,0).atOffset(ZoneOffset.UTC);
        var cutoff = day.plusDays(4);
        var host = profile(UUID.randomUUID(), "repeat_host");
        jdbc.sql("""
                insert into product_consent(account_id,enabled,notice_version,changed_at)
                values (:host,true,2,now()-interval '120 days')
                """).param("host",host).update();
        var firstRetained = day.minusDays(40);
        for (var publication : java.util.List.of(day.minusDays(100),firstRetained,firstRetained.plusDays(7))) {
            var publishedRound = round(host,voter);
            jdbc.sql("update rounds set collection_enabled=true,created_at=:publication where id=:id")
                    .param("publication",publication).param("id",publishedRound).update();
        }
        jdbc.sql("""
                insert into product_push_receipts(dispatch_id,audience_id,activity_id,prepared_at,accepted_at,opened_at,received_at)
                select gen_random_uuid(), :audience, :activity, ack-interval '5 minutes', ack, tap, receipt
                from (values
                  (:day::timestamptz,:day::timestamptz-interval '2 minutes',:day::timestamptz),
                  (:day,:day::timestamptz+interval '25 hours',:day::timestamptz+interval '25 hours'),
                  (:day,null,null),
                  (:cutoff::timestamptz-interval '1 minute',:cutoff::timestamptz+interval '10 seconds',:cutoff::timestamptz)
                ) times(ack,tap,receipt)
                """).param("audience",audience).param("activity",activityId).param("day",day).param("cutoff",cutoff).update();
        var report = Path.of("../scripts/analytics/beta-product-loop.sql").toAbsolutePath().normalize();
        postgres.copyFileToContainer(MountableFile.forHostPath(report),"/tmp/product-report.sql");
        var result = postgres.execInContainer("psql","-XqAt","-U",postgres.getUsername(),"-d",postgres.getDatabaseName(),
                "-v","schema=howuliking","-v","as_of=" + cutoff,"-f","/tmp/product-report.sql");
        assertThat(result.getExitCode()).as(result.getStderr()).isZero();
        var hostWeek = firstRetained.toLocalDate().with(java.time.DayOfWeek.MONDAY);
        assertThat(result.getStdout()).contains(hostWeek + "|1|1|1.000", day.toLocalDate() + "|ROUND_INVITE|3|2|1|1|0.333|1|0|",
                cutoff.toLocalDate() + "|ROUND_INVITE|1|0|0|0||0|0|");
    }

    private void submitVoteFromInvite(UUID voter, UUID round, UUID revision, UUID dispatch) throws Exception {
        UUID question = jdbc.sql("select id from round_questions where round_id=:round").param("round",round).query(UUID.class).single();
        var ballot = Map.of("scores",java.util.List.of(Map.of("questionId",question,"score",2)),
                "notificationAttribution",Map.of("dispatchId",dispatch,"revision",revision));
        http.perform(put("/v1/rounds/{id}/ballot",round).with(as(voter)).contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(ballot))).andExpect(status().isOk());
    }

    private void notificationEvent(UUID owner, UUID revision, UUID dispatch, UUID destination,
                                   String name, Instant time) throws Exception {
        var event = Map.of("id",UUID.randomUUID(),"revision",revision,"name",name,"platform","IOS","build","1.0.0",
                "occurredAt",time,"dispatchId",dispatch,"notificationKind","ROUND_INVITE","destinationId",destination);
        http.perform(post("/v1/product-analytics/events").with(as(owner)).contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(event))).andExpect(status().isNoContent());
    }

    @Test
    void onlyRetainedStepsAndCommittedActionsDuringTheCurrentGrantAreMeasured() throws Exception {
        UUID host = profile(UUID.randomUUID(), "measured_host");
        UUID voter = profile(UUID.randomUUID(), "measured_voter");
        UUID before = round(host, voter);
        jdbc.sql("insert into ballots(round_id,voter_id) values (:round,:voter)")
                .param("round", before).param("voter", voter).update();
        jdbc.sql("insert into product_consent(account_id,enabled,notice_version) values (:host,true,2),(:voter,true,2)")
                .param("host", host).param("voter", voter).update();
        UUID paused = round(host, voter);
        jdbc.sql("insert into ballots(round_id,voter_id) values (:round,:voter)")
                .param("round", paused).param("voter", voter).update();
        UUID after = round(host, voter);
        jdbc.sql("update rounds set collection_enabled=true where id=:round").param("round", after).update();
        jdbc.sql("insert into ballots(round_id,voter_id,collection_enabled) values (:round,:voter,true)")
                .param("round", after).param("voter", voter).update();
        assertThat(jdbc.sql("select count(*) from product_export").query(Long.class).single()).isEqualTo(2);
        jdbc.sql("""
                insert into product_events(account_id,event_id,name,platform,build,occurred_at)
                select :host, gen_random_uuid(), 'BELL_OPEN', 'IOS', '1.0.0', now() - age
                from (values (interval '90 days'), (interval '89 days')) sample(age)
                """).param("host", host).update();
        context.getBean(ProductAnalyticsController.class).expire();
        assertThat(jdbc.sql("select count(*) from product_events").query(Long.class).single()).isOne();
        jdbc.sql("delete from product_consent where account_id=:host").param("host", host).update();
        assertThat(jdbc.sql("select name from product_export").query(String.class).list())
                .containsExactly("VOTE_SUBMITTED");
    }

    @Test
    void friendLinkMeasurementRequiresAnEnabledAcceptanceAndCurrentGrant() throws Exception {
        UUID host = profile(UUID.randomUUID(), "link_host");
        UUID voter = profile(UUID.randomUUID(), "link_voter");
        jdbc.sql("insert into product_consent(account_id,enabled,notice_version) values (:voter,true,2)")
                .param("voter", voter).update();
        jdbc.sql("""
                insert into friend_links(token_hash,creator_id,accepted_by,accepted_at,expires_at)
                values ('paused-link',:host,:voter,now(),now()+interval '1 day')
                """).param("host",host).param("voter",voter).update();
        var response = http.perform(post("/v1/friend-links").with(as(host))).andExpect(status().isOk()).andReturn();
        String link = json.readTree(response.getResponse().getContentAsString()).get("url").asString().split("/f/")[1];
        http.perform(post("/v1/friend-links/{token}/accept",link).with(as(voter))).andExpect(status().isOk());
        assertThat(jdbc.sql("select count(*) from measured_friend_links").query(Long.class).single()).isOne();
        jdbc.sql("update product_consent set enabled=false where account_id=:voter").param("voter",voter).update();
        assertThat(jdbc.sql("select count(*) from measured_friend_links").query(Long.class).single()).isZero();
    }

    @Test
    void directoryKeepsSearchRatingsAndAnEditionSpecificSourceConsistent() throws Exception {
        UUID author = profile(UUID.randomUUID(), "edition_author");
        UUID reader = profile(UUID.randomUUID(), "edition_reader");
        String body = """
                {"name":"Karaoke night","description":"Rate the evening","questions":["Song choice","Sound"],
                 "tagIds":["karaoke","friends","music"]}
                """;
        String id = json.readTree(http.perform(post("/v1/templates").with(as(author)).contentType(MediaType.APPLICATION_JSON)
                .content(body)).andExpect(status().isOk()).andReturn().getResponse().getContentAsString()).get("id").asString();
        var directory = "/v1/template-directory";
        String stats = directory + "/authors/EDITION_AUTHOR/stats";
        http.perform(get(directory)).andExpect(status().isUnauthorized());
        http.perform(get(stats)).andExpect(status().isUnauthorized());
        var link = http.perform(put("/v1/templates/{id}/visibility", id).with(as(author)).contentType(MediaType.APPLICATION_JSON)
                .content("{\"visibility\":\"LINK\"}")).andExpect(status().isOk()).andReturn();
        String share = json.readTree(link.getResponse().getContentAsString()).get("shareId").asString();
        String detail = "/v1/public/templates/" + share;
        http.perform(get(directory).with(as(reader)).param("q","kara")).andExpect(jsonPath("$.items").isEmpty());
        http.perform(put(detail + "/rating").with(as(reader)).contentType(MediaType.APPLICATION_JSON).content("{\"stars\":5}"))
                .andExpect(status().isNotFound());
        http.perform(put("/v1/templates/{id}/visibility", id).with(as(author)).contentType(MediaType.APPLICATION_JSON)
                .content("{\"visibility\":\"LISTED\"}")).andExpect(status().isOk());
        http.perform(get(directory + "/tags").with(as(reader))).andExpect(status().isOk())
                .andExpect(jsonPath("$[?(@.id == 'night')].groupName").value(contains("Time of day")))
                .andExpect(jsonPath("$[?(@.id == 'music')].groupName").value(contains("Games & entertainment")));
        http.perform(get(directory).with(as(reader)).param("q","karaoke ni").param("tags","friends,music"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items[0].questionCount").value(2))
                .andExpect(jsonPath("$.items[0].questions").doesNotExist());
        http.perform(get(directory).with(as(reader)).param("q","Song choice")).andExpect(jsonPath("$.items").isEmpty());
        var rating = put(detail + "/rating").with(as(reader)).contentType(MediaType.APPLICATION_JSON);
        http.perform(rating.content("{\"stars\":5}")).andExpect(status().isForbidden());
        http.perform(put(detail + "/save").with(as(reader))).andExpect(status().isNoContent());
        for (int stars : new int[]{5,5,4}) http.perform(rating.content("{\"stars\":" + stars + "}")).andExpect(status().isNoContent());
        for (int i=0; i<2; i++) http.perform(put(detail + "/favourite").with(as(reader))).andExpect(status().isNoContent());
        jdbc.sql("refresh materialized view template_rankings").update();
        http.perform(get(stats).with(as(reader))).andExpect(status().isOk())
                .andExpect(jsonPath("$.authorTemplateCount").value(1)).andExpect(jsonPath("$.authorRatingCount").value(1))
                .andExpect(jsonPath("$.authorStarSum").value(4));
        http.perform(get(directory).with(as(reader)).param("q","@edition_author").param("sort","rated").param("favourites","true"))
                .andExpect(jsonPath("$.authorRatingCount").value(1)).andExpect(jsonPath("$.authorStarSum").value(4))
                .andExpect(jsonPath("$.items[0].myRating").value(4)).andExpect(jsonPath("$.items[0].favouriteCount").value(1));
        http.perform(put("/v1/templates/{id}",id).with(as(author)).contentType(MediaType.APPLICATION_JSON)
                .content(body.replace("Sound","Timing"))).andExpect(status().isConflict());
        var copy = http.perform(post(detail + "/copy").with(as(reader))).andExpect(status().isOk())
                .andExpect(jsonPath("$.borrowed").value(true)).andReturn();
        String copyId=json.readTree(copy.getResponse().getContentAsString()).get("id").asString();
        http.perform(post(detail + "/copy").with(as(reader))).andExpect(jsonPath("$.id").value(copyId));
        String derived = body.replace("Sound","Timing").replace("{","{\"sourceId\":\"" + id + "\",");
        String fork=json.readTree(http.perform(post("/v1/templates").with(as(reader)).contentType(MediaType.APPLICATION_JSON)
                .content(derived)).andExpect(status().isOk()).andReturn().getResponse().getContentAsString()).get("id").asString();
        var forkLink=http.perform(put("/v1/templates/{id}/visibility",fork).with(as(reader)).contentType(MediaType.APPLICATION_JSON)
                .content("{\"visibility\":\"LISTED\"}")).andExpect(status().isOk()).andReturn();
        String forkToken=json.readTree(forkLink.getResponse().getContentAsString()).get("shareId").asString();
        http.perform(get("/v1/public/templates/{id}",forkToken).with(as(reader))).andExpect(jsonPath("$.sourceShareId").value(share));
        http.perform(put("/v1/blocks/{id}",author).with(as(reader))).andExpect(status().isNoContent());
        http.perform(get(detail).with(as(reader))).andExpect(status().isNotFound());
        http.perform(get(directory).with(as(reader)).param("q","@edition_author")).andExpect(jsonPath("$.items").isEmpty());
        http.perform(get(stats).with(as(reader))).andExpect(status().isOk())
                .andExpect(jsonPath("$.authorTemplateCount").value(0)).andExpect(jsonPath("$.authorRatingCount").value(0))
                .andExpect(jsonPath("$.authorStarSum").value(0));
        http.perform(get("/v1/public/templates/{id}",forkToken).with(as(reader))).andExpect(jsonPath("$.sourceShareId").doesNotExist());
        http.perform(get("/v1/templates/{id}",copyId).with(as(reader))).andExpect(jsonPath("$.questions[1]").value("Sound"));
        http.perform(delete("/v1/templates/{id}",id).with(as(author))).andExpect(status().isNoContent());
        http.perform(get("/v1/templates/{id}",fork).with(as(reader))).andExpect(jsonPath("$.questions[1]").value("Timing"));
    }

    @Test
    void paginationQueryEnumsKeepTheirWireValuesAndRejectUnknownValues() throws Exception {
        UUID viewer = profile(UUID.randomUUID(), "list_viewer");
        String rounds = "/v1/me/rounds";
        String discovery = "/v1/template-directory";
        String activity = "/v1/activity/feed";

        for (String sort : List.of("DATE", "COMPLETION", "AVERAGE", "")) {
            http.perform(get(rounds).with(as(viewer)).param("sort", sort)).andExpect(status().isOk());
        }
        http.perform(get(rounds).with(as(viewer))).andExpect(status().isOk());
        http.perform(get(rounds).with(as(viewer)).param("sort", "newest")).andExpect(status().isBadRequest());

        for (String sort : List.of("match", "newest", "rated", "used")) {
            http.perform(get(discovery).with(as(viewer)).param("sort", sort)).andExpect(status().isOk());
        }
        http.perform(get(discovery).with(as(viewer))).andExpect(status().isOk());
        http.perform(get(discovery).with(as(viewer)).param("sort", "RATED")).andExpect(status().isBadRequest());

        for (String view : List.of("ACTIVE_VOTING", "PENDING", "HISTORY", "NOTIFICATIONS", "SUBMITTED_VOTES")) {
            http.perform(get(activity).with(as(viewer)).param("view", view)).andExpect(status().isOk());
        }
        http.perform(get(activity).with(as(viewer))).andExpect(status().isBadRequest());
        http.perform(get(activity).with(as(viewer)).param("view", "")).andExpect(status().isBadRequest());
        http.perform(get(activity).with(as(viewer)).param("view", "all")).andExpect(status().isBadRequest());
    }

    @Test
    void listingIsAtomicAndDirectoryCursorsBelongToOneViewerAndFilter() throws Exception {
        UUID owner = profile(UUID.randomUUID(), "atomic_author");
        UUID viewer = profile(UUID.randomUUID(), "cursor_viewer");
        String body = """
                {"visibility":"LISTED","name":"Catalog edition","description":"A shared edition","questions":["Sound"]}
                """;
        var create = post("/v1/templates").with(as(owner)).header("Idempotency-Key", "atomic-publish")
                .contentType(MediaType.APPLICATION_JSON);
        http.perform(create.content(body.replace("A shared edition", ""))).andExpect(status().isBadRequest());
        var published = http.perform(create.content(body)).andExpect(status().isOk())
                .andExpect(jsonPath("$.listed").value(true)).andReturn();
        String id = json.readTree(published.getResponse().getContentAsString()).get("id").asString();
        http.perform(create.content(body)).andExpect(jsonPath("$.id").value(id));
        var edits = body.replace("Catalog edition", "Wrong title").replace("A shared edition", "");
        http.perform(put("/v1/templates/{id}", id).with(as(owner))
                .param("expectedRevision", json.readTree(published.getResponse().getContentAsString()).get("editRevision").asString())
                .contentType(MediaType.APPLICATION_JSON).content(edits)).andExpect(status().isBadRequest());
        http.perform(get("/v1/templates/{id}", id).with(as(owner))).andExpect(jsonPath("$.name").value("Catalog edition"));
        jdbc.sql("""
                insert into templates(owner_id,name,description,visibility,public_token,listed,first_listed_at)
                select :owner,'Catalog edition ' || n,'Shared','PUBLIC',gen_random_uuid()::text,true,now()
                from generate_series(1,20) n
                """).param("owner", owner).update();
        String path = "/v1/template-directory";
        var first = http.perform(get(path).with(as(viewer)).param("q", "catalog").param("sort", "used"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items.length()").value(20)).andReturn();
        String cursor = json.readTree(first.getResponse().getContentAsString()).get("nextCursor").asString();
        http.perform(get(path).with(as(viewer)).param("q", "catalog").param("sort", "used").param("cursor", cursor))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items.length()").value(1));
        http.perform(get(path).with(as(owner)).param("q", "catalog").param("sort", "used").param("cursor", cursor))
                .andExpect(status().isBadRequest());
        http.perform(get(path).with(as(viewer)).param("q", "music").param("sort", "used").param("cursor", cursor))
                .andExpect(status().isBadRequest());
        jdbc.sql("""
                insert into template_tag_memberships(template_id,tag_id,slot)
                select t.id,tag.id,tag.slot from templates t cross join (values ('games',1),('friends',2)) tag(id,slot)
                where t.owner_id=:owner
                """).param("owner", owner).update();
        var tagged = http.perform(get(path).with(as(viewer)).param("tags","games,friends"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items.length()").value(20)).andReturn();
        String next = json.readTree(tagged.getResponse().getContentAsString()).get("nextCursor").asString();
        http.perform(get(path).with(as(viewer)).param("tags","friends,games").param("cursor", next))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items.length()").value(1));
        http.perform(get(path).with(as(viewer)).param("tags","games,family"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items").isEmpty());
    }

    @Test
    void titleSearchAndAuthorTotalsStayConsistentAcrossPages() throws Exception {
        UUID author = profile(UUID.randomUUID(), "search_author");
        UUID viewer = profile(UUID.randomUUID(), "search_viewer");
        http.perform(post("/v1/templates").with(as(author)).contentType(MediaType.APPLICATION_JSON)
                .content("""
                        {"name":"Draft","questions":["Sound"],"tagIds":["friends",null]}
                        """)).andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("INVALID_TAG"));
        jdbc.sql("""
                insert into templates(owner_id,name,visibility,public_token,listed,first_listed_at)
                select :owner,title,'PUBLIC',gen_random_uuid()::text,true,now() from (
                    select 'Brunch '||n as title from generate_series(1,24) n
                    union all values ('Brunch'),('Brunch 2.0'),('AC/DC karaoke'),('Café/朋友')
                ) titles
                """).param("owner", author).update();
        String path = "/v1/template-directory";
        for (String title : java.util.List.of("Brunch 2.0", "AC/DC karaoke", "Café/朋友")) {
            http.perform(get(path).with(as(viewer)).param("q", title)).andExpect(status().isOk())
                    .andExpect(jsonPath("$.items[0].name").value(title));
        }
        var page = http.perform(get(path).with(as(viewer)).param("q","brunch"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items[0].name").value("Brunch"))
                .andExpect(jsonPath("$.items.length()").value(20)).andReturn();
        String next = json.readTree(page.getResponse().getContentAsString()).get("nextCursor").asString();
        var tail = http.perform(get(path).with(as(viewer)).param("q","brunch").param("cursor",next))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items.length()").value(6))
                .andExpect(jsonPath("$.nextCursor").doesNotExist()).andReturn();
        var ids = new java.util.HashSet<String>();
        for (var result : java.util.List.of(page, tail))
            for (var item : json.readTree(result.getResponse().getContentAsString()).get("items"))
                assertThat(ids.add(item.get("id").asString())).isTrue();
        // Also page through a full tier of exact titles before returning prefix matches.
        jdbc.sql("""
                insert into templates(owner_id,name,visibility,public_token,listed,first_listed_at)
                select :owner,case when n<=21 then 'Quiz' else 'Quiz night' end,'PUBLIC',gen_random_uuid()::text,true,now()
                from generate_series(1,23) n
                """).param("owner", author).update();
        var exact = http.perform(get(path).with(as(viewer)).param("q","quiz")).andExpect(status().isOk())
                .andExpect(jsonPath("$.items.length()").value(20)).andExpect(jsonPath("$.items[19].name").value("Quiz")).andReturn();
        String afterExact = json.readTree(exact.getResponse().getContentAsString()).get("nextCursor").asString();
        http.perform(get(path).with(as(viewer)).param("q","quiz").param("cursor",afterExact)).andExpect(status().isOk())
                .andExpect(jsonPath("$.items.length()").value(3)).andExpect(jsonPath("$.items[0].name").value("Quiz"))
                .andExpect(jsonPath("$.items[1].name").value("Quiz night")).andExpect(jsonPath("$.nextCursor").doesNotExist());
        var portfolio = http.perform(get(path).with(as(viewer)).param("q","@search_author"))
                .andExpect(jsonPath("$.authorTemplateCount").value(51)).andReturn();
        String cursor = json.readTree(portfolio.getResponse().getContentAsString()).get("nextCursor").asString();
        http.perform(get(path).with(as(viewer)).param("q","@search_author").param("cursor",cursor))
                .andExpect(jsonPath("$.items.length()").value(20)).andExpect(jsonPath("$.authorTemplateCount").doesNotExist());
        http.perform(get(path).with(as(viewer)).param("q","@search_author").param("tags","family"))
                .andExpect(jsonPath("$.items").isEmpty()).andExpect(jsonPath("$.authorTemplateCount").value(51));
    }

    @Test
    void simultaneousEditsPreserveTheWinnerAndAllowItsLostResponseToReplay() throws Exception {
        UUID author = profile(UUID.randomUUID(), "two_phones");
        var created = http.perform(post("/v1/templates").with(as(author)).contentType(MediaType.APPLICATION_JSON)
                .content("{\"name\":\"Music\",\"questions\":[\"Sound\"]}")).andExpect(status().isOk()).andReturn();
        var template = json.readTree(created.getResponse().getContentAsString());
        String path = "/v1/templates/" + template.get("id").asString();
        String revision = template.get("editRevision").asString();
        http.perform(put(path).with(as(author)).param("expectedRevision", revision).contentType(MediaType.APPLICATION_JSON)
                .content("{\"name\":\"Music\",\"questions\":[\"Sound\"],\"visibility\":\"PRIVATE\"}")).andExpect(status().isOk())
                .andExpect(jsonPath("$.editRevision").value(template.get("editRevision").asLong()));
        var first = put(path).with(as(author)).param("expectedRevision", revision).contentType(MediaType.APPLICATION_JSON)
                .content("{\"name\":\"First phone\",\"questions\":[\"Melody\"]}");
        var second = put(path).with(as(author)).param("expectedRevision", revision).contentType(MediaType.APPLICATION_JSON)
                .content("{\"name\":\"Second phone\",\"questions\":[\"Tempo\"]}");
        var winner = raceCommit(() -> http.perform(first).andExpect(status().isOk()).andReturn(),
                () -> http.perform(second).andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("TEMPLATE_CHANGED")));
        long committedRevision = json.readTree(winner.getResponse().getContentAsString()).get("editRevision").asLong();
        http.perform(first).andExpect(status().isOk()).andExpect(jsonPath("$.editRevision").value(committedRevision))
                .andExpect(jsonPath("$.questions[0]").value("Melody"));
        var legacy = put(path).with(as(author)).contentType(MediaType.APPLICATION_JSON);
        http.perform(legacy.content("{\"name\":\"First phone\",\"questions\":[\"Melody\"]}"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.editRevision").value(committedRevision));
        for (String body : List.of("{\"name\":\"Legacy edit\",\"questions\":[\"Sound\"]}",
                "{\"name\":\"First phone\",\"questions\":[\"Melody\"],\"visibility\":\"LINK\"}")) {
            http.perform(legacy.content(body)).andExpect(status().isPreconditionRequired())
                    .andExpect(jsonPath("$.code").value("TEMPLATE_REVISION_REQUIRED"));
        }
        http.perform(get(path).with(as(author))).andExpect(jsonPath("$.editRevision").value(committedRevision))
                .andExpect(jsonPath("$.questions[0]").value("Melody")).andExpect(jsonPath("$.shareId").doesNotExist());
    }

    @Test
    void publicWritesRecheckDeletionAndBlocksAfterWaiting() throws Exception {
        UUID author = profile(UUID.randomUUID(), "share_author");
        UUID viewer = profile(UUID.randomUUID(), "share_viewer");
        UUID departing = profile(UUID.randomUUID(), "share_departing");
        profile(MODERATOR, "cleanup_moderator");
        var created = http.perform(post("/v1/templates").with(as(author)).contentType(MediaType.APPLICATION_JSON)
                .content("""
                        {"name":"Music","description":"Music night","questions":["Sound"],"visibility":"LISTED"}
                        """)).andExpect(status().isOk()).andReturn();
        var edition = json.readTree(created.getResponse().getContentAsString());
        String path = "/v1/public/templates/" + edition.get("shareId").asString();
        raceCommit(() -> http.perform(put("/v1/blocks/{id}", viewer).with(as(author))).andExpect(status().isNoContent()),
                () -> http.perform(post(path + "/copy").with(as(viewer))).andExpect(status().isNotFound()));
        raceCommit(() -> http.perform(delete("/v1/moderation/accounts/{id}", departing).with(moderator())).andExpect(status().isNoContent()),
                () -> http.perform(put(path + "/favourite").with(as(departing))).andExpect(status().isForbidden()));
        http.perform(get(path).with(as(author))).andExpect(jsonPath("$.listing.favouriteCount").value(0));
        assertThat(jdbc.sql("select count(*) from templates where owner_id=:viewer").param("viewer", viewer)
                .query(Long.class).single()).isZero();
    }

    private <T> T raceCommit(Callable<T> first, Callable<?> second) throws Exception {
        return raceCommit(first, second, () -> null);
    }

    // Hold a real request open until PostgreSQL confirms the competing request is waiting on it.
    private <T> T raceCommit(Callable<T> first, Callable<?> second, Callable<?> finishFirst) throws Exception {
        try (var executor = Executors.newVirtualThreadPerTaskExecutor()) {
            var transaction = transactions.getTransaction(null);
            try {
                T result = first.call();
                var pending = executor.submit(second);
                long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(5);
                var waiting = jdbc.sql("""
                        select exists(select from pg_locks where not granted and pg_backend_pid()=any(pg_blocking_pids(pid)))
                        """).query(Boolean.class);
                while (!waiting.single()) {
                    if (pending.isDone()) { pending.get(); throw new AssertionError("Competing write did not wait"); }
                    if (System.nanoTime() >= deadline) throw new AssertionError("Timed out waiting for the competing write");
                    Thread.sleep(10);
                }
                finishFirst.call();
                transactions.commit(transaction);
                pending.get(5, TimeUnit.SECONDS);
                return result;
            } finally {
                if (!transaction.isCompleted()) transactions.rollback(transaction);
            }
        }
    }

    @Test
    void suspendingAnAuthorLocksTheirPublicEditionsInTheSameOrderAsCleanup() throws Exception {
        UUID author = profile(UUID.randomUUID(), "suspension_order");
        UUID reporter = profile(UUID.randomUUID(), "reporter_order");
        profile(MODERATOR, "suspend_moderator");
        UUID first = UUID.fromString("00000000-0000-4000-8000-000000000001");
        UUID second = UUID.fromString("ffffffff-ffff-4000-8000-000000000002");
        // Store the larger ID first so table order disagrees with the cleanup order.
        jdbc.sql("""
                insert into templates(id,owner_id,name,visibility,public_token)
                values(:second,:author,'Second','PUBLIC',gen_random_uuid()::text),
                      (:first,:author,'First','PUBLIC',gen_random_uuid()::text)
                """).param("second", second).param("first", first).param("author", author).update();
        raceCommit(() -> jdbc.sql("select id from templates where id=:id for update").param("id", first).query(UUID.class).single(),
                () -> { reportAndRemove(reporter, "ACCOUNT", author.toString()); return null; },
                () -> jdbc.sql("select id from templates where id=:id for update nowait").param("id", second).query(UUID.class).single());
        assertThat(jdbc.sql("select count(*) from templates where owner_id=:id and public_token is not null")
                .param("id", author).query(Long.class).single()).isZero();
    }

    @Test
    void deletingAnEditionWhileAnotherAccountWithdrawsItsUsesCompletesBothWrites() throws Exception {
        UUID author = profile(UUID.randomUUID(), "delete_edition");
        UUID viewer = profile(UUID.randomUUID(), "withdraw_uses");
        var created = http.perform(post("/v1/templates").with(as(author)).contentType(MediaType.APPLICATION_JSON)
                .content("""
                        {"name":"Music","description":"Music night","questions":["Sound"],"visibility":"LISTED"}
                        """)).andExpect(status().isOk()).andReturn();
        UUID edition = UUID.fromString(json.readTree(created.getResponse().getContentAsString()).get("id").asString());
        String path = "/v1/me/product-analytics";
        var grant = http.perform(put(path).with(as(viewer)).contentType(MediaType.APPLICATION_JSON)
                .content("{\"enabled\":true,\"noticeVersion\":3}")).andExpect(status().isOk()).andReturn();
        String revision = json.readTree(grant.getResponse().getContentAsString()).get("revision").asString();
        jdbc.sql("""
                insert into template_use_contributions(audience_id, template_id, uses)
                select audience_id,:edition,1 from product_consent where account_id=:viewer
                """).param("edition", edition).param("viewer", viewer).update();
        raceCommit(() -> jdbc.sql("select id from templates where id=:edition for update").param("edition", edition).query(UUID.class).single(),
                () -> http.perform(put(path).with(as(viewer)).contentType(MediaType.APPLICATION_JSON)
                        .content(json.writeValueAsString(Map.of("enabled", false, "noticeVersion", 3, "revision", revision))))
                        .andExpect(status().isOk()).andExpect(jsonPath("$.enabled").value(false)),
                () -> http.perform(delete("/v1/templates/{id}", edition).with(as(author))).andExpect(status().isNoContent()));
        assertThat(jdbc.sql("select count(*) from template_use_contributions").query(Long.class).single()).isZero();
    }

    @Test
    void simultaneousRatingsAndFavouritesKeepExactCounters() throws Exception {
        UUID owner = profile(UUID.randomUUID(), "popular_author");
        var created = http.perform(post("/v1/templates").with(as(owner)).contentType(MediaType.APPLICATION_JSON)
                .content("""
                        {"name":"Live","description":"Live music","questions":["Sound"],"visibility":"LISTED"}
                        """)).andExpect(status().isOk()).andReturn();
        var edition = json.readTree(created.getResponse().getContentAsString());
        String path = "/v1/public/templates/" + edition.get("shareId").asString();
        var viewers = new java.util.ArrayList<UUID>();
        for (int i = 0; i < 12; i++) viewers.add(profile(UUID.randomUUID(), "listener_" + i));
        var start = new java.util.concurrent.CountDownLatch(1);
        try (var workers = Executors.newVirtualThreadPerTaskExecutor()) {
            var calls = viewers.stream().map(viewer -> workers.submit(() -> {
                start.await();
                http.perform(put(path + "/save").with(as(viewer))).andExpect(status().isNoContent());
                for (int value : new int[]{2, 5, 5})
                    http.perform(put(path + "/rating").with(as(viewer)).contentType(MediaType.APPLICATION_JSON)
                            .content("{\"stars\":" + value + "}")).andExpect(status().isNoContent());
                http.perform(put(path + "/favourite").with(as(viewer))).andExpect(status().isNoContent());
                http.perform(delete(path + "/favourite").with(as(viewer))).andExpect(status().isNoContent());
                return true;
            })).toList();
            start.countDown();
            for (var call : calls) call.get(10, TimeUnit.SECONDS);
        }
        http.perform(get(path).with(as(owner))).andExpect(jsonPath("$.listing.ratingCount").value(12))
                .andExpect(jsonPath("$.listing.starSum").value(60)).andExpect(jsonPath("$.listing.favouriteCount").value(0));
        http.perform(put("/v1/templates/{id}", edition.get("id").asString()).with(as(owner))
                .param("expectedRevision", edition.get("editRevision").asString()).contentType(MediaType.APPLICATION_JSON)
                .content("{\"name\":\"Live show\",\"questions\":[\"Sound\"]}")).andExpect(status().isOk());
    }

    @Test
    @Transactional
    void mostUsedPagesReadCompactedCountsUntilTheNextBatch() throws Exception {
        UUID owner = profile(UUID.randomUUID(), "sort_author");
        UUID host = profile(UUID.randomUUID(), "sort_host");
        jdbc.sql("""
                insert into templates(id,owner_id,name,description,visibility,public_token,listed,first_listed_at)
                select lpad(to_hex(n),32,'0')::uuid,:owner,'Show '||n,'Set','PUBLIC',gen_random_uuid()::text,true,now()
                from generate_series(1,21) n
                """).param("owner", owner).update();
        UUID audience = jdbc.sql("""
                insert into product_consent(account_id,enabled,notice_version) values(:host,true,3) returning audience_id
                """).param("host", host).query(UUID.class).single();
        jdbc.sql("""
                insert into template_use_contributions(audience_id,template_id,uses)
                select :audience,lpad(to_hex(n),32,'0')::uuid,n from generate_series(1,21) n
                """).param("audience", audience).update();
        assertThat(jdbc.sql("select compact_template_stats()").query(Integer.class).single()).isEqualTo(21);
        jdbc.sql("update template_use_contributions set uses=29 where template_id=:id").param("id",new UUID(0,1)).update();
        jdbc.sql("delete from template_use_contributions where template_id=:id").param("id",new UUID(0,21)).update();

        String path = "/v1/template-directory";
        String share = jdbc.sql("select public_token from templates where id=:id")
                .param("id", new UUID(0, 21)).query(String.class).single();
        jdbc.sql("insert into template_favourites(account_id,template_id) values(:host,:id)")
                .param("host",host).param("id",new UUID(0,1)).update();
        http.perform(get(path).with(as(host)).param("sort","used").param("author","sort_author").param("favourites","true"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items.length()").value(1))
                .andExpect(jsonPath("$.items[0].useCount").value(1)).andExpect(jsonPath("$.authorTemplateCount").value(21));
        http.perform(get("/v1/public/templates/{share}", share).with(as(host)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.listing.useCount").value(21));
        var firstPage = get(path).with(as(host)).param("sort", "used").param("q", "show");
        http.perform(firstPage).andExpect(status().isOk())
                .andExpect(jsonPath("$.items[0].name").value("Show 21"))
                .andExpect(jsonPath("$.items[0].useCount").value(21));

        assertThat(jdbc.sql("select compact_template_stats()").query(Integer.class).single()).isEqualTo(2);
        http.perform(get("/v1/public/templates/{share}", share).with(as(host)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.listing.useCount").value(0));
        var first = http.perform(firstPage)
                .andExpect(status().isOk()).andExpect(jsonPath("$.items[0].name").value("Show 1"))
                .andExpect(jsonPath("$.items[0].useCount").value(29)).andExpect(jsonPath("$.items[19].name").value("Show 2")).andReturn();
        String cursor = json.readTree(first.getResponse().getContentAsString()).get("nextCursor").asString();
        var tail = get(path).with(as(host)).param("sort","used").param("q","show").param("cursor",cursor);
        http.perform(tail).andExpect(status().isOk()).andExpect(jsonPath("$.items.length()").value(1))
                .andExpect(jsonPath("$.items[0].name").value("Show 21")).andExpect(jsonPath("$.items[0].useCount").value(0));
    }

    @Test
    void differentBucketsCommitWhileAnotherRaterHoldsTheSameEditionOpen() throws Exception {
        UUID author = profile(UUID.randomUUID(), "bucket_author");
        UUID first = profile(new UUID(1,1), "bucket_first");
        UUID second = profile(new UUID(1,2), "bucket_second");
        var created = http.perform(post("/v1/templates").with(as(author)).contentType(MediaType.APPLICATION_JSON)
                .content("""
                        {"name":"Live","description":"Live set","questions":["Sound"],"visibility":"LISTED"}
                        """)).andExpect(status().isOk()).andReturn();
        var edition = json.readTree(created.getResponse().getContentAsString());
        String path = "/v1/public/templates/" + edition.get("shareId").asString();
        for (UUID viewer : List.of(first, second))
            http.perform(put(path + "/save").with(as(viewer))).andExpect(status().isNoContent());

        try (var workers = Executors.newVirtualThreadPerTaskExecutor()) {
            var transaction = transactions.getTransaction(null);
            try {
                http.perform(put(path + "/rating").with(as(first)).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"stars\":2}")).andExpect(status().isNoContent());
                var independent = workers.submit(() -> {
                    http.perform(put(path + "/rating").with(as(second)).contentType(MediaType.APPLICATION_JSON)
                            .content("{\"stars\":5}")).andExpect(status().isNoContent());
                    http.perform(put(path + "/favourite").with(as(second))).andExpect(status().isNoContent());
                    assertThat(jdbc.sql("select compact_template_stats()").query(Integer.class).single()).isZero();
                    http.perform(get(path).with(as(author))).andExpect(jsonPath("$.listing.ratingCount").value(1))
                            .andExpect(jsonPath("$.listing.starSum").value(5));
                    return true;
                });
                independent.get(5, TimeUnit.SECONDS);
            } finally {
                transactions.rollback(transaction);
            }
        }
        jdbc.sql("select compact_template_stats()").query(Integer.class).single();
        http.perform(get(path).with(as(author))).andExpect(jsonPath("$.listing.ratingCount").value(1))
                .andExpect(jsonPath("$.listing.starSum").value(5)).andExpect(jsonPath("$.listing.favouriteCount").value(1));
        assertThat(jdbc.sql("select rating_count from templates where id=:id for share").param("id", UUID.fromString(edition.get("id").asString()))
                .query(Integer.class).single()).isEqualTo(1);
        jdbc.sql("refresh materialized view template_rankings").update();
        var rated = get("/v1/template-directory").with(as(author)).param("sort","rated").param("q","@bucket_author");
        http.perform(rated).andExpect(jsonPath("$.items.length()").value(1));
        http.perform(delete(path + "/rating").with(as(second))).andExpect(status().isNoContent());
        http.perform(get(path).with(as(author))).andExpect(jsonPath("$.listing.ratingCount").value(0))
                .andExpect(jsonPath("$.listing.starSum").value(0));
        http.perform(rated).andExpect(jsonPath("$.items").isEmpty()).andExpect(jsonPath("$.authorRatingCount").value(0));
    }

    @Test
    void onlyCommittedMatchingRoundsUnderTheCurrentGrantCountAsUses() throws Exception {
        UUID author = profile(UUID.randomUUID(),"use_author");
        UUID host = profile(UUID.randomUUID(),"use_host");
        UUID source = UUID.randomUUID();
        UUID photo = UUID.randomUUID();
        jdbc.sql("""
                insert into templates(id, owner_id, name, description, visibility, public_token, listed, first_listed_at)
                values (:id,:author,'Music','Rate the music','PUBLIC',gen_random_uuid()::text,true,now())
                """).param("id",source).param("author",author).update();
        jdbc.sql("insert into template_questions(template_id,position,prompt) values(:id,0,'Sound')").param("id",source).update();
        jdbc.sql("insert into template_saves(account_id,template_id) values(:host,:id)").param("host",host).param("id",source).update();
        jdbc.sql("insert into friendships(user_id,friend_id) values(:host,:author)").param("host",host).param("author",author).update();
        jdbc.sql("insert into media_assets(id,owner_id) values(:photo,:host)").param("photo",photo).param("host",host).update();
        String consentPath="/v1/me/product-analytics";
        var grant=http.perform(put(consentPath).with(as(host)).contentType(MediaType.APPLICATION_JSON)
                .content("{\"enabled\":true,\"noticeVersion\":3}")).andExpect(status().isOk()).andReturn();
        String revision=json.readTree(grant.getResponse().getContentAsString()).get("revision").asString();
        var body=new java.util.HashMap<String,Object>(Map.of("sourceEditionId",source,"measurementRevision",revision,
                "assetId",photo,"title","Music","questions",java.util.List.of("Sound"),
                "recipients",Map.of("friendIds",java.util.List.of(author),"groupIds",java.util.List.of())));
        var count=jdbc.sql("""
                select t.use_count+coalesce(d.uses,0) from templates t left join template_stat_deltas d on d.template_id=t.id
                where t.id=:source
                """).param("source",source);
        for (int i=0; i<2; i++) http.perform(post("/v1/rounds").with(as(host)).header("Idempotency-Key","edition-exact")
                .contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(body))).andExpect(status().isOk());
        assertThat(count.query(Long.class).single()).isOne();
        UUID other = profile(UUID.randomUUID(), "another_recipient");
        jdbc.sql("insert into friendships(user_id,friend_id) values(:host,:other)").param("host", host).param("other", other).update();
        body.put("recipients", Map.of("friendIds", List.of(other), "groupIds", List.of()));
        raceCommit(() -> http.perform(put("/v1/blocks/{id}", host).with(as(author))).andExpect(status().isNoContent()),
                () -> http.perform(post("/v1/rounds").with(as(host)).header("Idempotency-Key","blocked-source-only")
                        .contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(body))).andExpect(status().isOk()));
        assertThat(count.query(Long.class).single()).isOne();
        http.perform(delete("/v1/blocks/{id}", host).with(as(author))).andExpect(status().isNoContent());
        body.put("questions",java.util.List.of("Song"));
        http.perform(post("/v1/rounds").with(as(host)).header("Idempotency-Key","edition-edited")
                .contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(body))).andExpect(status().isOk());
        assertThat(count.query(Long.class).single()).isOne();
        http.perform(put(consentPath).with(as(host)).contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(Map.of("enabled",false,"noticeVersion",3,"revision",revision))))
                .andExpect(status().isOk());
        assertThat(count.query(Long.class).single()).isZero();
        body.put("questions",java.util.List.of("Sound"));
        http.perform(post("/v1/rounds").with(as(host)).header("Idempotency-Key","edition-withdrawn")
                .contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(body))).andExpect(status().isOk());
        assertThat(count.query(Long.class).single()).isZero();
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
        return jwt().jwt(token -> token.subject(id.toString()).claim("sid", id.toString()).claim("session_end", Instant.now().plusSeconds(3600).toString())
                .claim("email", id + "@example.test"));
    }

    private static RequestPostProcessor moderator() {
        return jwt().jwt(token -> token.subject(MODERATOR.toString()).claim("sid", MODERATOR.toString()).claim("aal", "aal2")
                .claim("email", MODERATOR + "@example.test").claim("iat", Instant.now()));
    }
}
