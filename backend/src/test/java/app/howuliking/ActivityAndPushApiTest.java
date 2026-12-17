package app.howuliking;

import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import app.howuliking.activity.ActivityWriter;
import app.howuliking.rounds.RoundService;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.request.RequestPostProcessor;
import org.springframework.transaction.support.TransactionTemplate;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.contains;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

class ActivityAndPushApiTest extends ActivityApiFixture {
    @Test
    void notificationPagesScanPastHeldRowsAndRecheckAccessAtTheCursor() throws Exception {
        UUID owner = profile(UUID.randomUUID(), "paged_inbox");
        jdbc.sql("""
                with created as (
                    insert into rounds(owner_id,title,closes_at)
                    select :owner,'Notification '||n,now()+interval '1 day' from generate_series(1,165) n
                    returning id,owner_id,title
                ), held as (
                    insert into moderation_reviews(owner_id,surface,target_id,revision,rule_revision,state)
                    select owner_id,'ROUND',id,1,1,'REMOVED' from created where split_part(title,' ',2)::int<=110
                )
                insert into activity_items(user_id,kind,entity_id,created_at)
                select owner_id,'FIRST_BALLOT',id,now()-split_part(title,' ',2)::int*interval '1 second' from created
                """).param("owner", owner).update();
        String path = "/v1/activity/feed?view=NOTIFICATIONS";
        var result = http.perform(get(path).with(as(owner))).andExpect(status().isOk())
                .andExpect(jsonPath("$.items.length()").value(50))
                .andExpect(jsonPath("$.items[0].label").value("Notification 111"))
                .andExpect(jsonPath("$.items[49].label").value("Notification 160")).andReturn();
        String cursor = json.readTree(result.getResponse().getContentAsString()).get("nextCursor").asString();
        jdbc.sql("update rounds set status='DELETED' where owner_id=? and title='Notification 161'").param(owner).update();
        http.perform(get(path).param("cursor",cursor).with(as(owner))).andExpect(status().isOk())
                .andExpect(jsonPath("$.items[*].label").value(contains("Notification 162", "Notification 163",
                        "Notification 164", "Notification 165")))
                .andExpect(jsonPath("$.nextCursor").doesNotExist());
    }

    @Test
    void notificationReadsRequireAnExistingAccountAndPatchesReturnAllPreferences() throws Exception {
        UUID owner = UUID.randomUUID();
        for (String path : List.of("/v1/activity/unread-count", "/v1/notification-preferences", "/v1/devices/" + UUID.randomUUID())) {
            http.perform(get(path).with(as(owner))).andExpect(status().isNotFound())
                    .andExpect(jsonPath("$.code").value("PROFILE_REQUIRED"));
        }
        profile(owner, "preferences_owner");
        performJson(patch("/v1/notification-preferences").with(as(owner)), Map.of("category", "roundInvites", "enabled", false))
                .andExpect(status().isOk()).andExpect(jsonPath("$.friendActivity").value(true))
                .andExpect(jsonPath("$.roundUpdates").value(true)).andExpect(jsonPath("$.roundInvites").value(false));
        performJson(patch("/v1/notification-preferences").with(as(owner)), Map.of("category", "friendActivity", "enabled", false))
                .andExpect(status().isOk()).andExpect(jsonPath("$.friendActivity").value(false))
                .andExpect(jsonPath("$.roundUpdates").value(true)).andExpect(jsonPath("$.roundInvites").value(false));
    }

