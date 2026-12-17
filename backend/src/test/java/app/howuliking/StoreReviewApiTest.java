package app.howuliking;

import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import org.junit.jupiter.api.Test;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.web.servlet.request.RequestPostProcessor;

import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@TestPropertySource(properties = "rating.store-review.enabled=true")
class StoreReviewApiTest extends ActivityApiFixture {
    private RequestPostProcessor reviewer(UUID account, String role, String group) {
        return jwt().jwt(token -> token.subject(account.toString()).claim("sid", account.toString())
                .claim("session_end", Instant.now().plusSeconds(3600).toString())
                .claim("store_review", role + "-" + group + "@review.howuliking.test")
                .claim("review_password_at", List.of(Instant.now().toString())));
    }

    @Test void restoredRelationshipsCannotBridgeGroups() throws Exception {
        UUID owner = profile(UUID.randomUUID(), "directory_owner");
        UUID peer = profile(UUID.randomUUID(), "directory_peer");
        var actor = as(owner);
        jdbc.sql("insert into friendships(user_id,friend_id) values (?,?)").params(owner, peer).update();
        UUID group = jdbc.sql("insert into friend_groups(owner_id,name) values (?, 'Team') returning id")
                .param(owner).query(UUID.class).single();
        jdbc.sql("insert into friend_group_members(group_id,user_id) values (?,?)").params(group, peer).update();
        http.perform(get("/v1/friends/page").with(actor)).andExpect(jsonPath("$.items.length()").value(1));
        http.perform(get("/v1/groups/{id}", group).with(actor)).andExpect(jsonPath("$.memberIds.length()").value(1));

        // Simulate restored rows from before group isolation. No normal API changes a group.
        jdbc.sql("update accounts set store_review_group='aaaaaaaaaaaa' where id=?").param(peer).update();
        jdbc.sql("insert into friend_requests(sender_id,recipient_id) values (?,?)").params(peer, owner).update();
        for (String path : List.of("/v1/friends/page", "/v1/friend-requests/page")) {
            http.perform(get(path).with(actor)).andExpect(status().isOk()).andExpect(jsonPath("$.items").isEmpty());
        }
        http.perform(get("/v1/groups/page").with(actor)).andExpect(jsonPath("$.items[0].memberCount").value(0));
        http.perform(get("/v1/groups/{id}", group).with(actor)).andExpect(jsonPath("$.memberIds").isEmpty());
        performJson(patch("/v2/groups/{id}", group).with(actor), Map.of("replacement", Map.of("name", "Team", "memberIds", List.of(peer))))
                .andExpect(status().isNoContent());
        http.perform(get("/v1/groups/{id}", group).with(actor)).andExpect(jsonPath("$.memberIds").isEmpty());
        org.assertj.core.api.Assertions.assertThat(jdbc.sql("select count(*) from friend_group_members where group_id=?")
                .param(group).query(Long.class).single()).isZero();
        jdbc.sql("insert into blocks(blocker_id,blocked_id) values (?,?)").params(owner, peer).update();
        http.perform(get("/v1/blocks/page").with(actor)).andExpect(status().isOk()).andExpect(jsonPath("$.items").isEmpty());
    }

