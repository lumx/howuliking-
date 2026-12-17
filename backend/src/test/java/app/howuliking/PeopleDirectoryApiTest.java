package app.howuliking;

import java.util.UUID;

import org.junit.jupiter.api.Test;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

class PeopleDirectoryApiTest extends ActivityApiFixture {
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
    void searchAndLookupKeepGroupBoundariesBeyondTheRankedSample() throws Exception {
        UUID viewer = profile(UUID.randomUUID(), "ordinary_viewer");
        UUID peer = profile(UUID.randomUUID(), "scope_zzz");
        jdbc.sql("""
                insert into accounts(id, auth_subject, username, display_name, store_review_group)
                select gen_random_uuid(), 'scope-fixture-' || n,
                    case when n=65 then 'scope_zzz' else 'scope_' || n end, 'A' || n, 'aaaaaaaaaaaa'
                from generate_series(1,65) n
                """).update();
        http.perform(get("/v1/people/search").param("q", "scope").with(as(viewer)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.length()").value(1))
                .andExpect(jsonPath("$[0].id").value(peer.toString()));
        http.perform(get("/v1/people/lookup").param("username", "scope_zzz").with(as(viewer)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.id").value(peer.toString()));

        jdbc.sql("update accounts set suspended_at=now() where id=?").param(peer).update();
        http.perform(get("/v1/people/lookup").param("username", "scope_zzz").with(as(viewer)))
                .andExpect(status().isNotFound());
        http.perform(get("/v1/people/search").param("q", "scope").with(as(viewer)))
                .andExpect(status().isOk()).andExpect(jsonPath("$").isEmpty());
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
}
