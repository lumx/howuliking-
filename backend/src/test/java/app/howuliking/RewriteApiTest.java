package app.howuliking;

import java.util.List;
import java.util.Map;
import java.util.UUID;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import tools.jackson.databind.JsonNode;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

class RewriteApiTest extends ActivityApiFixture {
    @Test
    @ExtendWith(OutputCaptureExtension.class)
    void shareFailuresKeepCredentialsOutOfProblemsAndLogs(CapturedOutput output) throws Exception {
        var viewer = profile(UUID.randomUUID(), "private_reader");
        configureHttp(context.getBean(RequestDiagnostics.class));
        String share = UUID.randomUUID().toString();
        http.perform(get("/v1/public/templates/{shareId}",share).with(as(viewer)))
                .andExpect(status().isNotFound()).andExpect(jsonPath("$.instance").value("/v1/public/templates"));
        var response = performJson(patch("/v2/public/templates/{shareId}/interaction",share).with(as(viewer))
                .header("X-Request-ID","untrusted-fixture"), Map.of("stars",0))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.instance").value("/v2/public/templates"))
                .andReturn().getResponse();
        String id = response.getHeader("X-Request-ID");
        assertThat(id).isNotBlank().isNotEqualTo("untrusted-fixture");
        assertThat(json.readTree(response.getContentAsString()).get("requestId").asString()).isEqualTo(id);
        var logs = output.getAll().lines().filter(line -> line.contains("API request completed")).toList();
        assertThat(String.join("\n",logs)).contains("requestId="+id, "route=/v2/public/templates/{shareId}/interaction")
                .doesNotContain(share,viewer.toString(),"untrusted-fixture");
    }

    @Test
    void favouriteAloneDoesNotGrantRatingAndRemovalRevokesEveryAccessPath() throws Exception {
        var author = profile(UUID.randomUUID(), "case_author");
        var viewer = profile(UUID.randomUUID(), "case_viewer");
        profile(MODERATOR, "case_moderator");
        var item = template(author, "LISTED");
        var token = item.get("shareId").asString();
        var action = "/v2/public/templates/" + token + "/interaction";
        var detail = "/v1/public/templates/" + token;
        var list = "/v1/template-directory?favourites=true";
        performJson(patch(action).with(as(viewer)),Map.of("favourite",true)).andExpect(status().isNoContent());
        http.perform(get(list).with(as(viewer))).andExpect(status().isOk())
                .andExpect(jsonPath("$.items.length()").value(1)).andExpect(jsonPath("$.items[0].saved").value(false));
        performJson(patch(action).with(as(viewer)),Map.of("stars",4)).andExpect(status().isForbidden());
        performJson(patch(action).with(as(viewer)),Map.of("saved",true,"stars",4)).andExpect(status().isNoContent());
        http.perform(get(list).with(as(viewer))).andExpect(jsonPath("$.items.length()").value(1))
                .andExpect(jsonPath("$.items[0].myRating").value(4));
        reportAndRemove(viewer,"TEMPLATE",token);
        http.perform(get(list).with(as(viewer))).andExpect(jsonPath("$.items").isEmpty());
        http.perform(get(detail).with(as(viewer))).andExpect(status().isNotFound());
        http.perform(post(detail+"/copy").with(as(viewer))).andExpect(status().isNotFound());
        performJson(patch(action).with(as(viewer)),Map.of("stars",5)).andExpect(status().isNotFound());
    }

    private JsonNode template(UUID owner, String visibility) throws Exception {
        var result = performJson(post("/v1/templates").with(as(owner)), Map.of(
                "name", "Concert", "description", "A live performance", "questions", List.of("Music"),
                "visibility", visibility)).andExpect(status().isOk()).andReturn();
        return json.readTree(result.getResponse().getContentAsString());
    }