    @Test void reviewAccessIsBoundToOneGroupAndRespectsRevocation() throws Exception {
        UUID host = UUID.randomUUID();
        UUID voter = UUID.randomUUID();
        UUID tester = profile(UUID.randomUUID(), "scope_tester");
        var actor = reviewer(host, "host", "123456abcdef");
        var peer = reviewer(voter, "voter", "123456abcdef");
        var ordinary = as(tester);
        http.perform(get("/v1/people/search").param("q","scope").with(actor)).andExpect(status().isForbidden());
        http.perform(get("/v1/me").with(actor)).andExpect(status().isNotFound());
        http.perform(get("/v1/me").with(peer)).andExpect(status().isNotFound());
        createProfile(host, "scope_host", actor);
        createProfile(voter, "scope_voter", peer);
        http.perform(get("/v1/me").with(as(host))).andExpect(status().isForbidden());
        http.perform(get("/v1/me").with(reviewer(tester, "host", "123456abcdef"))).andExpect(status().isForbidden());
        http.perform(get("/v1/me").with(reviewer(host, "host", "aaaaaaaaaaaa"))).andExpect(status().isForbidden());
        http.perform(get("/v1/people/search").param("q","scope").with(actor)).andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(1)).andExpect(jsonPath("$[0].id").value(voter.toString()));
        http.perform(get("/v1/people/search").param("q","scope").with(ordinary)).andExpect(jsonPath("$").isEmpty());
        performJson(post("/v1/friend-requests").with(actor), Map.of("recipientId", tester)).andExpect(status().isNotFound());
        performJson(post("/v1/friend-requests").with(ordinary), Map.of("recipientId", host)).andExpect(status().isNotFound());
        http.perform(put("/v1/blocks/{id}", host).with(ordinary)).andExpect(status().isNotFound());
        var link = http.perform(post("/v1/friend-links").with(actor)).andExpect(status().isOk()).andReturn();
        String token = json.readTree(link.getResponse().getContentAsString()).get("url").asString().split("/f/")[1];
        http.perform(get("/v1/friend-links/{token}", token).with(ordinary)).andExpect(status().isNotFound());
        http.perform(post("/v1/friend-links/{token}/accept", token).with(ordinary)).andExpect(status().isNotFound());
        http.perform(get("/v1/friend-links/{token}", token).with(peer)).andExpect(status().isOk());
        var template = performJson(post("/v1/templates").with(actor),
                Map.of("name", "Scope card", "description", "Choose a song", "questions", List.of("Song choice"), "visibility", "LINK"))
                .andExpect(status().isOk()).andReturn();
        String share = json.readTree(template.getResponse().getContentAsString()).get("shareId").asString();
        http.perform(get("/v1/public/templates/{id}", share).with(peer)).andExpect(status().isOk());
        http.perform(get("/v1/public/templates/{id}", share).with(ordinary)).andExpect(status().isNotFound());
        String edition = json.readTree(template.getResponse().getContentAsString()).get("id").asString();
        performJson(put("/v2/templates/{id}/visibility", edition).with(actor), Map.of("visibility", "LISTED",
                "expectedRevision", json.readTree(template.getResponse().getContentAsString()).get("editRevision").asLong()))
                .andExpect(status().isOk());
        http.perform(get("/v1/templates/{id}", edition).with(peer)).andExpect(status().isOk());
        http.perform(get("/v1/templates/{id}", edition).with(ordinary)).andExpect(status().isNotFound());
        performJson(patch("/v1/me").with(actor), Map.of("username", "scope_tester", "displayName", "scope_host"))
                .andExpect(status().isOk());
        performJson(patch("/v1/me").with(peer), Map.of("username", "scope_tester", "displayName", "scope_voter"))
                .andExpect(status().isConflict());
        UUID shared = round(host, voter);
        http.perform(get("/v1/rounds/{id}", shared).with(peer)).andExpect(status().isOk());
        // A stale invitation after restore must not bridge account groups, even in the feed.
        UUID stale = round(host, tester);
        jdbc.sql("insert into activity_items(user_id,kind,entity_id) values (:viewer,'ROUND_INVITE',:round)")
                .param("viewer", tester).param("round", stale).update();
        http.perform(get("/v1/rounds/{id}", stale).with(ordinary)).andExpect(status().isNotFound());
        http.perform(get("/v1/rounds/{id}/results", stale).with(ordinary)).andExpect(status().isNotFound());
        http.perform(get("/v1/activity/feed").param("view", "NOTIFICATIONS").with(ordinary))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items").isEmpty());
        jdbc.sql("update accounts set suspended_at=now() where id=:id").param("id",host).update();
        http.perform(get("/v1/me").with(actor)).andExpect(status().isForbidden());
    }
}
