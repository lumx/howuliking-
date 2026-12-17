package app.howuliking;

import java.util.Arrays;
import java.util.List;
import java.util.UUID;

import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.jdbc.datasource.SingleConnectionDataSource;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mockingDetails;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@MockitoSpyBean(types = JdbcClient.class)
class DiscoveryAndFeedPlanTest extends ContainerActivityApiFixture {
    @Test
    void compareVisiblePagesWithModerationHistory() throws Exception {
        UUID owner = profile(UUID.randomUUID(), "plan_viewer");
        var cursor = new PageAnchor(java.time.OffsetDateTime.parse("2025-12-31T18:00Z"), owner);
        http.perform(get("/v1/template-directory").with(as(owner))).andExpect(status().isOk());
        http.perform(get("/v1/activity/feed").param("view", "NOTIFICATIONS").param("cursor", cursor.encode())
                .with(as(owner))).andExpect(status().isOk());

        String listings = queryContaining("page as materialized").replace(":viewer", "$1");
        String before = listings.substring(0, listings.indexOf("a.store_review_group is not distinct"))
                + "same_account_group($1,t.owner_id) "
                + listings.substring(listings.indexOf("and not exists(select 1 from blocks b"));
        String feed = queryContaining("candidates as materialized").replace(":owner", "$1")
                .replace(":time", "$2").replace(":id", "$3")
                .replace(":sample", "$4").replace(":limit", "$5")
                .replace(":includeAllVotesIn", "$6").replace(":includeRoundDelivery", "$7")
                .replace(":includeApprovals", "$8").replace(":includeModeration", "$9")
                .replace(":includeDataExports", "$10").replace(":q", "$11")
                .replace(":pending", "$12").replace(":allStates", "$13");
        String full = feed.substring(0, feed.indexOf("candidates as materialized"))
                .replace("and (created_at, id) < ($2, $3)", "")
                + "page as (select * from feed where $2 is null or (sort_at,id)<($2,$3) order by sort_at desc, id desc limit $5) "
                + feed.substring(feed.lastIndexOf("select page.*"));
        seed(owner);
        try (var connection = new SingleConnectionDataSource(postgres.getJdbcUrl(), postgres.getUsername(),
                postgres.getPassword(), true)) {
            var db = JdbcClient.create(connection);
            db.sql("set search_path to howuliking,public").update();
            String limit = "," + (2 * (PageSizes.ACTIVITY + 1)) + "," + (PageSizes.ACTIVITY + 1);
            String args = "('" + owner + "','" + cursor.time() + "','" + owner + "'" + limit
                    + ",false,false,false,false,false,'',true,true)";
            String types = "(uuid,timestamptz,uuid,int,int,boolean,boolean,boolean,boolean,boolean,text,boolean,boolean)";
            for (String mode : List.of("force_generic_plan", "force_custom_plan")) {
                db.sql("set plan_cache_mode = " + mode).update();
                compare(db, mode, "listings", "(uuid)", "('" + owner + "')", before, listings, 21);
                compare(db, mode, "reviewer", "(uuid)", "('" + new UUID(0, 0x50) + "')", before, listings, 21);
                compare(db, mode, "notifications", types, args, full, feed, PageSizes.ACTIVITY + 1);
            }
        }
    }

    private String queryContaining(String fragment) {
        return mockingDetails(jdbc).getInvocations().stream().filter(i -> i.getMethod().getName().equals("sql"))
                .map(i -> (String) i.getArgument(0)).filter(sql -> sql.contains(fragment)).findFirst().orElseThrow();
    }

    private void compare(JdbcClient db, String mode, String label, String types, String args,
            String baseline, String current, int expected) {
        List<UUID> first = null;
        for (String sql : List.of(baseline, current)) {
            db.sql("prepare probe" + types + " as " + sql).update();
            var ids = db.sql("execute probe" + args).query((r, n) -> r.getObject("id", UUID.class)).list();
            assertThat(ids).hasSize(expected);
            if (first != null) assertThat(ids).containsExactlyElementsOf(first);
            var times = new double[5];
            int blocks = 0;
            for (int i = 0; i < times.length; i++) {
                var result = json.readTree(db.sql("explain (analyze,buffers,timing off,format json) execute probe" + args)
                        .query(String.class).single()).get(0);
                var plan = result.get("Plan");
                blocks = plan.get("Shared Hit Blocks").asInt() + plan.get("Shared Read Blocks").asInt();
                times[i] = result.get("Execution Time").asDouble();
            }
            Arrays.sort(times);
            System.out.printf("DBCHECK %s %s %s blocks=%d median_ms=%.3f%n", label, mode,
                    first == null ? "baseline" : "current", blocks, times[2]);
            first = ids;
            db.sql("deallocate probe").update();
        }
    }

    private void seed(UUID owner) {
        jdbc.sql("""
                insert into accounts(id,auth_subject,username,display_name,store_review_group)
                select lpad(n::text,32,'0')::uuid,n::text,'user'||n,'Name'||n,
                    case when n%50=0 then 'aaaaaaaaaaaa' end from generate_series(1,5000) n
                """).update();
        jdbc.sql("""
                insert into templates(prompts,owner_id,name,visibility,public_token,listed,first_listed_at)
                select array['Sound'],lpad((n%4999+2)::text,32,'0')::uuid,'Template '||n,'PUBLIC',gen_random_uuid()::text,
                    true,now()-n*interval '1 second' from generate_series(1,30000) n
                """).update();
        jdbc.sql("""
                insert into moderation_reviews(owner_id,surface,target_id,revision,rule_revision,state)
                select owner_id,'TEMPLATE',id,edit_revision,1,'REMOVED' from templates where listed and name like '%9'
                """).update();
        jdbc.sql("""
                with created as (
                    insert into rounds(owner_id,title,closes_at)
                    select :owner,n::text,now()+interval '1 day' from generate_series(1,25000) n returning id,title
                )
                insert into activity_items(user_id,kind,entity_id,created_at)
                select :owner,'FIRST_BALLOT',id,timestamptz '2026-01-01 00:00+00'-title::int*interval '1 second' from created
                """).param("owner", owner).update();
        jdbc.sql("""
                insert into moderation_reviews(owner_id,surface,target_id,revision,rule_revision,state)
                select owner_id,'ROUND',id,1,1,'REMOVED' from rounds where title like '%8'
                """).update();
        jdbc.sql("""
                insert into activity_items(user_id,kind,entity_id)
                select lpad((n%4999+2)::text,32,'0')::uuid,'MODERATION_DECISION',gen_random_uuid()
                from generate_series(1,100000) n
                """).update();
        jdbc.sql("analyze").update();
    }
}