    @Test
    void visibilityChecksOwnerAndRevisionAndPermitsWithdrawalAfterTermsChange() throws Exception {
        var owner = profile(UUID.randomUUID(), "sharing_owner");
        var viewer = profile(UUID.randomUUID(), "sharing_viewer");
        var original = template(owner, "PRIVATE");
        String path = "/v2/templates/" + original.get("id").asString() + "/visibility";
        long revision = original.get("editRevision").asLong();
        var publish = Map.of("visibility", "LINK", "expectedRevision", revision);
        performJson(put(path), publish).andExpect(status().isUnauthorized());
        performJson(put(path).with(as(viewer)), publish).andExpect(status().isForbidden());
        performJson(put(path).with(as(owner)), Map.of("visibility", "LINK")).andExpect(status().isBadRequest());
        var shared = performJson(put(path).with(as(owner)), publish).andExpect(status().isOk()).andReturn();
        var link = json.readTree(shared.getResponse().getContentAsString());
        String token = link.get("shareId").asString();
        long next = link.get("editRevision").asLong();
        performJson(put(path).with(as(owner)), publish).andExpect(status().isOk())
                .andExpect(jsonPath("$.shareId").value(token)).andExpect(jsonPath("$.editRevision").value((int) next));
        performJson(put(path).with(as(owner)), Map.of("visibility", "PRIVATE", "expectedRevision", revision))
                .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("TEMPLATE_CHANGED"));
        jdbc.sql("update accounts set accepted_terms_version=1 where id=?").param(owner).update();
        performJson(put(path).with(as(owner)), Map.of("visibility", "LISTED", "expectedRevision", next))
                .andExpect(status().isForbidden()).andExpect(jsonPath("$.code").value("TERMS_REQUIRED"));
        performJson(put(path).with(as(owner)), Map.of("visibility", "PRIVATE", "expectedRevision", next))
                .andExpect(status().isOk()).andExpect(jsonPath("$.shareId").doesNotExist());
        http.perform(get("/v1/public/templates/" + token).with(as(viewer))).andExpect(status().isNotFound());
    }

    @Test
    void combinedInteractionIsAtomicAndDistinguishesOmittedFromNull() throws Exception {
        var owner = profile(UUID.randomUUID(), "rating_owner");
        var viewer = profile(UUID.randomUUID(), "rating_viewer");
        String token = template(owner, "LISTED").get("shareId").asString();
        String path = "/v2/public/templates/" + token + "/interaction";
        String detail = "/v1/public/templates/" + token;
        var combined = Map.of("saved", true, "favourite", true, "stars", 4);
        performJson(patch(path), combined).andExpect(status().isUnauthorized());
        performJson(patch(path).with(as(owner)), combined).andExpect(status().isForbidden());
        performJson(patch(path).with(as(viewer)), Map.of("favourite", true, "stars", 4))
                .andExpect(status().isForbidden());
        http.perform(get(detail).with(as(viewer))).andExpect(jsonPath("$.listing.favourited").value(false));
        for (String invalid : List.of("{}", "{\"saved\":false}", "{\"stars\":0}", "{\"stars\":6}",
                "{\"stars\":2.5}", "{\"favourite\":null}", "{\"unknown\":true}")) {
            performJson(patch(path).with(as(viewer)), invalid).andExpect(status().isBadRequest());
        }
        for (int i = 0; i < 2; i++)
            performJson(patch(path).with(as(viewer)), combined).andExpect(status().isNoContent());
        performJson(patch(path).with(as(viewer)), Map.of("favourite", false)).andExpect(status().isNoContent());
        http.perform(get(detail).with(as(viewer))).andExpect(jsonPath("$.listing.myRating").value(4))
                .andExpect(jsonPath("$.listing.saved").value(true)).andExpect(jsonPath("$.listing.favourited").value(false));
        performJson(patch(path).with(as(viewer)), "{\"stars\":null}").andExpect(status().isNoContent());
        http.perform(get(detail).with(as(viewer))).andExpect(jsonPath("$.listing.myRating").doesNotExist())
                .andExpect(jsonPath("$.listing.saved").value(true));
        http.perform(put("/v1/blocks/{id}", owner).with(as(viewer))).andExpect(status().isNoContent());
        performJson(patch(path).with(as(viewer)), combined).andExpect(status().isNotFound());
    }

    @Test
    void groupEditsSelectOneModeAndEnforceOwnership() throws Exception {
        var owner = profile(UUID.randomUUID(), "group_editor");
        var friend = profile(UUID.randomUUID(), "group_friend");
        jdbc.sql("insert into friendships(user_id,friend_id) values (?,?),(?,?)")
                .params(owner, friend, friend, owner).update();
        var created = performJson(post("/v1/groups").with(as(owner)),
                Map.of("name", "Group", "memberIds", List.of())).andExpect(status().isOk()).andReturn();
        String id = json.readTree(created.getResponse().getContentAsString()).get("id").asString();
        String path = "/v2/groups/" + id;
        var delta = Map.of("name", "Delta", "add", List.of(friend), "remove", List.of());
        var replacement = Map.of("name", "Replacement", "memberIds", List.of());
        performJson(patch(path).with(as(owner)), "{}").andExpect(status().isBadRequest());
        performJson(patch(path).with(as(owner)), Map.of("delta", delta, "replacement", replacement))
                .andExpect(status().isBadRequest());
        performJson(patch(path).with(as(friend)), Map.of("replacement", replacement)).andExpect(status().isForbidden());
        performJson(patch(path).with(as(owner)), Map.of("delta", delta)).andExpect(status().isNoContent());
        http.perform(get("/v1/groups/" + id).with(as(owner))).andExpect(jsonPath("$.memberIds[0]").value(friend.toString()));
        performJson(patch(path).with(as(owner)), Map.of("replacement", Map.of("name", "Incomplete")))
                .andExpect(status().isBadRequest());
        http.perform(get("/v1/groups/" + id).with(as(owner))).andExpect(jsonPath("$.memberIds[0]").value(friend.toString()));
        performJson(patch(path).with(as(owner)), Map.of("replacement", replacement)).andExpect(status().isNoContent());
        http.perform(get("/v1/groups/" + id).with(as(owner))).andExpect(jsonPath("$.memberIds").isEmpty());
    }
}
