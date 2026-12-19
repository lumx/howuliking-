package app.howuliking;

import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.contains;
import static org.hamcrest.Matchers.containsString;
import static org.hamcrest.Matchers.not;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

class PeopleAndGroupsApiTest extends AppFlowFixture {
    @Test
    void onlyTheRecipientCanAcceptAndStaleDecisionsCannotChangeANewerRequest() throws Exception {
        UUID sender = profile("decision_sender");
        UUID recipient = profile("decision_recipient");
        UUID stranger = profile("decision_stranger");
        String path = "/v1/friend-requests/{id}/decision";
        String original = field(performJson(post("/v1/friend-requests").with(as(sender)), Map.of("recipientId", recipient))
                .andExpect(status().isOk()).andReturn(), "id");
        performJson(post(path, original).with(as(sender)), Map.of("decision", "ACCEPT")).andExpect(status().isForbidden());
        performJson(post(path, original).with(as(stranger)), Map.of("decision", "ACCEPT")).andExpect(status().isNotFound());
        performJson(post(path, original).with(as(recipient)), Map.of("decision", "CANCEL")).andExpect(status().isForbidden());
        performJson(post(path, original).with(as(sender)), Map.of("decision", "CANCEL")).andExpect(status().isOk());
        String current = field(performJson(post("/v1/friend-requests").with(as(sender)), Map.of("recipientId", recipient))
                .andExpect(status().isOk()).andReturn(), "id");
        for (String decision : List.of("ACCEPT", "DECLINE_AND_BLOCK")) {
            performJson(post(path, original).with(as(recipient)), Map.of("decision", decision))
                    .andExpect(status().isNotFound()).andExpect(jsonPath("$.code").value("REQUEST_UNAVAILABLE"));
        }
        performJson(post(path, current).with(as(recipient)), Map.of("decision", "ACCEPT"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.state").value("ACCEPTED"));
    }

    @Test
    void directorySearchFindsUnloadedRowsAndGroupEditsPreserveUnloadedMembers() throws Exception {
        UUID owner = profile("directoryowner");
        UUID other = profile("directoryother");
        var friends = seedFriends(owner, 10000);
        var first = http.perform(get("/v1/friends/page").with(as(owner))).andExpect(status().isOk())
                .andExpect(jsonPath("$.items.length()").value(20)).andReturn();
        var second = http.perform(get("/v1/friends/page").with(as(owner)).param("cursor", field(first, "nextCursor")))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items.length()").value(20)).andReturn();
        var ids = new java.util.HashSet<String>();
        for (var result : List.of(first, second))
            json.readTree(result.getResponse().getContentAsString()).get("items").forEach(row -> ids.add(row.get("id").asString()));
        assertThat(ids).hasSize(40);
        var match = http.perform(get("/v1/friends/page").with(as(owner)).param("q", "FIXTURE10000"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items.length()").value(1)).andReturn();
        var member = UUID.fromString(json.readTree(match.getResponse().getContentAsString()).at("/items/0/id").asString());
        jdbc.sql("update accounts set display_name='Zulu group member' where id=:id").param("id", member).update();
        http.perform(get("/v1/friends/page").with(as(other)).param("q", "fixture10000"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items").isEmpty());
        http.perform(get("/v1/friends/page").with(as(owner)).param("cursor", "bad"))
                .andExpect(status().isBadRequest());
        http.perform(get("/v1/friends/page").with(as(owner)).param("cursor", "AA." + owner))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("INVALID_CURSOR"));
        UUID group = jdbc.sql("insert into friend_groups(owner_id,name) values (:owner,'Work') returning id")
                .param("owner", owner).query(UUID.class).single();
        http.perform(get("/v1/friends/page").with(as(owner)).param("groupId", group.toString()).param("membersOnly", "true"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.group.name").value("Work"))
                .andExpect(jsonPath("$.group.memberCount").value(0)).andExpect(jsonPath("$.items").isEmpty());
        jdbc.sql("insert into friend_group_members(group_id,user_id) values(:group,:member)")
                .param("group", group).param("member", member).update();
        UUID addition = friends.stream().filter(id -> !id.equals(member)).findFirst().orElseThrow();
        performJson(patch("/v2/groups/{id}", group).with(as(owner)), Map.of("delta", Map.of("name", "Work", "add", List.of(addition), "remove", List.of())))
                .andExpect(status().isNoContent());
        http.perform(get("/v1/groups/page").with(as(owner)).param("q", "wor"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items[0].memberCount").value(2));
        http.perform(get("/v1/friends/page").with(as(owner)).param("groupId", group.toString()).param("q", "fixture10000"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items[0].groupMember").value(true));
        var roster = get("/v1/friends/page").param("groupId", group.toString()).param("membersOnly", "true");
        http.perform(roster.with(as(owner))).andExpect(status().isOk())
                .andExpect(jsonPath("$.group.id").value(group.toString()))
                .andExpect(jsonPath("$.group.memberCount").value(2))
                .andExpect(jsonPath("$.items.length()").value(2))
                .andExpect(jsonPath("$.items[1].id").value(member.toString())).andExpect(jsonPath("$.nextCursor").doesNotExist());
        jdbc.sql("insert into friendships(user_id,friend_id) values (:owner,:member)")
                .param("owner", other).param("member", member).update();
        http.perform(get("/v1/friends/page").with(as(other)).param("groupId", group.toString()).param("membersOnly", "true"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items").isEmpty())
                .andExpect(jsonPath("$.group").doesNotExist());
        var moreMembers = friends.stream().filter(id -> !id.equals(member) && !id.equals(addition)).limit(20).toList();
        performJson(patch("/v2/groups/{id}", group).with(as(owner)), Map.of("delta", Map.of("name", "Work", "add", moreMembers, "remove", List.of())))
                .andExpect(status().isNoContent());
        var firstMembers = http.perform(get("/v1/friends/page").with(as(owner)).param("groupId", group.toString())
                .param("membersOnly", "true")).andExpect(status().isOk()).andExpect(jsonPath("$.items.length()").value(20)).andReturn();
        http.perform(get("/v1/friends/page").with(as(owner)).param("groupId", group.toString())
                .param("membersOnly", "true").param("cursor", field(firstMembers, "nextCursor")))
                .andExpect(jsonPath("$.group").doesNotExist()).andExpect(status().isOk()).andExpect(jsonPath("$.items.length()").value(2))
                .andExpect(jsonPath("$.items[1].id").value(member.toString())).andExpect(jsonPath("$.nextCursor").doesNotExist());
        for (String path : List.of("/v1/blocks/page", "/v1/friend-requests/page"))
            http.perform(get(path).with(as(owner))).andExpect(status().isOk()).andExpect(jsonPath("$.items").isEmpty());

        jdbc.sql("""
                insert into templates(owner_id,name,prompts) values(:owner,'Fixture',array['Favourite instrument?'])
                """).param("owner", owner).update();
        http.perform(get("/v1/templates/page").with(as(owner)).param("q", "INSTRUMENT"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items[0].name").value("Fixture"));
        http.perform(get("/v1/templates/page").with(as(other)).param("q", "instrument"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items").isEmpty());
        seedHostedRounds(owner, 101);
        http.perform(get("/v1/me/rounds").with(as(owner)).param("q", "Fixture 101"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items.length()").value(1));
        jdbc.sql("""
                insert into round_recipients(round_id, user_id)
                select id, :viewer from rounds where owner_id = :owner
                """).param("viewer", other).param("owner", owner).update();
        jdbc.sql("""
                insert into activity_items(user_id, kind, entity_id, created_at)
                select :viewer, 'ROUND_INVITE', id, created_at from rounds where owner_id = :owner
                """).param("viewer", other).param("owner", owner).update();
        var page = http.perform(get("/v1/activity/feed").with(as(other))
                .param("view", "NOTIFICATIONS").param("q", "round invite"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items.length()").value(50)).andReturn();
        http.perform(get("/v1/activity/feed").with(as(other)).param("view", "NOTIFICATIONS")
                        .param("q", "ROUND INVITE").param("cursor", field(page, "nextCursor")))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items[0].label").value("Fixture 51"));
        for (String view : List.of("NOTIFICATIONS", "ACTIVE_VOTING")) {
            http.perform(get("/v1/activity/feed").with(as(other)).param("view", view).param("q", "fixture 101"))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.items[0].label").value("Fixture 101"));
        }
        http.perform(get("/v1/activity/feed").with(as(other)).param("view", "SUBMITTED_VOTES").param("q", "Fixture 101"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items").isEmpty());
        http.perform(get("/v1/activity/feed").with(as(owner)).param("view", "NOTIFICATIONS").param("q", "Fixture 101"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items").isEmpty());
    }

    @Test
    void requestsAndBlocksPageThroughTiedTimesAndSearchOnlyVisiblePeople() throws Exception {
        UUID viewer = profile("requestpager");
        UUID other = profile("blockpager");
        var peers = seedFriends(other, 21);
        jdbc.sql("""
                insert into friend_requests(sender_id,recipient_id,created_at)
                select case when n % 2 = 0 then :viewer else id end, case when n % 2 = 0 then id else :viewer end, now()
                from (select id, row_number() over(order by id) n from accounts where id in (:ids)) peers
                """).param("viewer", viewer).param("ids", peers).update();
        jdbc.sql("insert into blocks(blocker_id,blocked_id) select :other,id from accounts where id in (:ids)")
                .param("other", other).param("ids", peers).update();
        for (var directory : Map.of("/v1/friend-requests/page", viewer, "/v1/blocks/page", other).entrySet()) {
            String path = directory.getKey();
            UUID owner = directory.getValue();
            var first = http.perform(get(path).with(as(owner)).param("q", "SAME NAME"))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.items.length()").value(20)).andReturn();
            var last = http.perform(get(path).with(as(owner)).param("q", "same name").param("cursor", field(first, "nextCursor")))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.items.length()").value(1))
                    .andExpect(jsonPath("$.nextCursor").doesNotExist()).andReturn();
            var lastId = json.readTree(last.getResponse().getContentAsString()).at("/items/0/id").asString();
            json.readTree(first.getResponse().getContentAsString()).get("items")
                    .forEach(row -> assertThat(row.get("id").asString()).isNotEqualTo(lastId));
            http.perform(get(path).with(as(owner)).param("q", "fixture21"))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.items.length()").value(1));
            http.perform(get(path).with(as(owner.equals(viewer) ? other : viewer)).param("q", "fixture21"))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.items").isEmpty());
            if (owner.equals(viewer)) {
                http.perform(get(path).with(as(viewer)).param("requestId", lastId))
                        .andExpect(status().isOk()).andExpect(jsonPath("$.items.length()").value(1))
                        .andExpect(jsonPath("$.items[0].id").value(lastId));
                http.perform(get(path).with(as(other)).param("requestId", lastId))
                        .andExpect(status().isOk()).andExpect(jsonPath("$.items").isEmpty());
                var row = json.readTree(last.getResponse().getContentAsString()).at("/items/0");
                String decision = row.at("/recipient/id").asString().equals(viewer.toString()) ? "DECLINE" : "CANCEL";
                performJson(post("/v1/friend-requests/{id}/decision", lastId).with(as(viewer)), Map.of("decision", decision))
                        .andExpect(status().isOk());
                http.perform(get(path).with(as(viewer)).param("requestId", lastId))
                        .andExpect(status().isOk()).andExpect(jsonPath("$.items").isEmpty());
            }
        }
        http.perform(get("/v1/friends/page").with(as(other)).param("q", "fixture21"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items").isEmpty());
    }

    @Test
    void groupsPreserveMemberOrderAndFilterIneligibleMembers() throws Exception {
        UUID owner = profile("groupowner");
        UUID first = profile("groupfirst");
        UUID second = profile("groupsecond");
        UUID outsider = profile("groupoutsider");
        jdbc.sql("""
                insert into friendships(user_id, friend_id)
                values (:owner, :first), (:first, :owner), (:owner, :second), (:second, :owner)
                """).param("owner", owner).param("first", first).param("second", second).update();

        performJson(post("/v1/groups").with(as(owner)), """
                        {"name":"Friends","memberIds":[null]}
                        """)
                .andExpect(status().isBadRequest());

        var created = performJson(post("/v1/groups").with(as(owner)), Map.of("name", "Friends",
                        "memberIds", List.of(second, outsider, first, second)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.memberIds", contains(second.toString(), first.toString()))).andReturn();
        String group = field(created, "id");
        http.perform(get("/v1/groups/{id}", group).with(as(owner))).andExpect(status().isOk())
                .andExpect(jsonPath("$.memberIds", contains(second.toString(), first.toString())));
        http.perform(get("/v1/groups/{id}", group).with(as(outsider))).andExpect(status().isForbidden());

        performJson(patch("/v2/groups/{id}", group).with(as(owner)), Map.of("replacement", Map.of("name", "Friends", "memberIds", List.of(first, second))))
                .andExpect(status().isNoContent());
        http.perform(get("/v1/groups/{id}", group).with(as(owner))).andExpect(jsonPath("$.memberIds", contains(first.toString(), second.toString())));
        performJson(patch("/v2/groups/{id}", group).with(as(owner)), """
                        {"replacement":{"name":"Friends","memberIds":[]}}
                        """)
                .andExpect(status().isNoContent());
        http.perform(get("/v1/groups/{id}", group).with(as(owner))).andExpect(status().isOk())
                .andExpect(jsonPath("$.memberIds").isEmpty());
    }

    @Test
    void friendLinkIsSingleUseAndUnavailableAfterBlock() throws Exception {
        UUID host = profile("linkcreator");
        UUID friend = profile("linkfriend");
        UUID other = profile("linkother");
        var created = http.perform(post("/v1/friend-links").with(as(host)))
                .andExpect(status().isOk()).andReturn();
        String token = field(created, "url").split("/f/")[1];

        http.perform(get("/f/{token}", token)).andExpect(status().isOk())
                .andExpect(header().string("Referrer-Policy", "no-referrer"))
                .andExpect(content().string(containsString("Install the app")))
                .andExpect(content().string(not(containsString("linkcreator"))));
        http.perform(get("/v1/friend-links/{token}", token).with(as(friend)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.id").value(host.toString()))
                .andExpect(jsonPath("$.username").value("linkcreator"))
                .andExpect(jsonPath("$.displayName").isString())
                .andExpect(jsonPath("$.accepted").value(false));
        for (int retry = 0; retry < 2; retry++) {
            http.perform(post("/v1/friend-links/{token}/accept", token).with(as(friend)))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.username").value("linkcreator"));
        }
        http.perform(get("/v1/friend-links/{token}", token).with(as(friend)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.accepted").value(true));
        assertThat(jdbc.sql("select collection_enabled from friend_links where accepted_by=:friend")
                .param("friend", friend).query(Boolean.class).single()).isFalse();
        http.perform(get("/v1/friend-links/{token}", token).with(as(other)))
                .andExpect(status().isNotFound()).andExpect(jsonPath("$.instance").value("/v1/friend-links"));
        http.perform(put("/v1/blocks/{id}", friend).with(as(host))).andExpect(status().isNoContent());
        http.perform(get("/v1/friend-links/{token}", token).with(as(friend)))
                .andExpect(status().isNotFound());
        http.perform(post("/v1/friend-links/{token}/accept", token).with(as(friend)))
                .andExpect(status().isNotFound());
    }

    @Test
    void acceptedFriendLinkIsUnavailableAfterEitherFriendRemovesTheFriendship() throws Exception {
        UUID host = profile("formerlinkhost");
        UUID friend = profile("formerlinkfriend");
        for (UUID remover : List.of(host, friend)) {
            var created = http.perform(post("/v1/friend-links").with(as(host)))
                    .andExpect(status().isOk()).andReturn();
            String token = field(created, "url").split("/f/")[1];
            http.perform(post("/v1/friend-links/{token}/accept", token).with(as(friend)))
                    .andExpect(status().isOk());
            UUID removed = remover.equals(host) ? friend : host;
            http.perform(delete("/v1/friends/{id}", removed).with(as(remover))).andExpect(status().isNoContent());
            http.perform(get("/v1/friend-links/{token}", token).with(as(friend))).andExpect(status().isNotFound());
            http.perform(post("/v1/friend-links/{token}/accept", token).with(as(friend))).andExpect(status().isNotFound());
            http.perform(get("/v1/friends/page").with(as(friend))).andExpect(jsonPath("$.items").isEmpty());
        }
    }

    @Test
    void friendRequestsSupportCancelDeclineBlockRemoveReportAndUnblock() throws Exception {
        UUID sender = profile("friendactionsender");
        UUID recipient = profile("friendactionrecipient");
        UUID cancelRecipient = profile("friendactioncancel");
        UUID reportTarget = profile("friendactionreport");

        String declined = field(performJson(post("/v1/friend-requests").with(as(sender)), Map.of("recipientId", recipient))
                .andExpect(status().isOk()).andReturn(), "id");
        performJson(post("/v1/friend-requests/{id}/decision", declined).with(as(recipient))
                , "{\"decision\":\"DECLINE\"}")
                .andExpect(status().isOk()).andExpect(jsonPath("$.state").value("DECLINED"));
        http.perform(get("/v1/friends/page").with(as(sender))).andExpect(status().isOk())
                .andExpect(jsonPath("$.items").isEmpty());

        String blocked = field(performJson(post("/v1/friend-requests").with(as(sender)), Map.of("recipientId", recipient))
                .andExpect(status().isOk()).andReturn(), "id");
        performJson(post("/v1/friend-requests/{id}/decision", blocked).with(as(recipient))
                , "{\"decision\":\"DECLINE_AND_BLOCK\"}")
                .andExpect(status().isOk()).andExpect(jsonPath("$.state").value("DECLINED"));
        assertThat(jdbc.sql("select entity_id from activity_items where kind='FRIEND_REQUEST' and user_id=?")
                .param(recipient).query(UUID.class).list()).containsExactly(UUID.fromString(blocked));
        http.perform(get("/v1/blocks/page").with(as(recipient))).andExpect(status().isOk())
                .andExpect(jsonPath("$.items[0].id").value(sender.toString()));
        http.perform(get("/v1/people/lookup").param("username", "friendactionsender").with(as(recipient)))
                .andExpect(status().isNotFound());
        performJson(post("/v1/friend-requests").with(as(sender)), Map.of("recipientId", recipient))
                .andExpect(status().isNotFound());
        http.perform(delete("/v1/blocks/{id}", sender).with(as(recipient))).andExpect(status().isNoContent());

        String cancelled = field(performJson(post("/v1/friend-requests").with(as(sender)), Map.of("recipientId", cancelRecipient))
                .andExpect(status().isOk()).andReturn(), "id");
        performJson(post("/v1/friend-requests/{id}/decision", cancelled).with(as(sender))
                , "{\"decision\":\"CANCEL\"}")
                .andExpect(status().isOk()).andExpect(jsonPath("$.state").value("CANCELLED"));
        http.perform(get("/v1/friend-requests/page").with(as(cancelRecipient))).andExpect(status().isOk())
                .andExpect(jsonPath("$.items").isEmpty());

        http.perform(get("/v1/people/lookup").param("username", "friendactionreport").with(as(sender)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.relationship").value("NONE"))
                .andExpect(jsonPath("$.pendingRequestId").doesNotExist());
        String accepted = field(performJson(post("/v1/friend-requests").with(as(sender)), Map.of("recipientId", reportTarget))
                .andExpect(status().isOk()).andReturn(), "id");
        http.perform(get("/v1/people/lookup").param("username", "friendactionreport").with(as(sender)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.relationship").value("OUTGOING"))
                .andExpect(jsonPath("$.pendingRequestId").value(accepted));
        http.perform(get("/v1/people/lookup").param("username", "friendactionsender").with(as(reportTarget)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.relationship").value("INCOMING"))
                .andExpect(jsonPath("$.pendingRequestId").value(accepted));
        performJson(post("/v1/friend-requests/{id}/decision", accepted).with(as(reportTarget))
                , "{\"decision\":\"ACCEPT\"}")
                .andExpect(status().isOk());
        http.perform(get("/v1/people/lookup").param("username", "friendactionreport").with(as(sender)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.relationship").value("FRIENDS"))
                .andExpect(jsonPath("$.pendingRequestId").doesNotExist());
        http.perform(get("/v1/friends/page").with(as(sender))).andExpect(status().isOk())
                .andExpect(jsonPath("$.items[0].id").value(reportTarget.toString()));
        http.perform(delete("/v1/friends/{id}", reportTarget).with(as(sender)))
                .andExpect(status().isNoContent());
        http.perform(get("/v1/friends/page").with(as(sender))).andExpect(status().isOk())
                .andExpect(jsonPath("$.items").isEmpty());

        UUID reportKey = UUID.randomUUID();
        for (int attempt = 0; attempt < 2; attempt++) {
            performJson(post("/v1/reports").with(as(sender)).header("Idempotency-Key", reportKey), Map.of(
                            "targetType", "ACCOUNT", "targetId", reportTarget, "reason", "synthetic local report"))
                    .andExpect(status().isNoContent());
        }
        performJson(post("/v1/reports").with(as(sender)).header("Idempotency-Key", reportKey), Map.of(
                        "targetType", "ACCOUNT", "targetId", reportTarget, "reason", "a different report"))
                .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("IDEMPOTENCY_MISMATCH"));
        assertThat(jdbc.sql("select count(*) from reports where reporter_id = :reporter and target_id = :target")
                .param("reporter", sender).param("target", reportTarget).query(Long.class).single()).isEqualTo(1L);

        var activity = jdbc.sql("select kind from activity_items where entity_id=?").param(UUID.fromString(accepted));
        assertThat(activity.query(String.class).list()).containsExactlyInAnyOrder("FRIEND_REQUEST", "FRIEND_ACCEPTED");
        http.perform(put("/v1/blocks/{id}", reportTarget).with(as(sender))).andExpect(status().isNoContent());
        assertThat(activity.query(String.class).list()).isEmpty();
    }
}
