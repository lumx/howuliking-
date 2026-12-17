package app.howuliking;

import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.contains;
import static org.hamcrest.Matchers.containsString;
import static org.hamcrest.Matchers.not;
import static org.mockito.ArgumentMatchers.any;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

class TemplateEditionApiTest extends AppFlowFixture {
    @Test
    void personalLibraryExcludesStarterAndOtherAccountsTemplates() throws Exception {
        UUID owner = profile("libraryowner");
        UUID viewer = profile("libraryviewer");
        String id = field(performJson(post("/v1/templates").with(as(owner)),
                Map.of("name", "My template", "questions", List.of("First question")))
                .andExpect(status().isOk()).andReturn(), "id");
        http.perform(get("/v1/templates/page").with(as(owner))).andExpect(status().isOk())
                .andExpect(jsonPath("$.items.length()").value(1))
                .andExpect(jsonPath("$.items[0].id").value(id));
        http.perform(get("/v1/templates/page").with(as(viewer))).andExpect(status().isOk())
                .andExpect(jsonPath("$.items.length()").value(0));
    }

    @Test
    void templateCreationAndEditingRejectVisuallyBlankText() throws Exception {
        UUID owner = profile("templateblank");
        var valid = Map.of("name", "My template", "questions", List.of("First question"));
        String id = field(performJson(post("/v1/templates").with(as(owner)), valid).andExpect(status().isOk()).andReturn(), "id");

        String blank = "\u00A0\uFEFF";
        performJson(post("/v1/templates").with(as(owner)), Map.of("name", blank, "questions", List.of("First question")))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("TEMPLATE_NAME_REQUIRED"));
        performJson(put("/v1/templates/{id}", id).with(as(owner)), Map.of("name", "My template", "questions", List.of(blank)))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("INVALID_TEMPLATE_QUESTION"));
        http.perform(get("/v1/templates/{id}", id).with(as(owner))).andExpect(status().isOk())
                .andExpect(jsonPath("$.questions").value(contains("First question")));
    }

    @Test
    void templateCreationReplaysTheSameOwnerAndKey() throws Exception {
        UUID owner = UUID.randomUUID();
        acceptTerms(owner);
        String input = "{\"name\":\"My template\",\"questions\":[\"First?\",\"Second?\"]}";
        String key = UUID.randomUUID().toString();
        var create = post("/v1/templates").with(as(owner)).header("Idempotency-Key", key)
                .contentType(MediaType.APPLICATION_JSON).content(input);
        String id = field(http.perform(create).andExpect(status().isOk()).andReturn(), "id");
        http.perform(create).andExpect(status().isOk()).andExpect(jsonPath("$.id").value(id));
        http.perform(post("/v1/templates").with(as(owner)).header("Idempotency-Key", key)
                .contentType(MediaType.APPLICATION_JSON).content(input.replace("First?", "Changed?")))
                .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("IDEMPOTENCY_MISMATCH"));
    }

    @Test
    void publicTemplateKeepsOrderedCopiesAfterUnpublishing() throws Exception {
        UUID author = profile("templateauthor");
        UUID friend = profile("templatecopy");
        jdbc.sql("insert into template_tags(id,label,group_name) values('legacy-song','Song','Activity')").update();
        String template = field(performJson(post("/v1/templates").with(as(author))
                , """
                        {"name":"Karaoke & friends","tagIds":["legacy-song"],"questions":["Second song","First song"]}
                        """).andExpect(status().isOk()).andReturn(), "id");
        var published = performJson(put("/v2/templates/{id}/visibility", template).with(as(author)),
                Map.of("visibility", "LINK", "expectedRevision", 1))
                .andExpect(status().isOk()).andReturn();
        String share = field(published, "shareId");
        http.perform(get("/t/{shareId}", share)).andExpect(status().isOk())
                .andExpect(content().string(org.hamcrest.Matchers.not(containsString("Karaoke &amp; friends"))))
                .andExpect(content().string(containsString("howuliking-local:///t/" + share)));
        http.perform(get("/v1/public/templates/{shareId}", share)).andExpect(status().isUnauthorized());
        http.perform(get("/v1/public/templates/{shareId}", share).with(as(friend))).andExpect(status().isOk())
                .andExpect(jsonPath("$.questions").value(contains("Second song", "First song")));
        var report = json.writeValueAsString(Map.of("targetType", "TEMPLATE", "targetId", share, "reason", "Report test"));
        http.perform(post("/v1/reports").with(as(friend)).contentType(MediaType.APPLICATION_JSON).content(report))
                .andExpect(status().isNoContent());
        assertThat(jdbc.sql("select target_id from reports where reporter_id = :reporter")
                .param("reporter", friend).query(UUID.class).single()).isEqualTo(UUID.fromString(template));
        jdbc.sql("update template_tags set active=false where id='legacy-song'").update();
        String copy = field(http.perform(post("/v1/public/templates/{shareId}/copy", share).with(as(friend))
                .header("Idempotency-Key", "copy-link"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.tagIds").value(contains("legacy-song"))).andReturn(), "id");
        var secondPhone = post("/v1/public/templates/{shareId}/copy", share).with(as(friend))
                .header("Idempotency-Key", "second-phone");
        http.perform(secondPhone).andExpect(status().isOk()).andExpect(jsonPath("$.id").value(copy));
        performJson(post("/v1/templates").with(as(friend)).header("Idempotency-Key", "second-phone")
                , """
                        {"name":"Different write","questions":["Sound"]}
                        """).andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("IDEMPOTENCY_MISMATCH"));
        var updated = performJson(put("/v1/templates/{id}", template).with(as(author)).param("expectedRevision", field(published, "editRevision"))
                , """
                        {"name":"Updated","questions":["New question"]}
                        """).andExpect(status().isOk()).andReturn();
        http.perform(post("/v1/public/templates/{shareId}/copy", share).with(as(friend))
                .header("Idempotency-Key", "copy-link")).andExpect(status().isOk())
                .andExpect(jsonPath("$.id").value(copy))
                .andExpect(jsonPath("$.questions").value(contains("Second song", "First song")));
        performJson(put("/v2/templates/{id}/visibility", template).with(as(author)),
                Map.of("visibility", "PRIVATE", "expectedRevision", Long.parseLong(field(updated, "editRevision")))).andExpect(status().isOk());
        http.perform(secondPhone).andExpect(status().isOk()).andExpect(jsonPath("$.id").value(copy));
        http.perform(get("/v1/public/templates/{shareId}", share).with(as(friend))).andExpect(status().isNotFound());
        http.perform(post("/v1/public/templates/{shareId}/copy", share).with(as(friend))
                .header("Idempotency-Key", "copy-link")).andExpect(status().isOk())
                .andExpect(jsonPath("$.id").value(copy))
                .andExpect(jsonPath("$.questions").value(contains("Second song", "First song")));
        http.perform(post("/v1/public/templates/{shareId}/copy", share).with(as(friend))
                .header("Idempotency-Key", "fresh-copy")).andExpect(status().isNotFound());
        http.perform(post("/v1/reports").with(as(friend)).contentType(MediaType.APPLICATION_JSON).content(report))
                .andExpect(status().isNotFound());

        http.perform(get("/t/{shareId}", share)).andExpect(status().isOk());
        http.perform(get("/v1/templates/{id}", copy).with(as(friend))).andExpect(status().isOk())
                .andExpect(jsonPath("$.questions").value(contains("Second song", "First song")));
    }

    @Test
    void anotherSaverCanCommitWhileTheEditionHasASharedLock() throws Exception {
        UUID author = profile("saveauthor");
        UUID reader = profile("savereader");
        var edition = performJson(post("/v1/templates").with(as(author)), """
                        {"name":"Shared","questions":["Sound"],"visibility":"LINK"}
                        """).andExpect(status().isOk()).andReturn();
        try (var executor = Executors.newVirtualThreadPerTaskExecutor();
                var holder = context.getBean(javax.sql.DataSource.class).getConnection()) {
            holder.setAutoCommit(false);
            try (var lock = holder.prepareStatement("select id from templates where id=? for share")) {
                lock.setObject(1, UUID.fromString(field(edition, "id")));
                lock.executeQuery().close();
                var save = executor.submit(() -> performJson(patch("/v2/public/templates/{id}/interaction", field(edition, "shareId")).with(as(reader)), Map.of("saved",true))
                        .andExpect(status().isNoContent()));
                save.get(5, TimeUnit.SECONDS);
            } finally {
                holder.rollback();
            }
        }
    }

    @Test
    void copyingDuringAnEditReadsOneCommittedEdition() throws Exception {
        UUID author = profile("templateeditor");
        UUID reader = profile("templatereader");
        String id = field(performJson(post("/v1/templates").with(as(author)), """
                        {"name":"Old title","questions":["Old question"],"visibility":"LINK"}
                        """).andExpect(status().isOk()).andReturn(), "id");
        String token = field(http.perform(get("/v1/templates/{id}", id).with(as(author)))
                .andExpect(status().isOk()).andReturn(), "shareId");
        try (var executor = Executors.newVirtualThreadPerTaskExecutor();
                var editor = context.getBean(javax.sql.DataSource.class).getConnection()) {
            editor.setAutoCommit(false);
            try (var edit = editor.prepareStatement("update templates set name='New title' where id=?");
                    var prompt = editor.prepareStatement("update templates set prompts=array['New question'] where id=?")) {
                edit.setObject(1, UUID.fromString(id));
                edit.executeUpdate();
                prompt.setObject(1, UUID.fromString(id));
                prompt.executeUpdate();
            }
            var copy = executor.submit(() -> http.perform(post("/v1/public/templates/{shareId}/copy", token).with(as(reader)))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.name").value("New title"))
                    .andExpect(jsonPath("$.questions").value(contains("New question"))));
            try {
                try (var waiting = editor.createStatement()) {
                    long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(5);
                    boolean blocked = false;
                    while (!blocked && System.nanoTime() < deadline) {
                        try (var rs = waiting.executeQuery("""
                                select exists(select from pg_stat_activity where pg_backend_pid()=any(pg_blocking_pids(pid)))
                                """)) {
                            rs.next();
                            blocked = rs.getBoolean(1);
                        }
                        if (!blocked) Thread.sleep(20);
                    }
                    assertThat(blocked).isTrue();
                }
            } finally {
                editor.commit();
            }
            copy.get(5, TimeUnit.SECONDS);
        }
    }
}
