package app.howuliking;

import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.transaction.annotation.Transactional;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.contains;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

class PublicTemplateDirectoryApiTest extends ActivityApiFixture {
    @Test
    void discoveryAppliesGroupAndModerationBeforeLimitingThePage() throws Exception {
        UUID viewer = profile(UUID.randomUUID(), "listing_viewer");
        UUID author = profile(UUID.randomUUID(), "listing_author");
        UUID outsider = profile(UUID.randomUUID(), "listing_outsider");
        jdbc.sql("update accounts set store_review_group='aaaaaaaaaaaa' where id=?").param(outsider).update();
        jdbc.sql("""
                insert into templates(prompts,owner_id,name,visibility,public_token,listed,first_listed_at)
                select array['Sound'],case when n<=30 then :outsider else :author end, 'Visible fixture '||n,
                    'PUBLIC', gen_random_uuid()::text, true, now()-n*interval '1 second'
                from generate_series(1,32) n
                """).param("author", author).param("outsider", outsider).update();
        jdbc.sql("""
                insert into moderation_reviews(owner_id,surface,target_id,revision,rule_revision,state)
                select owner_id,'TEMPLATE',id,edit_revision,1,'REMOVED' from templates
                where owner_id=? and name='Visible fixture 31'
                """).param(author).update();
        String path = "/v1/template-directory";
        http.perform(get(path).with(as(viewer)).param("sort", "newest")).andExpect(status().isOk())
                .andExpect(jsonPath("$.items[*].name").value(contains("Visible fixture 32")));
        http.perform(get(path).with(as(viewer)).param("q", "@listing_outsider")).andExpect(status().isOk())
                .andExpect(jsonPath("$.items").isEmpty()).andExpect(jsonPath("$.authorTemplateCount").value(0));
        jdbc.sql("update accounts set suspended_at=now() where id=?").param(author).update();
        http.perform(get(path).with(as(viewer))).andExpect(status().isOk()).andExpect(jsonPath("$.items").isEmpty());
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
        var link = performJson(put("/v2/templates/{id}/visibility", id).with(as(author)), Map.of("visibility", "LINK", "expectedRevision", 1)).andExpect(status().isOk()).andReturn();
        String share = json.readTree(link.getResponse().getContentAsString()).get("shareId").asString();
        String detail = "/v1/public/templates/" + share;
        String interaction = "/v2/public/templates/" + share + "/interaction";
        http.perform(get(directory).with(as(reader)).param("q","kara")).andExpect(jsonPath("$.items").isEmpty());
        performJson(patch(interaction).with(as(reader)), "{\"stars\":5}")
                .andExpect(status().isNotFound());
        performJson(put("/v2/templates/{id}/visibility", id).with(as(author)), Map.of("visibility", "LISTED", "expectedRevision", 2)).andExpect(status().isOk());
        http.perform(get(directory + "/tags").with(as(reader))).andExpect(status().isOk())
                .andExpect(jsonPath("$[?(@.id == 'night')].groupName").value(contains("Time of day")))
                .andExpect(jsonPath("$[?(@.id == 'music')].groupName").value(contains("Games & entertainment")));
        http.perform(get(directory).with(as(reader)).param("q","karaoke ni").param("tags","friends,music"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items[0].questionCount").value(2))
                .andExpect(jsonPath("$.items[0].questions").doesNotExist());
        http.perform(get(directory).with(as(reader)).param("q","karaoke ni").param("minRating","1"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items").isEmpty());
        http.perform(get(directory).with(as(reader)).param("q","Song choice")).andExpect(jsonPath("$.items").isEmpty());
        var rating = patch(interaction).with(as(reader)).contentType(MediaType.APPLICATION_JSON);
        http.perform(rating.content("{\"stars\":5}")).andExpect(status().isForbidden());
        performJson(patch(interaction).with(as(reader)), "{\"saved\":true}").andExpect(status().isNoContent());
        for (int stars : new int[]{5,5,4}) http.perform(rating.content("{\"stars\":" + stars + "}")).andExpect(status().isNoContent());
        for (int i=0; i<2; i++) performJson(patch(interaction).with(as(reader)), "{\"favourite\":true}").andExpect(status().isNoContent());
        http.perform(get(stats).with(as(reader))).andExpect(status().isOk())
                .andExpect(jsonPath("$.authorTemplateCount").value(1)).andExpect(jsonPath("$.authorRatingCount").value(1))
                .andExpect(jsonPath("$.authorStarSum").value(4));
        http.perform(get(directory).with(as(reader)).param("q","@edition_author").param("sort","rated")
                        .param("favourites","true").param("minRating","4"))
                .andExpect(jsonPath("$.authorRatingCount").value(1)).andExpect(jsonPath("$.authorStarSum").value(4))
                .andExpect(jsonPath("$.items[0].myRating").value(4)).andExpect(jsonPath("$.items[0].favouriteCount").value(1));
        http.perform(get(directory).with(as(reader)).param("q","@edition_author").param("favourites","true").param("minRating","4.5"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items").isEmpty())
                .andExpect(jsonPath("$.authorRatingCount").value(1)).andExpect(jsonPath("$.authorStarSum").value(4));
        http.perform(put("/v1/templates/{id}",id).with(as(author)).contentType(MediaType.APPLICATION_JSON)
                .content(body.replace("Sound","Timing"))).andExpect(status().isConflict());
        var copy = http.perform(post(detail + "/copy").with(as(reader))).andExpect(status().isOk())
                .andExpect(jsonPath("$.borrowed").value(true)).andReturn();
        String copyId=json.readTree(copy.getResponse().getContentAsString()).get("id").asString();
        http.perform(post(detail + "/copy").with(as(reader))).andExpect(jsonPath("$.id").value(copyId));
        String derived = body.replace("Sound","Timing").replace("{","{\"sourceId\":\"" + id + "\",");
        String fork=json.readTree(http.perform(post("/v1/templates").with(as(reader)).contentType(MediaType.APPLICATION_JSON)
                .content(derived)).andExpect(status().isOk()).andReturn().getResponse().getContentAsString()).get("id").asString();
        var forkLink=performJson(put("/v2/templates/{id}/visibility",fork).with(as(reader)), Map.of("visibility", "LISTED", "expectedRevision", 1)).andExpect(status().isOk()).andReturn();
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
        for (String invalid : List.of("0.5", "5.5", "NaN")) {
            http.perform(get(discovery).with(as(viewer)).param("minRating", invalid)).andExpect(status().isBadRequest());
        }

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
                insert into templates(prompts,owner_id,name,description,visibility,public_token,listed,first_listed_at)
                select array['Sound'],:owner,'Catalog edition ' || n,'Shared','PUBLIC',gen_random_uuid()::text,true,now()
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

        jdbc.sql("update templates set rating_count=11, star_sum=49 where owner_id=:owner").param("owner", owner).update();
        var ratedPage = http.perform(get(path).with(as(viewer)).param("q","catalog").param("tags","games,friends")
                        .param("minRating","4.5"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items.length()").value(20)).andReturn();
        String ratedCursor = json.readTree(ratedPage.getResponse().getContentAsString()).get("nextCursor").asString();
        http.perform(get(path).with(as(viewer)).param("q","catalog").param("tags","games,friends")
                        .param("minRating","4.50").param("cursor",ratedCursor))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items.length()").value(1));
        http.perform(get(path).with(as(viewer)).param("q","catalog").param("tags","games,friends")
                        .param("minRating","4").param("cursor",ratedCursor))
                .andExpect(status().isBadRequest());
        http.perform(get(path).with(as(viewer)).param("q","catalog").param("tags","games,friends")
                        .param("cursor",ratedCursor))
                .andExpect(status().isBadRequest());
        http.perform(get(path).with(as(viewer)).param("q","catalog").param("tags","games,friends").param("minRating","4.51"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items").isEmpty());
        jdbc.sql("update templates set rating_count=20, star_sum=99 where id=:id").param("id", UUID.fromString(id)).update();
        http.perform(get(path).with(as(viewer)).param("q","catalog").param("minRating","5"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items.length()").value(1))
                .andExpect(jsonPath("$.items[0].id").value(id));
    }

    @Test
    void topRatedPaginatesNewRatingsTogetherWithCachedScores() throws Exception {
        UUID author = profile(UUID.randomUUID(), "rank_author");
        UUID viewer = profile(UUID.randomUUID(), "rank_viewer");
        jdbc.sql("""
                insert into templates(prompts,owner_id,name,description,visibility,public_token,listed,first_listed_at)
                select array['Sound'],:author,'Rating fixture ' || n,'Shared','PUBLIC',gen_random_uuid()::text,true,now()
                from generate_series(1,21) n
                """).param("author", author).update();
        jdbc.sql("""
                insert into template_interactions(account_id,template_id,saved,stars)
                select :viewer,id,true,case when name<>'Rating fixture 21' then 4 end from templates where owner_id=:author
                """).param("viewer", viewer).param("author", author).update();
        jdbc.sql("refresh materialized view template_rankings").update();
        String token = jdbc.sql("select public_token from templates where owner_id=:author and name='Rating fixture 21'")
                .param("author", author).query(String.class).single();
        performJson(patch("/v2/public/templates/{id}/interaction", token).with(as(viewer)), "{\"stars\":5}")
                .andExpect(status().isNoContent());
        String path = "/v1/template-directory";
        var first = http.perform(get(path).with(as(viewer)).param("q","rating fixture").param("sort","rated").param("minRating","4"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items.length()").value(20))
                .andExpect(jsonPath("$.items[0].name").value("Rating fixture 21")).andReturn();
        var firstBody = json.readTree(first.getResponse().getContentAsString());
        var last = http.perform(get(path).with(as(viewer)).param("q","rating fixture").param("sort","rated").param("minRating","4")
                        .param("cursor", firstBody.get("nextCursor").asString()))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items.length()").value(1))
                .andExpect(jsonPath("$.nextCursor").doesNotExist()).andReturn();
        var lastId = json.readTree(last.getResponse().getContentAsString()).get("items").get(0).get("id");
        for (var item : firstBody.get("items")) assertThat(item.get("id")).isNotEqualTo(lastId);
    }

    @Test
    void titleSearchAndAuthorTotalsStayConsistentAcrossPages() throws Exception {
        UUID author = profile(UUID.randomUUID(), "search_author");
        UUID viewer = profile(UUID.randomUUID(), "search_viewer");
        performJson(post("/v1/templates").with(as(author)), """
                        {"name":"Draft","questions":["Sound"],"tagIds":["friends",null]}
                        """).andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("INVALID_TAG"));
        jdbc.sql("""
                insert into templates(prompts,owner_id,name,visibility,public_token,listed,first_listed_at)
                select array['Sound'],:owner,title,'PUBLIC',gen_random_uuid()::text,true,now() from (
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
                insert into templates(prompts,owner_id,name,visibility,public_token,listed,first_listed_at)
                select array['Sound'],:owner,case when n<=21 then 'Quiz' else 'Quiz night' end,'PUBLIC',gen_random_uuid()::text,true,now()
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
        var created = performJson(post("/v1/templates").with(as(author)), "{\"name\":\"Music\",\"questions\":[\"Sound\"]}").andExpect(status().isOk()).andReturn();
        var template = json.readTree(created.getResponse().getContentAsString());
        String path = "/v1/templates/" + template.get("id").asString();
        String revision = template.get("editRevision").asString();
        performJson(put(path).with(as(author)).param("expectedRevision", revision), "{\"name\":\"Music\",\"questions\":[\"Sound\"],\"visibility\":\"PRIVATE\"}").andExpect(status().isOk())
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
        var created = performJson(post("/v1/templates").with(as(author)), """
                        {"name":"Music","description":"Music night","questions":["Sound"],"visibility":"LISTED"}
                        """).andExpect(status().isOk()).andReturn();
        var edition = json.readTree(created.getResponse().getContentAsString());
        String path = "/v1/public/templates/" + edition.get("shareId").asString();
        String interaction = "/v2/public/templates/" + edition.get("shareId").asString() + "/interaction";
        raceCommit(() -> http.perform(put("/v1/blocks/{id}", viewer).with(as(author))).andExpect(status().isNoContent()),
                () -> http.perform(post(path + "/copy").with(as(viewer))).andExpect(status().isNotFound()));
        raceCommit(() -> http.perform(delete("/v1/moderation/accounts/{id}", departing).with(moderator())).andExpect(status().isNoContent()),
                () -> performJson(patch(interaction).with(as(departing)), "{\"favourite\":true}").andExpect(status().isForbidden()));
        http.perform(get(path).with(as(author))).andExpect(jsonPath("$.listing.favouriteCount").value(0));
        assertThat(jdbc.sql("select count(*) from templates where owner_id=:viewer").param("viewer", viewer)
                .query(Long.class).single()).isZero();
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
                insert into templates(prompts,id,owner_id,name,visibility,public_token)
                values(array['Sound'],:second,:author,'Second','PUBLIC',gen_random_uuid()::text),
                      (array['Sound'],:first,:author,'First','PUBLIC',gen_random_uuid()::text)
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
        var created = performJson(post("/v1/templates").with(as(author)), """
                        {"name":"Music","description":"Music night","questions":["Sound"],"visibility":"LISTED"}
                        """).andExpect(status().isOk()).andReturn();
        UUID edition = UUID.fromString(json.readTree(created.getResponse().getContentAsString()).get("id").asString());
        String path = "/v1/me/product-analytics";
        var grant = performJson(put(path).with(as(viewer)), "{\"enabled\":true,\"noticeVersion\":3}").andExpect(status().isOk()).andReturn();
        String revision = json.readTree(grant.getResponse().getContentAsString()).get("revision").asString();
        jdbc.sql("""
                insert into template_use_contributions(audience_id, template_id, uses)
                select audience_id,:edition,1 from product_consent where account_id=:viewer
                """).param("edition", edition).param("viewer", viewer).update();
        raceCommit(() -> jdbc.sql("select id from templates where id=:edition for update").param("edition", edition).query(UUID.class).single(),
                () -> performJson(put(path).with(as(viewer)), Map.of("enabled", false, "noticeVersion", 3, "revision", revision))
                        .andExpect(status().isOk()).andExpect(jsonPath("$.enabled").value(false)),
                () -> http.perform(delete("/v1/templates/{id}", edition).with(as(author))).andExpect(status().isNoContent()));
        assertThat(jdbc.sql("select count(*) from template_use_contributions").query(Long.class).single()).isZero();
    }

    @Test
    void simultaneousRatingsAndFavouritesKeepExactCounters() throws Exception {
        UUID owner = profile(UUID.randomUUID(), "popular_author");
        var created = performJson(post("/v1/templates").with(as(owner)), """
                        {"name":"Live","description":"Live music","questions":["Sound"],"visibility":"LISTED"}
                        """).andExpect(status().isOk()).andReturn();
        var edition = json.readTree(created.getResponse().getContentAsString());
        String path = "/v1/public/templates/" + edition.get("shareId").asString();
        String interaction = "/v2/public/templates/" + edition.get("shareId").asString() + "/interaction";
        var viewers = new java.util.ArrayList<UUID>();
        for (int i = 0; i < 12; i++) viewers.add(profile(UUID.randomUUID(), "listener_" + i));
        var start = new java.util.concurrent.CountDownLatch(1);
        try (var workers = Executors.newVirtualThreadPerTaskExecutor()) {
            var calls = viewers.stream().map(viewer -> workers.submit(() -> {
                start.await();
                performJson(patch(interaction).with(as(viewer)), "{\"saved\":true}").andExpect(status().isNoContent());
                for (int value : new int[]{2, 5, 5})
                    performJson(patch(interaction).with(as(viewer)), "{\"stars\":" + value + "}").andExpect(status().isNoContent());
                performJson(patch(interaction).with(as(viewer)), "{\"favourite\":true}").andExpect(status().isNoContent());
                performJson(patch(interaction).with(as(viewer)), "{\"favourite\":false}").andExpect(status().isNoContent());
                return true;
            })).toList();
            start.countDown();
            for (var call : calls) call.get(10, TimeUnit.SECONDS);
        }
        http.perform(get(path).with(as(owner))).andExpect(jsonPath("$.listing.ratingCount").value(12))
                .andExpect(jsonPath("$.listing.starSum").value(60)).andExpect(jsonPath("$.listing.favouriteCount").value(0));
        performJson(put("/v1/templates/{id}", edition.get("id").asString()).with(as(owner))
                .param("expectedRevision", edition.get("editRevision").asString()), "{\"name\":\"Live show\",\"questions\":[\"Sound\"]}").andExpect(status().isOk());
    }

    @Test
    @Transactional
    void mostUsedPagesReadCompactedCountsUntilTheNextBatch() throws Exception {
        UUID owner = profile(UUID.randomUUID(), "sort_author");
        UUID host = profile(UUID.randomUUID(), "sort_host");
        jdbc.sql("""
                insert into templates(prompts,id,owner_id,name,description,visibility,public_token,listed,first_listed_at)
                select array['Sound'],lpad(to_hex(n),32,'0')::uuid,:owner,'Show '||n,'Set','PUBLIC',gen_random_uuid()::text,true,now()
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
        jdbc.sql("insert into template_interactions(account_id,template_id,favourite) values(:host,:id,true)")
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
        var created = performJson(post("/v1/templates").with(as(author)), """
                        {"name":"Live","description":"Live set","questions":["Sound"],"visibility":"LISTED"}
                        """).andExpect(status().isOk()).andReturn();
        var edition = json.readTree(created.getResponse().getContentAsString());
        String path = "/v1/public/templates/" + edition.get("shareId").asString();
        String interaction = "/v2/public/templates/" + edition.get("shareId").asString() + "/interaction";
        for (UUID viewer : List.of(first, second))
            performJson(patch(interaction).with(as(viewer)), "{\"saved\":true}").andExpect(status().isNoContent());

        try (var workers = Executors.newVirtualThreadPerTaskExecutor()) {
            var transaction = transactions.getTransaction(null);
            try {
                performJson(patch(interaction).with(as(first)), "{\"stars\":2}").andExpect(status().isNoContent());
                var independent = workers.submit(() -> {
                    performJson(patch(interaction).with(as(second)), "{\"stars\":5}").andExpect(status().isNoContent());
                    performJson(patch(interaction).with(as(second)), "{\"favourite\":true}").andExpect(status().isNoContent());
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
        var rated = get("/v1/template-directory").with(as(author)).param("sort","rated").param("q","@bucket_author").param("minRating","5");
        var newest = get("/v1/template-directory").with(as(author)).param("sort","newest").param("q","@bucket_author").param("minRating","5");
        http.perform(rated).andExpect(jsonPath("$.items.length()").value(1));
        jdbc.sql("refresh materialized view template_rankings").update();
        performJson(patch(interaction).with(as(second)), "{\"stars\":null}").andExpect(status().isNoContent());
        http.perform(get(path).with(as(author))).andExpect(jsonPath("$.listing.ratingCount").value(0))
                .andExpect(jsonPath("$.listing.starSum").value(0));
        http.perform(rated).andExpect(jsonPath("$.items").isEmpty()).andExpect(jsonPath("$.authorRatingCount").value(0));
        http.perform(newest).andExpect(jsonPath("$.items").isEmpty());
    }

    @Test
    void onlyCommittedMatchingRoundsUnderTheCurrentGrantCountAsUses() throws Exception {
        UUID author = profile(UUID.randomUUID(),"use_author");
        UUID host = profile(UUID.randomUUID(),"use_host");
        UUID source = UUID.randomUUID();
        UUID photo = UUID.randomUUID();
        jdbc.sql("""
                insert into templates(prompts,id, owner_id, name, description, visibility, public_token, listed, first_listed_at)
                values (array['Sound'],:id,:author,'Music','Rate the music','PUBLIC',gen_random_uuid()::text,true,now())
                """).param("id",source).param("author",author).update();
        jdbc.sql("insert into template_interactions(account_id,template_id,saved) values(:host,:id,true)").param("host",host).param("id",source).update();
        jdbc.sql("insert into friendships(user_id,friend_id) values(:host,:author)").param("host",host).param("author",author).update();
        jdbc.sql("insert into media_assets(id,owner_id) values(:photo,:host)").param("photo",photo).param("host",host).update();
        String consentPath="/v1/me/product-analytics";
        var grant=performJson(put(consentPath).with(as(host)), "{\"enabled\":true,\"noticeVersion\":3}").andExpect(status().isOk()).andReturn();
        String revision=json.readTree(grant.getResponse().getContentAsString()).get("revision").asString();
        var body=new java.util.HashMap<String,Object>(Map.of("sourceEditionId",source,"measurementRevision",revision,
                "assetId",photo,"title","Music","questions",java.util.List.of("Sound"),
                "recipients",Map.of("friendIds",java.util.List.of(author),"groupIds",java.util.List.of())));
        var count=jdbc.sql("""
                select t.use_count+coalesce(d.uses,0) from templates t left join template_stat_deltas d on d.template_id=t.id
                where t.id=:source
                """).param("source",source);
        for (int i=0; i<2; i++) performJson(post("/v1/rounds").with(as(host)).header("Idempotency-Key","edition-exact"), body).andExpect(status().isOk());
        assertThat(count.query(Long.class).single()).isOne();
        UUID other = profile(UUID.randomUUID(), "another_recipient");
        jdbc.sql("insert into friendships(user_id,friend_id) values(:host,:other)").param("host", host).param("other", other).update();
        body.put("recipients", Map.of("friendIds", List.of(other), "groupIds", List.of()));
        raceCommit(() -> http.perform(put("/v1/blocks/{id}", host).with(as(author))).andExpect(status().isNoContent()),
                () -> performJson(post("/v1/rounds").with(as(host)).header("Idempotency-Key","blocked-source-only"), body).andExpect(status().isOk()));
        assertThat(count.query(Long.class).single()).isOne();
        http.perform(delete("/v1/blocks/{id}", host).with(as(author))).andExpect(status().isNoContent());
        body.put("questions",java.util.List.of("Song"));
        performJson(post("/v1/rounds").with(as(host)).header("Idempotency-Key","edition-edited"), body).andExpect(status().isOk());
        assertThat(count.query(Long.class).single()).isOne();
        performJson(put(consentPath).with(as(host)), Map.of("enabled",false,"noticeVersion",3,"revision",revision))
                .andExpect(status().isOk());
        assertThat(count.query(Long.class).single()).isZero();
        body.put("questions",java.util.List.of("Sound"));
        performJson(post("/v1/rounds").with(as(host)).header("Idempotency-Key","edition-withdrawn"), body).andExpect(status().isOk());
        assertThat(count.query(Long.class).single()).isZero();
    }

    // Hold a real request open until PostgreSQL confirms the competing request is waiting on it.
    private <T> T raceCommit(Callable<T> first, Callable<?> second) throws Exception {
        return raceCommit(first, second, () -> null);
    }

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
}
