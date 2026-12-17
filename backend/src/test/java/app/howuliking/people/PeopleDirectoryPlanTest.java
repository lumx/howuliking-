package app.howuliking.people;

import java.util.Arrays;
import java.util.List;
import java.util.UUID;

import app.howuliking.BetaTestImages;
import app.howuliking.PageSizes;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.jdbc.datasource.SingleConnectionDataSource;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.postgresql.PostgreSQLContainer;
import tools.jackson.databind.ObjectMapper;

import static org.assertj.core.api.Assertions.assertThat;

@Testcontainers
class PeopleDirectoryPlanTest {
    @Container static final PostgreSQLContainer postgres = BetaTestImages.postgres();
    private static final UUID OWNER = new UUID(0, 1);
    private final ObjectMapper json = new ObjectMapper();

    @Test
    void directoryPlansPreserveOrderedResultsForBothPreparedPlanModes() {
        Flyway.configure().schemas("howuliking")
                .dataSource(postgres.getJdbcUrl(), postgres.getUsername(), postgres.getPassword()).load().migrate();
        // PREPARE and SET must use the same test connection as EXPLAIN EXECUTE.
        try (var source = new SingleConnectionDataSource(postgres.getJdbcUrl(), postgres.getUsername(), postgres.getPassword(), true)) {
            var jdbc = JdbcClient.create(source);
            jdbc.sql("set search_path to howuliking, public").update();
            seed(jdbc);
            String friends = ProfileDirectory.FRIENDS.replace(":owner", "$1").replace(":group", "$2")
                    .replace(":membersOnly", "$3").replace(":q", "$4");
            String requests = ProfileDirectory.REQUESTS.replace(":owner", "$1").replace(":requestId", "$2").replace(":q", "$3");
            // Compare the same projected columns, search and block checks with the V87 predicates.
            String oldFriends = friends.replace("join accounts viewer on viewer.id = f.user_id", "")
                    .replace("a.store_review_group is not distinct from viewer.store_review_group", "same_account_group($1, a.id)");
            String oldRequests = requests.replace("(r.sender_id, r.recipient_id)", "(s.id, t.id)");
            assertThat(oldFriends).isNotEqualTo(friends);
            assertThat(oldRequests).isNotEqualTo(requests);
            for (String mode : List.of("force_generic_plan", "force_custom_plan")) {
                jdbc.sql("set plan_cache_mode = " + mode).update();
                compare(jdbc, "friends", "(uuid,uuid,boolean,text)", "null,false,''", "page_key,id", oldFriends, friends);
                compare(jdbc, "requests", "(uuid,uuid,text)", "null,''", "page_key desc,id desc", oldRequests, requests);
            }

            // Same pending requests, but one recipient now owns all 80,000 historical rows.
            jdbc.sql("update friend_requests set recipient_id=? where status='DECLINED'").param(OWNER).update();
            jdbc.sql("analyze friend_requests").update();
            compare(jdbc, "skewed-requests", "(uuid,uuid,text)", "null,''", "page_key desc,id desc", oldRequests, requests);
        }
    }

    private void compare(JdbcClient jdbc, String label, String types, String args, String order, String previous, String current) {
        String mode = jdbc.sql("show plan_cache_mode").query(String.class).single();
        String page = " as select * from (%s) directory order by " + order + " limit " + (PageSizes.DIRECTORY + 1);
        jdbc.sql("prepare baseline" + types + page.formatted(previous)).update();
        jdbc.sql("prepare candidate" + types + page.formatted(current)).update();
        String parameters = "('" + OWNER + "'," + args + ")";
        var before = jdbc.sql("execute baseline" + parameters).query().listOfRows();
        var after = jdbc.sql("execute candidate" + parameters).query().listOfRows();
        assertThat(after).hasSize(PageSizes.DIRECTORY + 1).isEqualTo(before);
        for (String version : List.of("baseline", "candidate")) {
            String explain = "explain (analyze,buffers,timing off,format json) execute " + version + parameters;
            double[] times = new double[3];
            int blocks = 0;
            for (int i = 0; i < times.length; i++) {
                var result = json.readTree(jdbc.sql(explain).query(String.class).single()).get(0);
                var plan = result.get("Plan");
                blocks = plan.get("Shared Hit Blocks").asInt() + plan.get("Shared Read Blocks").asInt();
                times[i] = result.get("Execution Time").asDouble();
            }
            // Timings are diagnostic. Do not bind correctness to the runner's hardware or planner.
            Arrays.sort(times);
            System.out.printf("DBCHECK %s %s %s blocks=%d median_ms=%.3f%n", label, mode, version, blocks, times[1]);
            jdbc.sql("deallocate " + version).update();
        }
    }

    private void seed(JdbcClient jdbc) {
        jdbc.sql("""
                insert into accounts(id,auth_subject,username,display_name,store_review_group)
                select lpad(n::text,32,'0')::uuid,n::text,'user'||n,'Name'||n,
                    case when n%50=0 then 'aaaaaaaaaaaa' end
                from generate_series(1,20000)n
                """).update();
        jdbc.sql("""
                insert into friendships(user_id,friend_id)
                select :viewer,id from accounts where id<>:viewer order by id limit 5000
                """).param("viewer", OWNER).update();
        jdbc.sql("""
                insert into blocks(blocker_id,blocked_id)
                select case when n%2=0 then :viewer else peer end, case when n%2=0 then peer else :viewer end
                from (select n,lpad(n::text,32,'0')::uuid peer from generate_series(2,25)n) peers
                """).param("viewer", OWNER).update();
        jdbc.sql("""
                insert into friend_requests(sender_id,recipient_id,status,created_at)
                select lpad((n%19999+2)::text,32,'0')::uuid,
                    case when n<=200 or n between 20001 and 20200 then :viewer
                         else lpad(((n+1)%19999+2)::text,32,'0')::uuid end,
                    case when n<=20000 then 'PENDING' else 'DECLINED' end,
                    now()-n*interval '1 second'
                from generate_series(1,100000)n
                """).param("viewer", OWNER).update();
        jdbc.sql("""
                insert into friend_requests(sender_id,recipient_id)
                select :viewer,id from accounts where id<>:viewer order by id offset 250 limit 30
                """).param("viewer", OWNER).update();
        jdbc.sql("analyze").update();
    }
}
