package app.howuliking;

import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.Year;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.function.Consumer;

import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.transaction.support.TransactionTemplate;
import software.amazon.awssdk.core.sync.RequestBody;
import software.amazon.awssdk.services.s3.model.GetObjectRequest;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.contains;
import static org.hamcrest.Matchers.containsInAnyOrder;
import static org.hamcrest.Matchers.containsString;
import static org.hamcrest.Matchers.not;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.when;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

class RoundBallotApiTest extends AppFlowFixture {
    @Test
    void previewCountsOnlyEligibleDistinctMembersOfOwnedGroups() throws Exception {
        UUID host = profile("preview_host");
        UUID other = profile("preview_other");
        var friends = seedFriends(host, 105);
        UUID group = jdbc.sql("insert into friend_groups(owner_id, name) values (:host, 'Selected') returning id")
                .param("host", host).query(UUID.class).single();
        UUID foreign = jdbc.sql("insert into friend_groups(owner_id, name) values (:other, 'Other') returning id")
                .param("other", other).query(UUID.class).single();
        jdbc.sql("""
                insert into friend_group_members(group_id, user_id)
                select case when friend_id=:last then :foreign else :group end, friend_id
                from friendships where user_id=:host
                """).param("last", friends.getLast()).param("group", group).param("foreign", foreign).param("host", host).update();
        jdbc.sql("insert into blocks(blocker_id, blocked_id) values (:friend, :host)")
                .param("friend", friends.getFirst()).param("host", host).update();
        var selection = Map.of("friendIds", friends.subList(0, 3), "groupIds", List.of(group, foreign, group));
        performJson(post("/v1/rounds/audience").with(as(host)), selection)
                .andExpect(status().isOk()).andExpect(jsonPath("$.newCount").value(103))
                .andExpect(jsonPath("$.recipients").isEmpty());
        performJson(post("/v1/rounds/audience").with(as(host)), Map.of("friendIds", List.of(), "groupIds", List.of(foreign)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.newCount").value(0))
                .andExpect(jsonPath("$.recipients").isEmpty());
        performJson(post("/v1/rounds").with(as(host)).header("Idempotency-Key", "null-audience"), """
                {"title":"Fixture","assetId":"%s","questions":["Fixture"],"audienceConfirmed":true,
                 "recipients":{"friendIds":[null],"groupIds":[]}}
                """.formatted(UUID.randomUUID())).andExpect(status().isBadRequest());
    }

    @Test
    void hostedPagesApplyBothRoundAndPhotoHoldsBeforeRanking() throws Exception {
        UUID host = profile("hostholds");
        seedHostedRounds(host, 4);
        jdbc.sql("""
                insert into moderation_reviews(owner_id,surface,target_id,revision,rule_revision,state,hold_for_review,resolution)
                select owner_id,case when title='Fixture 1' then 'ROUND' else 'PHOTO' end,
                    case when title='Fixture 1' then id else asset_id end,1,1,
                    case when title='Fixture 2' then 'EXHAUSTED' else 'REMOVED' end,
                    title='Fixture 2',case when title='Fixture 3' then 'OVERTURNED' end
                from rounds where owner_id=:host and title<>'Fixture 4'
                """).param("host", host).update();
        jdbc.sql("""
                insert into activity_items(user_id,kind,entity_id,created_at)
                select owner_id,'FIRST_BALLOT',id,created_at from rounds where owner_id=:host
                """).param("host", host).update();
        http.perform(get("/v1/activity/feed").param("view", "NOTIFICATIONS").with(as(host)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items[*].label").value(contains("Fixture 3", "Fixture 4")));
        for (String sort : List.of("DATE", "COMPLETION", "AVERAGE")) {
            http.perform(get("/v1/me/rounds").with(as(host)).param("sort", sort))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.items[*].title").value(contains("Fixture 3", "Fixture 4")));
        }
    }

    @Test
    void dateCursorBreaksTimestampTiesByIdAndRejectsNonzeroRanks() throws Exception {
        UUID host = profile("tiedcursor");
        seedHostedRounds(host, 101);
        jdbc.sql("update rounds set created_at=now() where owner_id=:host").param("host", host).update();
        var last = jdbc.sql("select id from rounds where owner_id=:host order by id limit 1")
                .param("host", host).query(UUID.class).single();
        var first = http.perform(get("/v1/me/rounds").with(as(host))).andExpect(status().isOk()).andReturn();
        String cursor = field(first, "nextCursor");
        http.perform(get("/v1/me/rounds").with(as(host)).param("cursor", cursor))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items.length()").value(1))
                .andExpect(jsonPath("$.items[0].id").value(last.toString()));
        http.perform(get("/v1/me/rounds").with(as(host)).param("cursor", cursor.replace("DATE~0~", "DATE~1~")))
                .andExpect(status().isBadRequest());
    }

    @Test
    void hostedRoundCursorKeepsItsBoundaryWhenAnotherRoundAppearsAtTheTop() throws Exception {
        UUID host = profile("cursorhost");
        seedHostedRounds(host, 101);
        var first = http.perform(get("/v1/me/rounds").with(as(host)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items.length()").value(100)).andReturn();
        String cursor = field(first, "nextCursor");
        assertThat(cursor).startsWith("DATE~");
        seedHostedRounds(host, 1);
        http.perform(get("/v1/me/rounds").with(as(host)).param("sort", "DATE").param("cursor", cursor))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items.length()").value(1))
                .andExpect(jsonPath("$.items[0].title").value("Fixture 101"))
                .andExpect(jsonPath("$.nextCursor").doesNotExist());
        http.perform(get("/v1/me/rounds").with(as(host)).param("sort", "AVERAGE").param("cursor", cursor))
                .andExpect(status().isBadRequest());
    }

    @Test
    void votingFiltersUseEffectiveStatusAndPageByDeadlineAcrossOpenAndClosedInvites() throws Exception {
        UUID host = profile("votingfilterhost");
        UUID voter = profile("votingfiltervoter");
        seedHostedRounds(host, 55);
        jdbc.sql("""
                update rounds set
                    closes_at = case title when 'Fixture 2' then now() + interval '1 minute'
                        when 'Fixture 51' then now() - interval '1 second' else closes_at end,
                    status = case when title in ('Fixture 52', 'Fixture 53') then 'CLOSED'
                        when title = 'Fixture 55' then 'DELETED' else status end,
                    hidden = title = 'Fixture 52'
                where owner_id = :host
                """).param("host", host).update();
        jdbc.sql("""
                insert into round_recipients(round_id, user_id, status)
                select id, :voter, case when title = 'Fixture 54' then 'DECLINED' else 'INVITED' end
                from rounds where owner_id = :host
                """).param("host", host).param("voter", voter).update();
        jdbc.sql("""
                insert into activity_items(id, user_id, kind, entity_id, created_at)
                select (left(replace(cast(:voter as text), '-', ''), 20) || lpad(split_part(title, ' ', 2), 12, '0'))::uuid,
                    :voter, 'ROUND_INVITE', id, created_at
                from rounds where owner_id = :host
                """).param("host", host).param("voter", voter).update();
        jdbc.sql("""
                insert into ballots(round_id, voter_id)
                select id, :voter from rounds where owner_id = :host and title = 'Fixture 53'
                """).param("host", host).param("voter", voter).update();

        String feed = "/v1/activity/feed";
        http.perform(get(feed).with(as(voter)).param("view", "ACTIVE_VOTING"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items.length()").value(50))
                .andExpect(jsonPath("$.items[0].label").value("Fixture 1"));
        http.perform(get(feed).with(as(voter)).param("view", "ACTIVE_VOTING").param("status", "CLOSED"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items[*].label").value(contains("Fixture 51", "Fixture 52")))
                .andExpect(jsonPath("$.items[*].pending").value(contains(false, false)));
        http.perform(get(feed).with(as(voter)).param("view", "ACTIVE_VOTING").param("votingSort", "OLDEST").param("q", "fixture 5"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items[*].label").value(contains("Fixture 50", "Fixture 5")));

        var first = http.perform(get(feed).with(as(voter)).param("view", "ACTIVE_VOTING")
                        .param("status", "ALL").param("votingSort", "DEADLINE").param("q", "fixture"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items.length()").value(50))
                .andExpect(jsonPath("$.items[0].label").value("Fixture 2"))
                .andExpect(jsonPath("$.items[1].label").value("Fixture 1"))
                .andExpect(jsonPath("$.items[49].label").value("Fixture 50")).andReturn();
        http.perform(get(feed).with(as(voter)).param("view", "ACTIVE_VOTING").param("status", "ALL")
                        .param("votingSort", "DEADLINE").param("q", "fixture").param("cursor", field(first, "nextCursor")))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items[*].label").value(contains("Fixture 51", "Fixture 52")))
                .andExpect(jsonPath("$.nextCursor").doesNotExist());
        http.perform(get("/v1/me/rounds").with(as(host)).param("status", "CLOSED").param("sort", "AVERAGE"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items[*].title").value(contains("Fixture 51", "Fixture 53")));
        http.perform(get("/v1/me/rounds").with(as(host)).param("status", "CLOSED").param("includeHidden", "true"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items[*].title").value(contains("Fixture 51", "Fixture 52", "Fixture 53")));

        jdbc.sql("insert into blocks(blocker_id, blocked_id) values (:host, :voter)")
                .param("host", host).param("voter", voter).update();
        http.perform(get(feed).with(as(voter)).param("view", "ACTIVE_VOTING").param("status", "ALL"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items").isEmpty());
    }

    @Test
    void competingFinalInvitesRespectCapacityAndWithdrawnRecipientsStayWithdrawn() throws Exception {
        UUID host = profile("capacityhost");
        var friends = seedFriends(host, 101);
        seedHostedRounds(host, 1);
        UUID round = jdbc.sql("select id from rounds where owner_id=:host").param("host",host).query(UUID.class).single();
        var selected = Map.of("friendIds", friends, "groupIds", List.of());
        var selection = json.writeValueAsString(selected);
        UUID mediaKey = UUID.randomUUID();
        http.perform(reserveUpload(host, mediaKey, "ROUND", jpeg(100, 100), jpeg(80, 80),
                queuedRound("large-round", friends, List.of())))
                .andExpect(status().is(422)).andExpect(jsonPath("$.code").value("AUDIENCE_LIMIT"));
        performJson(post("/v1/rounds").with(as(host)).header("Idempotency-Key", "large-direct"), Map.of(
                        "title", "Fixture", "assetId", UUID.randomUUID(), "questions", List.of("Rating"), "recipients", selected))
                .andExpect(status().is(422)).andExpect(jsonPath("$.code").value("AUDIENCE_LIMIT"));
        http.perform(post("/v1/rounds/audience").with(as(host)).contentType(MediaType.APPLICATION_JSON).content(selection))
                .andExpect(status().isOk()).andExpect(jsonPath("$.newCount").value(101)).andExpect(jsonPath("$.recipients").isEmpty());
        http.perform(post("/v1/rounds/{id}/invites", round).with(as(host)).header("Idempotency-Key","over")
                .contentType(MediaType.APPLICATION_JSON).content(selection))
                .andExpect(status().is(422)).andExpect(jsonPath("$.code").value("AUDIENCE_LIMIT"));
        assertThat(jdbc.sql("select count(*) from round_invite_sends where round_id=:r")
                .param("r",round).query(Integer.class).single()).isZero();
        performJson(post("/v1/rounds/audience").with(as(host)), "{\"friendIds\":[null],\"groupIds\":[]}").andExpect(status().isBadRequest());
        var first = json.writeValueAsString(Map.of("friendIds",friends.subList(0,99), "groupIds",List.of()));
        http.perform(post("/v1/rounds/{id}/invites", round).with(as(host)).header("Idempotency-Key","first")
                .contentType(MediaType.APPLICATION_JSON).content(first)).andExpect(jsonPath("$.addedCount").value(99));
        try (var executor = Executors.newVirtualThreadPerTaskExecutor()) {
            var gate = new java.util.concurrent.CountDownLatch(1);
            var sends = new java.util.ArrayList<Future<Integer>>();
            for (var person : friends.subList(99,101)) {
                sends.add(executor.submit(() -> {
                    gate.await();
                    return performJson(post("/v1/rounds/{id}/invites",round).with(as(host))
                            .header("Idempotency-Key",person), Map.of("friendIds",List.of(person),"groupIds",List.of()))
                            .andReturn().getResponse().getStatus();
                }));
            }
            gate.countDown();
            assertThat(List.of(sends.get(0).get(), sends.get(1).get())).containsExactlyInAnyOrder(200,422);
        }
        UUID withdrawn = friends.get(0);
        acceptTerms(withdrawn);
        http.perform(post("/v1/rounds/{id}/decline",round).with(as(withdrawn))).andExpect(status().isNoContent());
        http.perform(post("/v1/rounds/audience").with(as(host)).param("roundId",round.toString())
                .contentType(MediaType.APPLICATION_JSON).content(selection)).andExpect(status().isOk())
                .andExpect(jsonPath("$.newCount").value(1)).andExpect(jsonPath("$.remaining").value(1));
        http.perform(post("/v1/rounds/{id}/invites", round).with(as(host)).header("Idempotency-Key","replacement")
                .contentType(MediaType.APPLICATION_JSON).content(selection)).andExpect(status().isTooManyRequests())
                .andExpect(jsonPath("$.code").value("ROUND_INVITE_RATE_LIMIT"))
                .andExpect(header().exists("Retry-After"));
        // The 100 committed invites exhaust the daily account budget. Replays cost zero.
        http.perform(post("/v1/rounds/{id}/invites", round).with(as(host)).header("Idempotency-Key","first")
                .contentType(MediaType.APPLICATION_JSON).content(first)).andExpect(jsonPath("$.addedCount").value(99));
        jdbc.sql("update account_action_budgets set window_started_at = now() - interval '2 days' where account_id=:host")
                .param("host", host).update();
        http.perform(post("/v1/rounds/{id}/invites", round).with(as(host)).header("Idempotency-Key","replacement")
                .contentType(MediaType.APPLICATION_JSON).content(selection)).andExpect(jsonPath("$.addedCount").value(1));
        http.perform(post("/v1/rounds/{id}/invites", round).with(as(host)).header("Idempotency-Key","first")
                .contentType(MediaType.APPLICATION_JSON).content(first)).andExpect(jsonPath("$.addedCount").value(99));
    }

    @Test
    void activityFeedDistinguishesAnEmptyAccountFromAMissingAccount() throws Exception {
        UUID empty = profile("activityempty");
        UUID missing = UUID.randomUUID();
        for (String view : List.of("NOTIFICATIONS", "SUBMITTED_VOTES")) {
            http.perform(get("/v1/activity/feed").param("view", view).with(as(empty)))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.items").isEmpty());
            http.perform(get("/v1/activity/feed").param("view", view).with(as(missing)))
                    .andExpect(status().isNotFound()).andExpect(jsonPath("$.code").value("PROFILE_REQUIRED"));
        }
        http.perform(get("/v1/activity/feed").param("view", "NOTIFICATIONS").param("cursor", "invalid").with(as(missing)))
                .andExpect(status().isNotFound()).andExpect(jsonPath("$.code").value("PROFILE_REQUIRED"));
    }

    @Test
    void activityCursorPagesTiedDatesAndRechecksVisibilityBeforeReturningNotModified() throws Exception {
        UUID host = profile("activitycursorhost");
        UUID viewer = profile("activitycursorviewer");
        seedHostedRounds(host, 52);
        jdbc.sql("""
                insert into round_recipients(round_id, user_id)
                select id, :viewer from rounds where owner_id = :host
                """).param("viewer", viewer).param("host", host).update();
        jdbc.sql("""
                insert into activity_items(id, user_id, kind, entity_id, created_at)
                select (left(replace(cast(:viewer as text), '-', ''), 20) || lpad(split_part(title, ' ', 2), 12, '0'))::uuid,
                    :viewer, 'ROUND_INVITE', id, statement_timestamp()
                from rounds where owner_id = :host
                """).param("viewer", viewer).param("host", host).update();

        String feed = "/v1/activity/feed";
        var first = http.perform(get(feed).with(as(viewer)).param("view", "NOTIFICATIONS").param("q", "fixture"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items.length()").value(50))
                .andExpect(jsonPath("$.items[0].label").value("Fixture 52"))
                .andExpect(jsonPath("$.items[49].label").value("Fixture 3")).andReturn();
        String cursor = field(first, "nextCursor");
        var second = http.perform(get(feed).with(as(viewer)).param("view", "NOTIFICATIONS")
                        .param("q", " fixture ").param("cursor", cursor))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items.length()").value(2))
                .andExpect(jsonPath("$.items[0].label").value("Fixture 2"))
                .andExpect(jsonPath("$.items[1].label").value("Fixture 1"))
                .andExpect(jsonPath("$.nextCursor").doesNotExist()).andReturn();
        String tag = second.getResponse().getHeader("ETag");
        assertThat(tag).isNotBlank();
        http.perform(get(feed).with(as(viewer)).param("view", "NOTIFICATIONS")
                        .param("q", "fixture").param("cursor", cursor).header("If-None-Match", tag))
                .andExpect(status().isNotModified());

        jdbc.sql("insert into blocks(blocker_id, blocked_id) values (:viewer, :host)")
                .param("viewer", viewer).param("host", host).update();
        http.perform(get(feed).with(as(viewer)).param("view", "NOTIFICATIONS")
                        .param("q", "fixture").param("cursor", cursor).header("If-None-Match", tag))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items").isEmpty());
        http.perform(get(feed).with(as(UUID.randomUUID())).param("view", "NOTIFICATIONS").param("cursor", cursor))
                .andExpect(status().isNotFound()).andExpect(jsonPath("$.code").value("PROFILE_REQUIRED"));
    }

    @Test
    void submittedVotesFeedPagesBySubmissionTimeAndKeepsSharedVisibility() throws Exception {
        UUID host = profile("submittedfeedhost");
        UUID voter = profile("submittedfeedvoter");
        UUID blockedHost = profile("submittedfeedblocked");
        UUID suspendedHost = profile("submittedfeedsuspended");

        seedHostedRounds(host, 53);
        jdbc.sql("update rounds set status='CLOSED' where owner_id=:host").param("host", host).update();
        jdbc.sql("""
                insert into round_recipients(round_id, user_id)
                select id, :voter from rounds where owner_id=:host
                """).param("voter", voter).param("host", host).update();
        jdbc.sql("""
                insert into activity_items(id, user_id, kind, entity_id, created_at)
                select lpad(split_part(title, ' ', 2), 32, '0')::uuid, :voter, 'ROUND_INVITE', id, created_at
                from rounds where owner_id=:host
                """).param("voter", voter).param("host", host).update();
        // Submission order reverses activity creation order, with a timestamp tie at the page boundary.
        jdbc.sql("""
                insert into ballots(round_id, voter_id, submitted_at)
                select id, :voter, now() - (54 - greatest(split_part(title, ' ', 2)::integer, 4)) * interval '1 minute'
                from rounds where owner_id=:host
                """).param("voter", voter).param("host", host).update();

        seedSubmittedInvite(blockedHost, voter, "Blocked submitted fixture");
        jdbc.sql("insert into blocks(blocker_id, blocked_id) values (:voter, :host)")
                .param("voter", voter).param("host", blockedHost).update();
        UUID unsubmittedRound = seedSubmittedInvite(host, voter, "Unsubmitted fixture");
        jdbc.sql("delete from ballots where round_id=:round and voter_id=:voter")
                .param("round", unsubmittedRound).param("voter", voter).update();
        UUID deletedRound = seedSubmittedInvite(host, voter, "Deleted submitted fixture");
        jdbc.sql("update rounds set status='DELETED' where id=:round").param("round", deletedRound).update();
        seedSubmittedInvite(suspendedHost, voter, "Suspended submitted fixture");
        jdbc.sql("update accounts set suspended_at=now() where id=:host").param("host", suspendedHost).update();

        var request = get("/v1/activity/feed").with(as(voter)).param("view", "SUBMITTED_VOTES");
        var first = http.perform(request).andExpect(status().isOk())
                .andExpect(jsonPath("$.items.length()").value(50))
                .andExpect(jsonPath("$.items[0].label").value("Fixture 53"))
                .andExpect(jsonPath("$.items[0].pending").value(false)).andReturn();
        String firstCursor = field(first, "nextCursor");
        var second = http.perform(get("/v1/activity/feed").with(as(voter)).param("view", "SUBMITTED_VOTES")
                        .param("cursor", firstCursor))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items.length()").value(3))
                .andExpect(jsonPath("$.items[0].label").value("Fixture 3"))
                .andExpect(jsonPath("$.nextCursor").doesNotExist()).andReturn();
        var firstIds = new HashSet<String>();
        json.readTree(first.getResponse().getContentAsString()).get("items")
                .forEach(item -> firstIds.add(item.get("id").asString()));
        var secondIds = new HashSet<String>();
        json.readTree(second.getResponse().getContentAsString()).get("items")
                .forEach(item -> secondIds.add(item.get("id").asString()));
        assertThat(firstIds).hasSize(50).doesNotContainAnyElementsOf(secondIds);
        assertThat(secondIds).hasSize(3);

        http.perform(get("/v1/activity/feed").with(as(voter)).param("view", "SUBMITTED_VOTES")
                        .param("q", "fIXTURE 53"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items.length()").value(1))
                .andExpect(jsonPath("$.items[0].label").value("Fixture 53"));
        http.perform(get("/v1/activity/feed").with(as(voter)).param("view", "SUBMITTED_VOTES").param("q", "%"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items").isEmpty());
        http.perform(get("/v1/activity/feed").with(as(voter)).param("view", "SUBMITTED_VOTES")
                        .header("If-None-Match", first.getResponse().getHeader("ETag")))
                .andExpect(status().isNotModified());
        for (String hiddenTitle : List.of("Blocked submitted fixture", "Unsubmitted fixture",
                "Deleted submitted fixture", "Suspended submitted fixture")) {
            http.perform(get("/v1/activity/feed").with(as(voter)).param("view", "SUBMITTED_VOTES")
                            .param("q", hiddenTitle))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.items").isEmpty());
        }
    }

    @Test
    void privateRoundDeduplicatesRecipientsAndVotesAndRemovesDeletedVoter() throws Exception {
        UUID host = profile("hostsings");
        UUID voter = profile("friendvotes");
        UUID stranger = profile("otherfriend");
        String request = field(performJson(post("/v1/friend-requests").with(as(host)), Map.of("recipientId", voter))
                .andExpect(status().isOk()).andReturn(), "id");
        performJson(post("/v1/friend-requests/{id}/decision", request).with(as(host))
                , """
                        {"decision":"ACCEPT"}
                        """).andExpect(status().isForbidden());
        performJson(post("/v1/friend-requests/{id}/decision", request).with(as(voter))
                , """
                        {"decision":"ACCEPT"}
                        """).andExpect(status().isOk());

        String groupInput = json.writeValueAsString(Map.of("name", "Karaoke", "memberIds", List.of(voter)));
        String group = field(http.perform(post("/v1/groups").with(as(host)).header("Idempotency-Key", "group-once")
                .contentType(MediaType.APPLICATION_JSON)
                .content(groupInput))
                .andExpect(status().isOk()).andReturn(), "id");
        http.perform(post("/v1/groups").with(as(host)).header("Idempotency-Key", "group-once")
                .contentType(MediaType.APPLICATION_JSON).content(groupInput))
                .andExpect(status().isOk()).andExpect(jsonPath("$.id").value(group));
        http.perform(post("/v1/groups").with(as(host)).header("Idempotency-Key", "group-once")
                .contentType(MediaType.APPLICATION_JSON).content(groupInput.replace("Karaoke", "Changed")))
                .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("IDEMPOTENCY_MISMATCH"));

        byte[] detail = jpeg(200, 120);
        byte[] thumbnail = jpeg(96, 96);
        UUID uploadKey = UUID.randomUUID();
        String photo = transferAndAwait(host, uploadKey, "ROUND", detail, thumbnail).getAssetId().toString();
        http.perform(reserveUpload(host, uploadKey, "ROUND", detail, thumbnail))
                .andExpect(status().isAccepted()).andExpect(jsonPath("$.assetId").value(photo));
        assertThat(transferAndAwait(stranger, uploadKey, "ROUND", detail, thumbnail).getAssetId().toString())
                .isNotEqualTo(photo);
        var draft = json.writeValueAsString(Map.of("title", "Karaoke comeback", "assetId", photo,
                "questions", List.of("Song choice", "Stage presence"),
                "recipients", Map.of("friendIds", List.of(voter), "groupIds", List.of(group))));
        var published = http.perform(post("/v1/rounds").with(as(host)).header("Idempotency-Key", "karaoke-once")
                .contentType(MediaType.APPLICATION_JSON).content(draft))
                .andExpect(status().isOk()).andReturn();
        String round = field(published, "id");
        assertThat(OffsetDateTime.parse(field(published, "closesAt")).toInstant())
                .isEqualTo(OffsetDateTime.parse(field(published, "openedAt")).toInstant().plusSeconds(3600));
        http.perform(post("/v1/rounds").with(as(host)).header("Idempotency-Key", "karaoke-once")
                .contentType(MediaType.APPLICATION_JSON).content(draft))
                .andExpect(status().isOk()).andExpect(jsonPath("$.id").value(round));
        http.perform(post("/v1/rounds").with(as(host)).header("Idempotency-Key", "karaoke-once")
                .contentType(MediaType.APPLICATION_JSON).content(draft.replace("Karaoke comeback", "Edited photo title")))
                .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("IDEMPOTENCY_MISMATCH"));
        http.perform(get("/v1/rounds/published").with(as(host)).header("Idempotency-Key", "karaoke-once"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.id").value(round));
        http.perform(get("/v1/rounds/published").with(as(voter)).header("Idempotency-Key", "karaoke-once"))
                .andExpect(status().isNotFound());

        http.perform(get("/v1/activity/feed?view=NOTIFICATIONS").with(as(host))).andExpect(status().isOk())
                .andExpect(jsonPath("$.items[?(@.kind == 'ROUND_SENT')]").isEmpty());
        http.perform(get("/v1/activity/feed?view=NOTIFICATIONS").with(as(host)).param("includeRoundDelivery", "true"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items[?(@.kind == 'ROUND_SENT')].entityId").value(contains(round)));
        http.perform(get("/v1/activity/feed?view=NOTIFICATIONS").with(as(voter)).param("includeRoundDelivery", "true"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items[?(@.kind == 'ROUND_SENT')]").isEmpty());

        http.perform(get("/r/{id}", round)).andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(content().string(containsString("Install the app")))
                .andExpect(content().string(containsString("https://install.example.test")))
                .andExpect(content().string(not(containsString("Karaoke comeback"))));
        http.perform(get("/.well-known/apple-app-site-association")).andExpect(status().isOk())
                .andExpect(jsonPath("$.applinks.details[0].components[1]['/']").value("/r/*"));
        http.perform(get("/v1/rounds/{id}", round)).andExpect(status().isUnauthorized())
                .andExpect(header().exists("WWW-Authenticate"))
                .andExpect(jsonPath("$.code").value("AUTH_REQUIRED"))
                .andExpect(jsonPath("$.requestId").isNotEmpty());
        http.perform(get("/v1/rounds/{id}", round).with(as(stranger))).andExpect(status().isNotFound());
        http.perform(get("/v1/media/{id}", photo).with(as(stranger))).andExpect(status().isNotFound());
        http.perform(get("/v1/media/{id}", photo).with(as(stranger)).param("variant", "THUMBNAIL"))
                .andExpect(status().isNotFound());
        http.perform(get("/v1/media/{id}", photo).with(as(voter))).andExpect(status().isOk())
                .andExpect(content().contentType(MediaType.IMAGE_JPEG))
                .andExpect(content().bytes(detail));
        http.perform(get("/v1/media/{id}", photo).with(as(voter)).param("variant", "THUMBNAIL"))
                .andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", "no-store, private"))
                .andExpect(content().bytes(thumbnail));
        http.perform(get("/v1/activity/feed?view=NOTIFICATIONS").with(as(voter))).andExpect(status().isOk())
                .andExpect(jsonPath("$.items[?(@.kind == 'ROUND_INVITE')].entityId").value(contains(round)))
                .andExpect(jsonPath("$.items[?(@.kind == 'ROUND_INVITE')].label").value(contains("Karaoke comeback")))
                .andExpect(jsonPath("$.items[?(@.kind == 'ROUND_INVITE')].pending").value(contains(true)));
        http.perform(get("/v1/activity/feed?view=NOTIFICATIONS").with(as(stranger))).andExpect(status().isOk())
                .andExpect(jsonPath("$.items[?(@.entityId == '" + round + "')]").isEmpty());
        jdbc.sql("""
                with history as (
                    insert into friend_requests (sender_id, recipient_id, status)
                    select :sender, :owner, 'DECLINED' from generate_series(1, 101) returning id
                )
                insert into activity_items (user_id, kind, entity_id)
                select :owner, 'FRIEND_REQUEST', id from history
                """).param("sender", stranger).param("owner", voter).update();
        http.perform(get("/v1/activity/feed?view=NOTIFICATIONS").with(as(voter)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items[?(@.entityId == '" + round + "')]").isEmpty());
        var pending = http.perform(get("/v1/activity/feed").param("view", "ACTIVE_VOTING").with(as(voter)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items[0].entityId").value(round))
                .andExpect(jsonPath("$.items[0].roundAssetId").value(photo))
                .andExpect(jsonPath("$.items[0].roundHostName").isNotEmpty())
                .andExpect(jsonPath("$.items[0].roundQuestionCount").value(2))
                .andExpect(jsonPath("$.items[0].roundClosesAt").value(field(published, "closesAt")))
                .andExpect(jsonPath("$.items[0].submittedAt").doesNotExist()).andReturn();
        http.perform(get("/v1/activity/feed").param("view", "SUBMITTED_VOTES").with(as(voter)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items").isEmpty());
        http.perform(get("/v1/activity/feed").param("view", "ACTIVE_VOTING").with(as(voter))
                .header("If-None-Match", pending.getResponse().getHeader("ETag"))).andExpect(status().isNotModified());
        var history = http.perform(get("/v1/activity/feed").param("view", "HISTORY").with(as(voter)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items.length()").value(50)).andReturn();
        http.perform(get("/v1/activity/feed").param("view", "HISTORY").param("cursor", field(history, "nextCursor"))
                .with(as(voter))).andExpect(status().isOk()).andExpect(jsonPath("$.items.length()").value(50))
                .andExpect(jsonPath("$.items[?(@.id == '" + json.readTree(history.getResponse().getContentAsString())
                        .get("items").get(49).get("id").asString() + "')]").isEmpty());
        jdbc.sql("""
                delete from activity_items where user_id = :owner and kind = 'FRIEND_REQUEST'
                    and entity_id in (select id from friend_requests where sender_id = :sender and recipient_id = :owner)
                """).param("sender", stranger).param("owner", voter).update();
        http.perform(get("/v1/rounds/{id}/results", round).with(as(voter))).andExpect(status().is4xxClientError());
        assertThat(jdbc.sql("select count(*) from push_deliveries").query(Long.class).single()).isZero();

        performJson(put("/v1/rounds/{id}/ballot", round).with(as(voter))
                , """
                        {"scores":[null,null]}
                        """)
                .andExpect(status().isBadRequest());
        http.perform(get("/v1/rounds/{id}", round).param("includeInitialResults", "true").with(as(voter)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.initialResults").doesNotHaveJsonPath());
        http.perform(get("/v1/rounds/{id}", round).param("includeInitialResults", "true").with(as(stranger)))
                .andExpect(status().isNotFound());
        var questions = json.readTree(published.getResponse().getContentAsString()).get("questions");
        var first = Map.of("questionId", questions.get(0).get("id").asString(), "score", 0);
        var second = Map.of("questionId", questions.get(1).get("id").asString(), "score", 5);
        var unknown = Map.of("questionId", UUID.randomUUID().toString(), "score", 2);
        for (var invalid : List.of(List.of(first), List.of(first, first), List.of(first, unknown))) {
            performJson(put("/v1/rounds/{id}/ballot", round).with(as(voter)), Map.of("scores", invalid))
                    .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("INCOMPLETE_BALLOT"));
        }
        for (Number invalid : List.of(-1, 6, 2.5)) {
            var invalidScore = Map.of("questionId", questions.get(0).get("id").asString(), "score", invalid);
            performJson(put("/v1/rounds/{id}/ballot", round).with(as(voter)), Map.of("scores", List.of(invalidScore, second)))
                    .andExpect(status().isBadRequest());
        }
        var ballot = json.writeValueAsString(Map.of("scores", List.of(second, first)));
        var receiptTimes = new ArrayList<OffsetDateTime>();
        for (int attempt = 0; attempt < 2; attempt++) {
            var receipt = http.perform(put("/v1/rounds/{id}/ballot", round).with(as(voter))
                    .contentType(MediaType.APPLICATION_JSON).content(ballot)).andExpect(status().isOk())
                    .andExpect(jsonPath("$.summary").exists()).andExpect(jsonPath("$.summary.invitedCount").value(1))
                    .andExpect(jsonPath("$.summary.votedCount").value(attempt))
                    .andExpect(jsonPath("$.summary.average").doesNotExist())
                    .andExpect(jsonPath("$.summary.questions").isEmpty()).andReturn();
            receiptTimes.add(OffsetDateTime.parse(field(receipt, "submittedAt")));
            roundSummaries.refreshPending();
        }
        var differentBallot = json.writeValueAsString(Map.of("scores", List.of(
                Map.of("questionId", questions.get(0).get("id").asString(), "score", 3),
                Map.of("questionId", questions.get(1).get("id").asString(), "score", 5))));
        http.perform(put("/v1/rounds/{id}/ballot", round).with(as(voter))
                .contentType(MediaType.APPLICATION_JSON).content(differentBallot)).andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("BALLOT_ALREADY_SUBMITTED"));
        http.perform(get("/v1/activity/feed").param("view", "ACTIVE_VOTING").with(as(voter)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items").isEmpty());
        var submitted = http.perform(get("/v1/activity/feed").param("view", "SUBMITTED_VOTES").with(as(voter)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items.length()").value(1))
                .andExpect(jsonPath("$.items[0].entityId").value(round))
                .andExpect(jsonPath("$.items[0].pending").value(false)).andReturn();
        var storedSubmission = jdbc.sql("select submitted_at from ballots where round_id = :round and voter_id = :voter")
                .param("round", UUID.fromString(round)).param("voter", voter).query(OffsetDateTime.class).single();
        assertThat(receiptTimes).extracting(OffsetDateTime::toInstant).containsExactly(
                storedSubmission.toInstant(), storedSubmission.toInstant());
        assertThat(OffsetDateTime.parse(json.readTree(submitted.getResponse().getContentAsString())
                .at("/items/0/submittedAt").asString()).toInstant()).isEqualTo(storedSubmission.toInstant());
        http.perform(get("/v1/activity/feed").param("view", "NOTIFICATIONS").with(as(voter)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items[?(@.kind == 'ROUND_INVITE')].entityId").value(contains(round)));
        for (String view : List.of("NOTIFICATIONS", "SUBMITTED_VOTES")) {
            http.perform(get("/v1/activity/feed").param("view", view).with(as(stranger)))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.items[?(@.entityId == '" + round + "')]").isEmpty());
        }
        var legacyResults = http.perform(get("/v1/rounds/{id}/results", round).with(as(voter))).andExpect(status().isOk())
                .andExpect(jsonPath("$.ownBallot.scores[0].score").value(0))
                .andExpect(jsonPath("$.ownBallot.summary.votedCount").value(1))
                .andExpect(jsonPath("$.ownBallotDetails").doesNotExist())
                .andExpect(jsonPath("$.summary.votedCount").value(1))
                .andExpect(jsonPath("$.summary.average").doesNotExist())
                .andExpect(jsonPath("$.summary.questions").isEmpty())
                .andExpect(jsonPath("$.ballots[0]").doesNotExist()).andReturn();
        var compactResults = http.perform(get("/v1/rounds/{id}/results", round).with(as(voter))
                        .param("compactOwnBallot", "true").header("If-None-Match", legacyResults.getResponse().getHeader("ETag")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.ownBallot").doesNotExist())
                .andExpect(jsonPath("$.ownBallotDetails.scores[0].score").value(0))
                .andExpect(jsonPath("$.ownBallotDetails.scores[1].score").value(5))
                .andExpect(jsonPath("$.ownBallotDetails.summary").doesNotExist())
                .andExpect(jsonPath("$.summary.average").doesNotExist())
                .andExpect(jsonPath("$.summary.questions").isEmpty()).andReturn();
        assertThat(OffsetDateTime.parse(json.readTree(compactResults.getResponse().getContentAsString())
                .at("/ownBallotDetails/submittedAt").asString()).toInstant()).isEqualTo(storedSubmission.toInstant());
        var bundled = http.perform(get("/v1/rounds/{id}", round).param("includeInitialResults", "true").with(as(voter)))
                .andExpect(status().isOk()).andReturn();
        assertThat(json.readTree(bundled.getResponse().getContentAsString()).get("initialResults"))
                .isEqualTo(json.readTree(compactResults.getResponse().getContentAsString()));
        http.perform(get("/v1/rounds/{id}", round).with(as(voter)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.initialResults").doesNotHaveJsonPath());
        http.perform(get("/v1/rounds/{id}", round).param("includeInitialResults", "true").with(as(host)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.initialResults.summary.average").value(2.5))
                .andExpect(jsonPath("$.initialResults.ballots").isEmpty());
        String compactTag = compactResults.getResponse().getHeader("ETag");
        http.perform(get("/v1/rounds/{id}/results", round).with(as(voter)).param("compactOwnBallot", "true")
                        .header("If-None-Match", compactTag))
                .andExpect(status().isNotModified());
        UUID roundId = UUID.fromString(round);
        jdbc.sql("delete from round_summaries where round_id = :round").param("round", roundId).update();
        http.perform(get("/v1/rounds/{id}/results", round).with(as(voter)).param("compactOwnBallot", "true")
                        .header("If-None-Match", compactTag))
                .andExpect(status().isNotModified());
        roundSummaries.refreshAll(roundId);
        http.perform(get("/v1/activity/feed?view=NOTIFICATIONS").with(as(voter))).andExpect(status().isOk())
                .andExpect(jsonPath("$.items[?(@.kind == 'ROUND_INVITE')].pending").value(contains(false)));
        var result = http.perform(get("/v1/rounds/{id}/results", round).with(as(host))).andExpect(status().isOk())
                .andExpect(jsonPath("$.summary.average").value(2.5))
                .andExpect(jsonPath("$.summary.questions.length()").value(2))
                .andExpect(jsonPath("$.ballots[0].voter.id").value(voter.toString()))
                .andExpect(jsonPath("$.ballots[0].voter.displayName").value("friendvotes"))
                .andExpect(jsonPath("$.ballots[0].scores[0].questionId").value(first.get("questionId")))
                .andExpect(jsonPath("$.ballots[0].scores[0].score").value(0))
                .andExpect(jsonPath("$.ballots[0].scores[1].questionId").value(second.get("questionId")))
                .andExpect(jsonPath("$.ballots[0].scores[1].score").value(5)).andReturn();
        assertThat(OffsetDateTime.parse(json.readTree(result.getResponse().getContentAsString())
                .at("/ballots/0/submittedAt").asString()).toInstant()).isEqualTo(storedSubmission.toInstant());
        var compact = http.perform(get("/v1/rounds/{id}/results", round).with(as(host)).param("includeBallots", "false"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.summary.average").value(2.5))
                .andExpect(jsonPath("$.ballots[0]").doesNotExist()).andReturn();
        http.perform(get("/v1/rounds/{id}/results", round).with(as(host)).param("includeBallots", "false")
                        .header("If-None-Match", compact.getResponse().getHeader("ETag")))
                .andExpect(status().isNotModified());
        String etag = result.getResponse().getHeader("ETag");
        assertThat(etag).isNotBlank();
        http.perform(get("/v1/rounds/{id}/results", round).with(as(host)).header("If-None-Match", etag))
                .andExpect(status().isNotModified());
        var openRounds = get("/v1/me/rounds").param("openOnly", "true").with(as(host));
        var feed = http.perform(openRounds)
                .andExpect(status().isOk()).andExpect(jsonPath("$.items[0].id").value(round)).andReturn();
        String feedTag = feed.getResponse().getHeader("ETag");
        assertThat(feedTag).isNotBlank();
        http.perform(openRounds.header("If-None-Match", feedTag)).andExpect(status().isNotModified());
        http.perform(get("/v1/me/rounds").param("openOnly", "true").with(as(voter)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items").isEmpty());
        http.perform(post("/v1/rounds/{id}/close", round).with(as(host))).andExpect(status().isNoContent());
        http.perform(openRounds)
                .andExpect(status().isOk()).andExpect(jsonPath("$.items").isEmpty());
        http.perform(get("/v1/me/rounds").with(as(host)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items[0].status").value("CLOSED"));
        var closedResults = http.perform(get("/v1/rounds/{id}/results", round).with(as(voter)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.status").value("CLOSED"))
                .andExpect(jsonPath("$.summary.votedCount").value(1))
                .andExpect(jsonPath("$.summary.average").doesNotExist())
                .andExpect(jsonPath("$.summary.questions").isEmpty())
                .andExpect(jsonPath("$.ownBallot.scores[1].score").value(5)).andReturn();
        performJson(put("/v1/rounds/{id}/hidden", round).with(as(host))
                , """
                        {"hidden":true}
                        """).andExpect(status().isNoContent());
        var changed = jdbc.sql("select updated_at from rounds where id=:id")
                .param("id", roundId).query(OffsetDateTime.class).single();
        performJson(put("/v1/rounds/{id}/hidden", round).with(as(host)), Map.of("hidden", true))
                .andExpect(status().isNoContent());
        assertThat(jdbc.sql("select updated_at from rounds where id=:id")
                .param("id", roundId).query(OffsetDateTime.class).single()).isEqualTo(changed);
        http.perform(delete("/v1/rounds/{id}", round).with(as(voter))).andExpect(status().isNotFound());
        http.perform(get("/v1/me/rounds").with(as(host))).andExpect(status().isOk()).andExpect(jsonPath("$.items").isEmpty());
        http.perform(get("/v1/me/rounds").param("includeHidden", "true").with(as(host))).andExpect(status().isOk())
                .andExpect(jsonPath("$.items[0].id").value(round));
        int year = Year.now(ZoneOffset.UTC).getValue();
        http.perform(get("/v1/me/rounds").param("includeHidden", "true").param("year", Integer.toString(year))
                .with(as(host))).andExpect(status().isOk()).andExpect(jsonPath("$.items[0].id").value(round));
        http.perform(get("/v1/me/rounds").param("includeHidden", "true").param("year", Integer.toString(year - 1))
                .with(as(host))).andExpect(status().isOk()).andExpect(jsonPath("$.items").isEmpty());
        http.perform(put("/v1/blocks/{id}", voter).with(as(host))).andExpect(status().isNoContent());
        http.perform(get("/v1/rounds/{id}/results", round).with(as(voter))
                        .header("If-None-Match", closedResults.getResponse().getHeader("ETag")))
                .andExpect(status().isNotFound());
        http.perform(get("/v1/media/{id}", photo).with(as(voter))).andExpect(status().isNotFound());
        http.perform(get("/v1/media/{id}", photo).with(as(voter)).param("variant", "THUMBNAIL"))
                .andExpect(status().isNotFound());
        http.perform(get("/v1/rounds/{id}/results", round).with(as(host)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.summary.votedCount").value(0))
                .andExpect(jsonPath("$.ballots").isEmpty());
        http.perform(delete("/v1/blocks/{id}", voter).with(as(host))).andExpect(status().isNoContent());
        http.perform(get("/v1/activity/feed?view=NOTIFICATIONS").with(as(voter))).andExpect(status().isOk())
                .andExpect(jsonPath("$.items[?(@.entityId == '" + round + "')]").isEmpty());
        http.perform(get("/v1/rounds/{id}", round).with(as(voter))).andExpect(status().isNotFound());
        http.perform(delete("/v1/me").with(as(voter))).andExpect(status().isForbidden());
        http.perform(delete("/v1/me").with(jwt().jwt(token -> token.subject(voter.toString()).claim("sid", voter.toString()).claim("email_code_at",
                List.of(Instant.now().toString())))))
                .andExpect(status().isNoContent());
        http.perform(get("/v1/rounds/{id}/results", round).with(as(host)).header("If-None-Match", etag))
                .andExpect(status().isOk()).andExpect(jsonPath("$.summary.votedCount").value(0))
                .andExpect(jsonPath("$.summary.average").doesNotExist());
        http.perform(get("/v1/me").with(as(voter))).andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("ACCESS_DENIED"))
                .andExpect(jsonPath("$.requestId").isNotEmpty());
        http.perform(delete("/v1/rounds/{id}", round).with(as(host))).andExpect(status().isNoContent());
        http.perform(delete("/v1/rounds/{id}", round).with(as(host))).andExpect(status().isNotFound());
        http.perform(get("/v1/rounds/{id}", round).with(as(host))).andExpect(status().isNotFound());
    }

    @Test
    void productBriefBallotsIncludeZeroAndRevealTheAverageAtThreeOfFive() throws Exception {
        UUID host = profile("briefpizzahost");
        var voters = List.of(profile("briefalba"), profile("briefbea"), profile("briefcora"),
                profile("briefdia"), profile("briefeva"));
        jdbc.sql("insert into friendships(user_id, friend_id) select :host, id from accounts where id in (:voters)")
                .param("host", host).param("voters", voters).update();
        UUID photo = UUID.randomUUID();
        jdbc.sql("insert into media_assets(id, owner_id) values (:asset, :owner)")
                .param("asset", photo).param("owner", host).update();
        var prompts = List.of("Flavor", "Crust", "Would order again");
        var draft = json.writeValueAsString(Map.of("title", "Homemade pizza", "assetId", photo, "questions", prompts,
                "recipients", Map.of("friendIds", voters, "groupIds", List.of())));
        var published = http.perform(post("/v1/rounds").with(as(host)).header("Idempotency-Key", "brief-pizza-round")
                        .contentType(MediaType.APPLICATION_JSON).content(draft))
                .andExpect(status().isOk()).andExpect(jsonPath("$.questions[*].label")
                        .value(contains("Flavor", "Crust", "Would order again"))).andReturn();
        String round = field(published, "id");
        var questions = json.readTree(published.getResponse().getContentAsString()).get("questions");
        var ballotPath = "/v1/rounds/{id}/ballot";
        var resultsPath = "/v1/rounds/{id}/results";
        var example = RoundApiExamples.example("savedZero");
        var zero = example.path("body");
        List<Integer> zeroScores = zero.path("scores").valueStream().map(score -> score.path("score").asInt()).toList();
        var ratings = List.of(zeroScores, List.of(5, 4, 5), List.of(5, 4, 5));
        var submissions = new ArrayList<String>();
        var receipts = new ArrayList<MvcResult>();
        for (int voter = 0; voter < ratings.size(); voter++) {
            var scores = new ArrayList<Map<String, Object>>();
            for (int question = 0; question < prompts.size(); question++) {
                scores.add(Map.of("questionId", questions.get(question).get("id").asString(), "score", ratings.get(voter).get(question)));
            }
            String body = json.writeValueAsString(Map.of("scores", scores));
            submissions.add(body);
            receipts.add(http.perform(put(ballotPath, round).with(as(voters.get(voter)))
                            .contentType(MediaType.APPLICATION_JSON).content(body))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.summary.votedCount").value(voter)).andReturn());
            roundSummaries.refreshPending();
            if (voter < 2) {
                http.perform(get(resultsPath, round).param("compactOwnBallot", "true").with(as(voters.getFirst())))
                        .andExpect(status().isOk()).andExpect(jsonPath("$.summary.votedCount").value(voter + 1))
                        .andExpect(jsonPath("$.summary.average").doesNotExist()).andExpect(jsonPath("$.summary.questions").isEmpty())
                        .andExpect(jsonPath("$.ownBallotDetails.scores[*].score").value(contains(0, 5, 5)))
                        .andExpect(jsonPath("$.ballots").isEmpty());
            }
        }
        var firstReceipt = receipts.getFirst().getResponse();
        assertThat(firstReceipt.getStatus()).isEqualTo(example.path("status").asInt());
        var firstBody = json.readTree(firstReceipt.getContentAsString());
        assertThat(firstBody.path("scores").valueStream().map(score -> score.path("score").asInt()).toList())
                .isEqualTo(zeroScores);
        assertThat(firstBody.path("summary")).isEqualTo(zero.path("summary"));
        assertThat(OffsetDateTime.parse(firstBody.path("submittedAt").asString())).isNotNull();

        http.perform(put(ballotPath, round).with(as(voters.getFirst())).contentType(MediaType.APPLICATION_JSON)
                        .content(submissions.getFirst()))
                .andExpect(status().isOk()).andExpect(jsonPath("$.submittedAt").value(field(receipts.getFirst(), "submittedAt")))
                .andExpect(jsonPath("$.summary.votedCount").value(3)).andExpect(jsonPath("$.summary.average").value(4.2));

        http.perform(get(resultsPath, round).param("compactOwnBallot", "true").with(as(voters.getFirst())))
                .andExpect(status().isOk()).andExpect(jsonPath("$.role").value("VOTER"))
                .andExpect(jsonPath("$.summary.invitedCount").value(5)).andExpect(jsonPath("$.summary.votedCount").value(3))
                .andExpect(jsonPath("$.summary.average").value(4.2))
                .andExpect(jsonPath("$.ownBallotDetails.scores[*].score").value(contains(0, 5, 5)))
                .andExpect(jsonPath("$.ballots").isEmpty());
        http.perform(get(resultsPath, round).with(as(host))).andExpect(status().isOk())
                .andExpect(jsonPath("$.role").value("HOST"))
                .andExpect(jsonPath("$.summary.invitedCount").value(5)).andExpect(jsonPath("$.summary.votedCount").value(3))
                .andExpect(jsonPath("$.summary.average").value(4.2))
                .andExpect(jsonPath("$.summary.questions[*].average").value(contains(3.3, 4.3, 5.0)))
                .andExpect(jsonPath("$.ballots[*].voter.displayName")
                        .value(containsInAnyOrder("briefalba", "briefbea", "briefcora")));
        http.perform(get("/v1/me/rounds").with(as(host))).andExpect(status().isOk())
                .andExpect(jsonPath("$.items[0].id").value(round)).andExpect(jsonPath("$.items[0].invitedCount").value(5))
                .andExpect(jsonPath("$.items[0].votedCount").value(3)).andExpect(jsonPath("$.items[0].average").value(4.2));
        for (UUID unsubmitted : voters.subList(3, voters.size())) {
            http.perform(get("/v1/rounds/{id}", round).with(as(unsubmitted))).andExpect(status().isOk())
                    .andExpect(jsonPath("$.role").value("VOTER")).andExpect(jsonPath("$.voted").value(false));
            http.perform(get(resultsPath, round).with(as(unsubmitted))).andExpect(status().isForbidden())
                    .andExpect(jsonPath("$.code").value("VOTE_REQUIRED"));
        }
    }

    @Test
    void refreshesDifferentRoundTalliesInTheSameBatch() throws Exception {
        UUID host = profile("batchrefreshhost");
        UUID voter = profile("batchrefreshvoter");
        var rounds = List.of(UUID.randomUUID(), UUID.randomUUID(), UUID.randomUUID());
        UUID rated = rounds.getFirst();
        UUID unanswered = rounds.get(1);
        jdbc.sql("""
                insert into rounds(id, owner_id, title, closes_at)
                values (:rated, :host, 'Rated round', now() + interval '1 day'),
                       (:unanswered, :host, 'Unanswered round', now() + interval '1 day'),
                       (:empty, :host, 'Empty round', now() + interval '1 day')
                """).param("rated", rated).param("unanswered", unanswered).param("empty", rounds.getLast())
                .param("host", host).update();
        jdbc.sql("""
                insert into round_questions(round_id, position, prompt)
                values (:rated, 0, 'First question'), (:rated, 1, 'Second question'),
                       (:unanswered, 0, 'Unanswered question')
                """).param("rated", rated).param("unanswered", unanswered).update();
        jdbc.sql("insert into round_recipients(round_id, user_id) values (:round, :voter)")
                .param("round", rated).param("voter", voter).update();
        jdbc.sql("""
                with ballot as (
                    insert into ballots(round_id, voter_id) values (:round, :voter) returning id
                )
                insert into ballot_scores(round_id, ballot_id, question_id, score)
                select q.round_id, b.id, q.id, 5 * q.position
                from round_questions q cross join ballot b where q.round_id = :round
                """).param("round", rated).param("voter", voter).update();
        jdbc.sql("insert into round_summary_work(round_id) select id from rounds where id in (:rounds)")
                .param("rounds", rounds).update();

        roundSummaries.refreshPending();

        // A shared calculation must match independent expected values, including a real zero.
        assertThat(jdbc.sql("""
                select count(*) from round_summaries s join (values
                    (:rated, 1, 1, 2, 5, array[0,5]),
                    (:unanswered, 0, 0, 0, 0, array[0]),
                    (:empty, 0, 0, 0, 0, array[]::integer[])
                ) expected(id, invited, voted, scores, total, questions) on s.round_id = expected.id
                where (s.invited_count, s.voted_count, s.score_count, s.score_total, s.question_totals)
                    = (expected.invited, expected.voted, expected.scores, expected.total, expected.questions)
                """).param("rated", rated).param("unanswered", unanswered).param("empty", rounds.getLast())
                .query(Integer.class).single()).isEqualTo(3);
        assertThat(jdbc.sql("""
                select count(*) from round_summaries s
                cross join lateral compute_round_summary(s.round_id) canonical
                where s.round_id in (:rounds)
                    and (s.invited_count, s.voted_count, s.score_count, s.score_total, s.question_totals)
                    is not distinct from (canonical.invited_count, canonical.voted_count, canonical.score_count,
                        canonical.score_total, canonical.question_totals)
                """).param("rounds", rounds).query(Integer.class).single()).isEqualTo(3);
        assertThat(jdbc.sql("select count(*) from round_summary_work where round_id in (:rounds)")
                .param("rounds", rounds).query(Integer.class).single()).isZero();
    }

    @Test
    void ballotsShareTheRoundLockAndProjectDurableSummaries() throws Exception {
        UUID host = profile("sharedroundhost");
        var voters = List.of(profile("concurrentalba"), profile("concurrentbea"), profile("concurrentcora"),
                profile("concurrentdia"), profile("concurrenteva"));
        jdbc.sql("insert into friendships(user_id, friend_id) select :host, id from accounts where id in (:voters)")
                .param("host", host).param("voters", voters).update();
        UUID photo = UUID.randomUUID();
        jdbc.sql("insert into media_assets(id, owner_id) values (:asset, :owner)")
                .param("asset", photo).param("owner", host).update();
        var draft = json.writeValueAsString(Map.of("title", "Concurrent votes", "assetId", photo,
                "questions", List.of("How was it?"), "recipients", Map.of("friendIds", voters, "groupIds", List.of())));
        var published = http.perform(post("/v1/rounds").with(as(host)).header("Idempotency-Key", "shared-lock-round")
                        .contentType(MediaType.APPLICATION_JSON).content(draft))
                .andExpect(status().isOk()).andReturn();
        UUID round = UUID.fromString(field(published, "id"));
        var question = json.readTree(published.getResponse().getContentAsString()).at("/questions/0/id").asString();
        var ballotPath = "/v1/rounds/{id}/ballot";
        var body = json.writeValueAsString(Map.of("scores", List.of(Map.of("questionId", question, "score", 0))));
        var different = json.writeValueAsString(Map.of("scores", List.of(Map.of("questionId", question, "score", 5))));

        try (var executor = Executors.newVirtualThreadPerTaskExecutor();
                var holder = context.getBean(javax.sql.DataSource.class).getConnection()) {
            holder.setAutoCommit(false);
            try (var lock = holder.prepareStatement("select id from rounds where id=? for share")) {
                lock.setObject(1, round);
                lock.executeQuery().close();
                try {
                    var start = new CountDownLatch(1);
                    var submissions = new ArrayList<Future<MvcResult>>();
                    for (UUID voter : List.of(voters.get(0), voters.get(0), voters.get(1), voters.get(2))) {
                        submissions.add(executor.submit(() -> {
                            start.await();
                            return http.perform(put(ballotPath, round).with(as(voter))
                                            .contentType(MediaType.APPLICATION_JSON).content(body))
                                    .andExpect(status().isOk()).andExpect(jsonPath("$.scores[0].score").value(0)).andReturn();
                        }));
                    }
                    start.countDown();
                    for (var submission : submissions) submission.get(5, TimeUnit.SECONDS);
                    assertThat(field(submissions.get(0).get(), "submittedAt"))
                            .isEqualTo(field(submissions.get(1).get(), "submittedAt"));
                    roundSummaries.refreshPending();
                    assertThat(jdbc.sql("select count(*) from round_summary_work where round_id=:round")
                            .param("round", round).query(Integer.class).single()).isEqualTo(3);
                } finally {
                    holder.rollback();
                }
            }

            http.perform(put(ballotPath, round).with(as(voters.getFirst()))
                            .contentType(MediaType.APPLICATION_JSON).content(different))
                    .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("BALLOT_ALREADY_SUBMITTED"));
            context.getBean(TransactionTemplate.class).executeWithoutResult(status -> {
                roundSummaries.refreshPending();
                status.setRollbackOnly();
            });
            assertThat(jdbc.sql("select count(*) from round_summary_work where round_id=:round")
                    .param("round", round).query(Integer.class).single()).isEqualTo(3);
            http.perform(get("/v1/rounds/{id}/results", round).with(as(host)))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.summary.votedCount").value(0));
            roundSummaries.refreshPending();
            http.perform(get("/v1/rounds/{id}/results", round).with(as(host)))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.summary.votedCount").value(3));

            jdbc.sql("delete from round_summaries where round_id=:round").param("round", round).update();
            http.perform(put(ballotPath, round).with(as(voters.get(3)))
                            .contentType(MediaType.APPLICATION_JSON).content(body))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.summary.votedCount").value(4));

            try (var close = holder.prepareStatement("update rounds set status='CLOSED' where id=?")) {
                close.setObject(1, round);
                close.executeUpdate();
                var vote = executor.submit(() -> http.perform(put(ballotPath, round).with(as(voters.getLast()))
                                .contentType(MediaType.APPLICATION_JSON).content(body))
                        .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("VOTING_ENDED")));
                try (var waiting = holder.createStatement()) {
                    long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(5);
                    boolean blocked = false;
                    while (!blocked && System.nanoTime() < deadline) {
                        try (var rows = waiting.executeQuery("""
                                select exists(select from pg_stat_activity where pg_backend_pid()=any(pg_blocking_pids(pid)))
                                """)) {
                            rows.next();
                            blocked = rows.getBoolean(1);
                        }
                        if (!blocked) Thread.sleep(20);
                    }
                    assertThat(blocked).isTrue();
                } finally {
                    holder.commit();
                }
                vote.get(5, TimeUnit.SECONDS);
            }
            http.perform(put(ballotPath, round).with(as(voters.getFirst()))
                            .contentType(MediaType.APPLICATION_JSON).content(body))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.scores[0].score").value(0));
            http.perform(put(ballotPath, round).with(as(voters.getFirst()))
                            .contentType(MediaType.APPLICATION_JSON).content(different))
                    .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("BALLOT_ALREADY_SUBMITTED"));
        }

        assertThat(jdbc.sql("select count(*) from ballots where round_id=:round")
                .param("round", round).query(Integer.class).single()).isEqualTo(4);
        http.perform(put("/v1/blocks/{id}", voters.get(3)).with(as(host))).andExpect(status().isNoContent());
        http.perform(get("/v1/rounds/{id}/results", round).with(as(voters.get(3))))
                .andExpect(status().isNotFound());
        http.perform(get("/v1/rounds/{id}/results", round).with(as(host)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.summary.votedCount").value(3));
        roundSummaries.refreshPending();
        assertThat(jdbc.sql("select count(*) from round_summary_work where round_id=:round")
                .param("round", round).query(Integer.class).single()).isZero();
        assertThat(jdbc.sql("select voted_count from round_summaries where round_id=:round")
                .param("round", round).query(Integer.class).single()).isEqualTo(3);
        assertThat(jdbc.sql("select count(*) from ballots where round_id=:round")
                .param("round", round).query(Integer.class).single()).isEqualTo(3);
        assertThat(jdbc.sql("select kind from activity_items where entity_id=:round and user_id=:host")
                .param("round", round).param("host", host).query(String.class).list()).contains("FIRST_BALLOT")
                .doesNotContain("ALL_VOTES_IN");
    }

    @Test
    void decliningAnInvitationRevokesRoundMediaResultsAndActivityAccess() throws Exception {
        UUID host = profile("declinehost");
        UUID recipient = profile("declinesround");
        jdbc.sql("insert into friendships(user_id, friend_id) values (:host, :recipient), (:recipient, :host)")
                .param("host", host).param("recipient", recipient).update();
        UUID photo = UUID.randomUUID();
        jdbc.sql("insert into media_assets(id, owner_id) values (:asset, :owner)")
                .param("asset", photo).param("owner", host).update();
        storage.putObject(request -> request.bucket(PHOTO_BUCKET).key(photo + ".jpg"), RequestBody.fromBytes(new byte[]{1}));
        String draft = json.writeValueAsString(Map.of("title", "Private title", "assetId", photo,
                "questions", List.of("Private question"), "recipients", Map.of("friendIds", List.of(recipient), "groupIds", List.of())));
        var published = http.perform(post("/v1/rounds").with(as(host)).header("Idempotency-Key", "decline-round")
                .contentType(MediaType.APPLICATION_JSON).content(draft)).andExpect(status().isOk()).andReturn();
        String round = field(published, "id");

        http.perform(get("/v1/rounds/{id}", round).with(as(recipient))).andExpect(status().isOk())
                .andExpect(jsonPath("$.title").value("Private title"));
        http.perform(get("/v1/media/{id}", photo).with(as(recipient))).andExpect(status().isOk());
        http.perform(get("/v1/media/{id}", photo).with(as(recipient)).param("variant", "THUMBNAIL"))
                .andExpect(status().isOk()).andExpect(content().bytes(new byte[]{1}));
        http.perform(get("/v1/activity/feed").with(as(recipient)).param("view", "PENDING"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items[0].entityId").value(round));
        var buffered = new CountDownLatch(1);
        var resume = new CountDownLatch(1);
        doAnswer(invocation -> {
            var bytes = invocation.callRealMethod();
            buffered.countDown();
            assertThat(resume.await(5, TimeUnit.SECONDS)).isTrue();
            return bytes;
        }).when(storage).getObjectAsBytes(org.mockito.ArgumentMatchers.<Consumer<GetObjectRequest.Builder>>any());
        try (var executor = Executors.newVirtualThreadPerTaskExecutor()) {
            var pendingPhoto = executor.submit(() -> http.perform(get("/v1/media/{id}", photo).with(as(recipient)))
                    .andExpect(status().isNotFound()).andExpect(jsonPath("$.code").value("PHOTO_NOT_FOUND")));
            try {
                assertThat(buffered.await(5, TimeUnit.SECONDS)).isTrue();
                for (int attempt = 0; attempt < 2; attempt++) {
                    http.perform(post("/v1/rounds/{id}/decline", round).with(as(recipient))).andExpect(status().isNoContent());
                }
            } finally {
                resume.countDown();
            }
            pendingPhoto.get(5, TimeUnit.SECONDS);
        }
        var denied = http.perform(get("/v1/rounds/{id}", round).with(as(recipient))).andExpect(status().isNotFound())
                .andExpect(jsonPath("$.code").value("ROUND_UNAVAILABLE")).andReturn();
        assertThat(denied.getResponse().getContentAsString()).doesNotContain(
                "Private title", "Private question", host.toString(), photo.toString(), "declinehost");
        http.perform(get("/v1/media/{id}", photo).with(as(recipient))).andExpect(status().isNotFound());
        http.perform(get("/v1/media/{id}", photo).with(as(recipient)).param("variant", "THUMBNAIL"))
                .andExpect(status().isNotFound());
        http.perform(get("/v1/rounds/{id}/results", round).with(as(recipient))).andExpect(status().isNotFound())
                .andExpect(jsonPath("$.code").value("ROUND_UNAVAILABLE"));
        http.perform(get("/v1/activity/feed?view=NOTIFICATIONS").with(as(recipient))).andExpect(status().isOk())
                .andExpect(jsonPath("$.items").isEmpty());
        for (String view : List.of("HISTORY", "ACTIVE_VOTING", "NOTIFICATIONS", "SUBMITTED_VOTES")) {
            http.perform(get("/v1/activity/feed").with(as(recipient)).param("view", view))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.items").isEmpty());
        }
        http.perform(get("/v1/rounds/{id}/results", round).with(as(host))).andExpect(status().isOk())
                .andExpect(jsonPath("$.summary.invitedCount").value(1)).andExpect(jsonPath("$.summary.votedCount").value(0));
    }

    @Test
    void localPushIsNoopWhilePreferencesAndActivityWork() throws Exception {
        UUID voter = profile("localnotifications");
        UUID host = profile("notificationhost");
        UUID device = UUID.randomUUID();
        performJson(put("/v1/devices/{id}", device).with(as(voter)), """
                        {"fcmToken":"local-test-device"}
                        """).andExpect(status().isNoContent());
        assertThat(jdbc.sql("select id from push_devices where id = :device")
                .param("device", device).query(UUID.class).optional()).isEmpty();

        var invalid = performJson(put("/v1/devices/{id}", device).with(as(voter))
                , """
                        {"fcmToken":"has whitespace"}
                        """).andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("INVALID_INPUT"))
                .andReturn();
        var requestId = invalid.getResponse().getHeader("X-Request-ID");
        assertThat(requestId).isNotNull().isEqualTo(field(invalid, "requestId"));
        assertThat(invalid.getResponse().getContentAsString()).doesNotContain("has whitespace");

        http.perform(get("/v1/notification-preferences").with(as(voter)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.friendActivity").value(true));
        performJson(patch("/v1/notification-preferences").with(as(voter)), """
                        {"category":"friendActivity","enabled":false}
                        """).andExpect(status().isOk());
        performJson(patch("/v1/notification-preferences").with(as(voter)), """
                        {"category":"roundUpdates","enabled":false}
                        """).andExpect(status().isOk());
        http.perform(get("/v1/notification-preferences").with(as(voter))).andExpect(status().isOk())
                .andExpect(jsonPath("$.friendActivity").value(false)).andExpect(jsonPath("$.roundUpdates").value(false));
        var request = json.writeValueAsString(Map.of("recipientId", voter));
        http.perform(post("/v1/friend-requests").with(as(host)).contentType(MediaType.APPLICATION_JSON).content(request))
                .andExpect(status().isOk());
        http.perform(get("/v1/activity/feed?view=NOTIFICATIONS").with(as(voter))).andExpect(status().isOk())
                .andExpect(jsonPath("$.items[?(@.kind == 'FRIEND_REQUEST')].pending").value(contains(true)));
        assertThat(jdbc.sql("select count(*) from push_deliveries").query(Long.class).single()).isZero();
    }

    private UUID seedSubmittedInvite(UUID host, UUID voter, String title) {
        UUID round = jdbc.sql("""
                insert into rounds(owner_id, title, closes_at, status)
                values (:host, :title, now() - interval '1 day', 'CLOSED') returning id
                """).param("host", host).param("title", title).query(UUID.class).single();
        jdbc.sql("insert into round_recipients(round_id, user_id) values (:round, :voter)")
                .param("round", round).param("voter", voter).update();
        jdbc.sql("insert into activity_items(user_id, kind, entity_id) values (:voter, 'ROUND_INVITE', :round)")
                .param("voter", voter).param("round", round).update();
        jdbc.sql("insert into ballots(round_id, voter_id) values (:round, :voter)")
                .param("round", round).param("voter", voter).update();
        return round;
    }

    @Test
    void roundInviteSendsCountNewRecipientsAndReplayAfterClosing() throws Exception {
        UUID host = profile("invitesendhost");
        UUID invited = profile("invitesendoriginal");
        UUID added = profile("invitesendnew");
        UUID ineligible = profile("invitesendother");
        jdbc.sql("insert into friendships(user_id, friend_id) values (:host, :invited), (:host, :added)")
                .param("host", host).param("invited", invited).param("added", added).update();
        UUID photo = UUID.randomUUID();
        jdbc.sql("insert into media_assets(id, owner_id) values (:asset, :owner)")
                .param("asset", photo).param("owner", host).update();
        String draft = json.writeValueAsString(Map.of("title", "More invitations", "assetId", photo,
                "questions", List.of("How did it go?"), "recipients", Map.of("friendIds", List.of(invited), "groupIds", List.of())));
        var published = http.perform(post("/v1/rounds").with(as(host)).header("Idempotency-Key", "publish-for-invites")
                .contentType(MediaType.APPLICATION_JSON).content(draft)).andExpect(status().isOk()).andReturn();
        UUID round = UUID.fromString(field(published, "id"));
        String selection = json.writeValueAsString(Map.of("friendIds", List.of(invited, added, added, ineligible),
                "groupIds", List.of()));

        http.perform(post("/v1/rounds/{id}/invites", round).with(as(host)).header("Idempotency-Key", "invite-new")
                .contentType(MediaType.APPLICATION_JSON).content(selection))
                .andExpect(status().isOk()).andExpect(jsonPath("$.addedCount").value(1));
        String reordered = json.writeValueAsString(Map.of("friendIds", List.of(ineligible, added, invited), "groupIds", List.of()));
        http.perform(post("/v1/rounds/{id}/invites", round).with(as(host)).header("Idempotency-Key", "invite-new")
                .contentType(MediaType.APPLICATION_JSON).content(reordered))
                .andExpect(status().isOk()).andExpect(jsonPath("$.addedCount").value(1));
        String changed = json.writeValueAsString(Map.of("friendIds", List.of(invited, added), "groupIds", List.of()));
        http.perform(post("/v1/rounds/{id}/invites", round).with(as(host)).header("Idempotency-Key", "invite-new")
                .contentType(MediaType.APPLICATION_JSON).content(changed))
                .andExpect(status().isConflict());
        http.perform(post("/v1/rounds/{id}/invites", round).with(as(host)).header("Idempotency-Key", "invite-again")
                .contentType(MediaType.APPLICATION_JSON).content(selection))
                .andExpect(status().isOk()).andExpect(jsonPath("$.addedCount").value(0));
        http.perform(post("/v1/rounds/{id}/invites", round).with(as(invited)).header("Idempotency-Key", "invite-new")
                .contentType(MediaType.APPLICATION_JSON).content(selection))
                .andExpect(status().isNotFound()).andExpect(jsonPath("$.code").value("ROUND_UNAVAILABLE"));

        jdbc.sql("insert into round_invite_sends (round_id, send_key) values (:round, 'legacy-send')")
                .param("round", round).update();
        http.perform(post("/v1/rounds/{id}/close", round).with(as(host))).andExpect(status().isNoContent());
        http.perform(post("/v1/rounds/{id}/invites", round).with(as(host)).header("Idempotency-Key", "invite-new")
                .contentType(MediaType.APPLICATION_JSON).content(selection))
                .andExpect(status().isOk()).andExpect(jsonPath("$.addedCount").value(1));
        http.perform(post("/v1/rounds/{id}/invites", round).with(as(host)).header("Idempotency-Key", "legacy-send")
                .contentType(MediaType.APPLICATION_JSON).content(selection))
                .andExpect(status().isOk()).andExpect(jsonPath("$.addedCount").value(0));
        http.perform(post("/v1/rounds/{id}/invites", round).with(as(host)).header("Idempotency-Key", "invite-closed")
                .contentType(MediaType.APPLICATION_JSON).content(selection))
                .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("VOTING_ENDED"));
        http.perform(get("/v1/rounds/{id}/results", round).with(as(host))).andExpect(status().isOk())
                .andExpect(jsonPath("$.summary.invitedCount").value(2));
        assertThat(jdbc.sql("select user_id from activity_items where kind = 'ROUND_INVITE' and entity_id = :round")
                .param("round", round).query(UUID.class).list()).containsExactlyInAnyOrder(invited, added);
    }
}
