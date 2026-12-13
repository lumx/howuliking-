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
                Map.of("name", "Scope card", "questions", List.of("Song choice"), "visibility", "LINK"))
                .andExpect(status().isOk()).andReturn();
        String share = json.readTree(template.getResponse().getContentAsString()).get("shareId").asString();
        http.perform(get("/v1/public/templates/{id}", share).with(peer)).andExpect(status().isOk());
        http.perform(get("/v1/public/templates/{id}", share).with(ordinary)).andExpect(status().isNotFound());
        performJson(patch("/v1/me").with(actor), Map.of("username", "scope_tester", "displayName", "scope_host"))
                .andExpect(status().isOk());
        performJson(patch("/v1/me").with(peer), Map.of("username", "scope_tester", "displayName", "scope_voter"))
                .andExpect(status().isConflict());
        jdbc.sql("update accounts set suspended_at=now() where id=:id").param("id",host).update();
        http.perform(get("/v1/me").with(actor)).andExpect(status().isForbidden());
    }
}