    @Test
    void friendRequestAndAcceptanceQueuePushForTheOtherAccount() throws Exception {
        UUID sender = profile(UUID.randomUUID(), "fixture_sender");
        UUID recipient = profile(UUID.randomUUID(), "fixture_recipient");
        var sent = performJson(post("/v1/friend-requests").with(as(sender)), Map.of("recipientId", recipient)).andExpect(status().isOk()).andReturn();
        String id = json.readTree(sent.getResponse().getContentAsString()).get("id").asString();

        http.perform(get("/v1/people/search").param("q", "recipient").with(as(sender))).andExpect(status().isOk())
                .andExpect(jsonPath("$[0].relationship").value("OUTGOING"))
                .andExpect(jsonPath("$[0].pendingRequestId").value(id));
        http.perform(get("/v1/people/search").param("q", "sender").with(as(recipient))).andExpect(status().isOk())
                .andExpect(jsonPath("$[0].relationship").value("INCOMING"))
                .andExpect(jsonPath("$[0].pendingRequestId").value(id));
        performJson(post("/v1/friend-requests/{id}/decision", id).with(as(recipient)), Map.of("decision", "ACCEPT")).andExpect(status().isOk());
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
        performJson(patch("/v1/notification-preferences").with(as(host)), """
                        {"category":"roundUpdates","enabled":false}
                        """).andExpect(status().isOk());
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
        http.perform(get("/v1/activity/feed?view=NOTIFICATIONS").with(as(host))).andExpect(status().isOk())
                .andExpect(jsonPath("$.items[*].kind").value(contains("FIRST_BALLOT")));
        http.perform(get("/v1/activity/feed?view=NOTIFICATIONS").with(as(host)).param("includeAllVotesIn", "true")).andExpect(status().isOk())
                .andExpect(jsonPath("$.items.length()").value(3));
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

        http.perform(get("/v1/activity/feed?view=NOTIFICATIONS").with(as(recipient))).andExpect(status().isOk())
                .andExpect(jsonPath("$.items[0].entityId").value(round.toString()));
        http.perform(put("/v1/blocks/{id}", owner).with(as(recipient))).andExpect(status().isNoContent());
        http.perform(get("/v1/activity/feed?view=NOTIFICATIONS").with(as(recipient))).andExpect(status().isOk())
                .andExpect(jsonPath("$.items[?(@.entityId == '" + round + "')]").isEmpty());

        http.perform(delete("/v1/blocks/{id}", owner).with(as(recipient))).andExpect(status().isNoContent());
        activity.add(recipient, "ROUND_INVITE", round, false);
        http.perform(put("/v1/blocks/{id}", recipient).with(as(owner))).andExpect(status().isNoContent());
        http.perform(get("/v1/activity/feed?view=NOTIFICATIONS").with(as(recipient))).andExpect(status().isOk())
                .andExpect(jsonPath("$.items[?(@.entityId == '" + round + "')]").isEmpty());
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
            performJson(patch("/v1/notification-preferences").with(newSession), Map.of("category", category, "enabled", false))
                    .andExpect(status().isOk());
        }
        var muted = round(host, owner);
        activity.add(owner, "ROUND_INVITE", muted);
        assertThat(intentCount()).isOne();
        http.perform(get("/v1/notification-preferences").with(newSession)).andExpect(status().isOk())
                .andExpect(jsonPath("$.friendActivity").value(false)).andExpect(jsonPath("$.roundInvites").value(false))
                .andExpect(jsonPath("$.roundUpdates").value(false));
        http.perform(get("/v1/activity/feed?view=NOTIFICATIONS").with(newSession)).andExpect(status().isOk())
                .andExpect(jsonPath("$.items[?(@.entityId == '" + muted + "')]").isNotEmpty());
        http.perform(delete("/v1/me").with(jwt().jwt(token -> token.subject(owner.toString())
                .claim("sid", UUID.randomUUID().toString()).claim("email_code_at", java.util.List.of(Instant.now().toString())))))
                .andExpect(status().isNoContent());
        assertThat(jdbc.sql("select count(*) from push_deliveries").query(Long.class).single()).isZero();
        assertThat(jdbc.sql("select count(*) from push_devices").query(Long.class).single()).isZero();
        erasures.finishDeletion();
        assertThat(intentCount()).isZero();
        assertThat(jdbc.sql("select count(*) from notification_preferences").query(Long.class).single()).isZero();
        performJson(put("/v1/devices/{id}", second).with(newSession), "{\"fcmToken\":\"late-refresh\"}").andExpect(status().isForbidden());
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
        performJson(put("/v1/devices/{id}", first).with(expired), "{\"fcmToken\":\"late\"}").andExpect(status().isForbidden());
        context.getBean(ApiRetention.class).purgeExpiredSessions();
        assertThat(jdbc.sql("select id from push_devices").query(UUID.class).list()).containsExactly(second);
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
            performJson(post("/v1/product-analytics/events").with(as(voter)), event).andExpect(status().isNoContent());
        }
        assertThat(jdbc.sql("select occurred_at from product_events").query(OffsetDateTime.class).single().toInstant()
                .toEpochMilli()).isEqualTo(observed.toEpochMilli());
    }

    private void castRoundVote(UUID voter, UUID round, int expectedVotes) throws Exception {
        UUID question = jdbc.sql("select id from round_questions where round_id=:round")
                .param("round", round).query(UUID.class).single();
        var ballot = Map.of("scores", List.of(Map.of("questionId", question, "score", 2)));
        performJson(put("/v1/rounds/{id}/ballot", round).with(as(voter)), ballot).andExpect(status().isOk());
        roundSummaries.refreshPending();
        http.perform(get("/v1/rounds/{id}/results", round).with(as(voter))).andExpect(status().isOk())
                .andExpect(jsonPath("$.summary.votedCount").value(expectedVotes));
    }

    private long intentCount() {
        return jdbc.sql("select count(*) from notification_intents").query(Long.class).single();
    }

    private void subscribe(UUID device, RequestPostProcessor session, String token) throws Exception {
        performJson(put("/v1/devices/{id}", device).with(session), Map.of("fcmToken", token)).andExpect(status().isNoContent());
    }
}
