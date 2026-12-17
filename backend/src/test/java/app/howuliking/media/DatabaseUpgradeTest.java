package app.howuliking.media;

import java.util.Arrays;
import java.util.UUID;

import app.howuliking.BetaTestImages;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.postgresql.PostgreSQLContainer;
import tools.jackson.databind.ObjectMapper;

import static org.assertj.core.api.Assertions.assertThat;

@Testcontainers
class DatabaseUpgradeTest {
    @Container static final PostgreSQLContainer postgres = BetaTestImages.postgres();
    private final ObjectMapper json = new ObjectMapper();
    private JdbcClient jdbc;

    @Test
    void upgradeWithHistoryPreservesAppealsAndPageBoundaries() {
        var source = new DriverManagerDataSource(postgres.getJdbcUrl(), postgres.getUsername(), postgres.getPassword());
        var migration = Flyway.configure().schemas("howuliking").dataSource(source);
        migration.target("76").load().migrate();
        source.setSchema("howuliking");
        jdbc = JdbcClient.create(source);
        seedHistory();
        jdbc.sql("analyze").update();
        String accountLookup = """
                select id from moderation_reviews where owner_id='00000000-0000-0000-0000-000000000002'
                """;
        String retention = """
                select id from moderation_reviews
                where (evidence is not null or reviewed_text is not null or explanation is not null or review_asset is not null)
                  and coalesce(resolved_at,decided_at)<now()-interval '90 days'
                  and (appealed_at is null or resolved_at is not null)
                order by coalesce(resolved_at,decided_at),id limit 256 for update skip locked
                """;
        measure("account-v76", accountLookup, 1);
        measure("retention-v76", retention, 25);
        migration.target("78").load().migrate();
        assertThat(jdbc.sql("""
                select decided_at=due_at and not hold_for_review from moderation_reviews where state='EXHAUSTED'
                """).query(Boolean.class).single()).isTrue();
        jdbc.sql("analyze").update();
        measure("account-v78", accountLookup, 1);
        measure("retention-v78", retention, 25);
        var previous = datePage(false);
        var ids = jdbc.sql(previous).query(UUID.class).list();
        measure("date-v78", previous, 101);
        String cleanup = """
                select m.id from media_assets m
                where m.created_at < now() - interval '1 day'
                and (m.purge_after is null or m.purge_after <= now())
                and not exists (select 1 from moderation_reviews v where (v.target_id=m.id or v.review_asset=m.id)
                    and v.state='REMOVED' and (v.appeal_until > now() or (v.appealed_at is not null and v.resolution is null)))
                and not exists (select 1 from accounts a where a.avatar_id = m.id)
                and not exists (select 1 from rounds r where r.asset_id = m.id and r.status <> 'DELETED')
                order by m.created_at, m.id limit 20 for update of m skip locked
                """;
        var unused = jdbc.sql(cleanup).query(UUID.class).list();
        assertThat(unused.getFirst()).isEqualTo(UUID.fromString("00000000-0000-0000-0000-000000000501"));
        measure("purge-v78", cleanup, 20);
        migration.target("82").load().migrate();
        seedRelationshipHistory();
        measureRelationships("v82");
        var current = migration.target("latest").load();
        current.migrate();
        current.validate();
        measureRelationships("current");
        assertThat(jdbc.sql("select count(*) from activity_items where kind in ('FRIEND_REQUEST','FRIEND_ACCEPTED')")
                .query(Integer.class).single()).isZero();
        jdbc.sql("analyze").update();
        String page = datePage(true);
        assertThat(jdbc.sql(page).query(UUID.class).list()).containsExactlyElementsOf(ids);
        measure("date-current", page, 101);
        assertThat(jdbc.sql(MediaService.UNUSED_PHOTOS).query(UUID.class).list()).containsExactlyElementsOf(unused);
        measure("purge-current", MediaService.UNUSED_PHOTOS, 20);
        assertThat(jdbc.sql("select asset_id is null from rounds where status='DELETED'").query(Boolean.class).single()).isTrue();
        assertThat(jdbc.sql("select count(*) from rounds where asset_id is not null").query(Integer.class).single()).isOne();
        assertThat(jdbc.sql("select count(*) from accounts where avatar_id is not null").query(Integer.class).single()).isOne();
        System.out.printf("DBCHECK foreign_keys=%d without_leading_lookup=%s%n",
                jdbc.sql("select count(*) from pg_constraint where connamespace='howuliking'::regnamespace and contype='f'")
                        .query(Integer.class).single(),
                jdbc.sql("""
                        select conname from pg_constraint c
                        where c.connamespace='howuliking'::regnamespace and c.contype='f'
                        and not exists (select from pg_index i where i.indrelid=c.conrelid
                            and i.indisvalid and i.indkey[0]=any(c.conkey))
                        order by conname
                        """).query(String.class).list());
        assertThat(jdbc.sql("""
                select conname from pg_constraint where connamespace='howuliking'::regnamespace
                and contype='f' and not convalidated
                """).query(String.class).list()).isEmpty();
    }

    private void seedRelationshipHistory() {
        jdbc.sql("""
                insert into activity_items(user_id,kind,entity_id) values
                    ('00000000-0000-0000-0000-000000000001','FRIEND_REQUEST',gen_random_uuid()),
                    ('00000000-0000-0000-0000-000000000002','FRIEND_ACCEPTED',gen_random_uuid())
                """).update();
        jdbc.sql("""
                insert into activity_items(user_id,kind,entity_id,created_at)
                select '00000000-0000-0000-0000-000000000001','MODERATION_DECISION',gen_random_uuid(),
                       timestamptz '2026-01-01 00:00+00' - (n/100)*interval '1 second'
                from generate_series(1,12000) n
                """).update();
        jdbc.sql("""
                with report as (
                    insert into reports(target_type,target_id,reason) values ('ACCOUNT',gen_random_uuid(),'Fixture')
                    returning id
                ), batches as (
                    insert into review_batches(report_id,reviewer,members,fingerprint)
                    select id,'00000000-0000-0000-0000-000000000001',array[id],decode('00','hex')
                    from report,generate_series(1,5000)
                )
                insert into review_events(report_id,reviewer,action,rationale)
                select id,'00000000-0000-0000-0000-000000000001','KEEP','Fixture'
                from report,generate_series(1,50000)
                """).update();
        jdbc.sql("""
                insert into friend_links(token_hash,creator_id,expires_at)
                select n::text,'00000000-0000-0000-0000-000000000001',now()+n*interval '1 second'
                from generate_series(-500,20000) n
                """).update();
    }

    private void measureRelationships(String version) {
        jdbc.sql("analyze").update();
        for (String table : java.util.List.of("review_events", "review_batches")) {
            measure(table + "-" + version, "select id from " + table
                    + " where reviewer='00000000-0000-0000-0000-000000000002' for update", 0);
        }
        measure("expired-links-" + version, """
                select token_hash from friend_links where expires_at <= now()
                and (not collection_enabled or accepted_at is null)
                order by expires_at, token_hash limit 250 for update skip locked
                """, 250);
        measure("feed-" + version, """
                select id,kind,entity_id,created_at,label,pending from visible_activity
                where user_id='00000000-0000-0000-0000-000000000001'
                and (created_at,id) < (timestamptz '2025-12-31 23:58:30+00','88888888-8888-8888-8888-888888888888'::uuid)
                order by created_at desc,id desc limit 51
                """, 51);
    }

    private void seedHistory() {
        jdbc.sql("""
                insert into accounts(id,auth_subject) values
                ('00000000-0000-0000-0000-000000000001','high-volume'),
                ('00000000-0000-0000-0000-000000000002','low-volume')
                """).update();
        jdbc.sql("""
                insert into moderation_reviews(owner_id,surface,target_id,revision,rule_revision,state,
                    decided_at,due_at,evidence,appeal_until,appealed_at)
                select case when n=1 then '00000000-0000-0000-0000-000000000002'::uuid
                            else '00000000-0000-0000-0000-000000000001'::uuid end,
                    'ROUND',gen_random_uuid(),1,1,
                    case when n=1 then 'EXHAUSTED' when n%10=0 then 'REMOVED' else 'ALLOWED' end,
                    case when n<>1 then now()-interval '100 days' end, now()-interval '2 days',
                    case when n%1000=0 or n=10 then '{}'::jsonb end,
                    case when n%10=0 then now()-interval '70 days' end,
                    case when n=10 then now()-interval '80 days' end
                from generate_series(1,25000) n
                """).update();
        jdbc.sql("""
                insert into media_assets(id,owner_id,kind,created_at)
                select lpad(n::text,32,'0')::uuid,'00000000-0000-0000-0000-000000000001','ROUND',
                       now()-interval '2 days'+n*interval '1 second' from generate_series(1,1000) n
                """).update();
        jdbc.sql("""
                insert into moderation_reviews(owner_id,surface,target_id,revision,rule_revision,state,
                    decided_at,appeal_until,appealed_at,review_asset)
                select '00000000-0000-0000-0000-000000000001',
                       case when n%2=0 then 'PHOTO' else 'ROUND' end,
                       case when n%2=0 then lpad(n::text,32,'0')::uuid else gen_random_uuid() end,
                       1,1,'REMOVED',now()-interval '2 days',
                       case when n%2=0 then now()+interval '1 day' else now()-interval '1 day' end,
                       case when n%2=1 then now()-interval '1 day' end,
                       case when n%2=1 then lpad(n::text,32,'0')::uuid end
                from generate_series(1,500) n
                """).update();
        jdbc.sql("""
                insert into rounds(owner_id,title,asset_id,status,closes_at) values
                ('00000000-0000-0000-0000-000000000001','Purged',gen_random_uuid(),'DELETED',now()),
                ('00000000-0000-0000-0000-000000000001','Attached','00000000-0000-0000-0000-000000000999','CLOSED',now())
                """).update();
        jdbc.sql("update media_assets set kind='AVATAR' where id='00000000-0000-0000-0000-000000001000'").update();
        jdbc.sql("""
                update accounts set avatar_id='00000000-0000-0000-0000-000000001000'
                where id='00000000-0000-0000-0000-000000000001'
                """).update();
        jdbc.sql("""
                with created as (
                    insert into rounds(owner_id,title,created_at,closes_at)
                    select '00000000-0000-0000-0000-000000000001','Fixture',
                           timestamptz '2026-01-01 00:00+00' - n * interval '1 second',now()+interval '1 day'
                    from generate_series(1,12000) n returning id
                )
                insert into round_summaries(round_id,invited_count,voted_count,score_count,score_total,question_totals)
                select id,1,0,0,0,'{}' from created
                """).update();
    }

    private String datePage(boolean current) {
        String visibility = current ? """
                not exists (select from moderation_holds h where h.surface='ROUND' and h.target_id=r.id)
                and not exists (select from moderation_holds h where h.surface='PHOTO' and h.target_id=r.asset_id)
                """ : "moderation_round_visible(r.id,r.asset_id)";
        return """
                select r.id from rounds r join round_summaries s on s.round_id=r.id
                where r.owner_id='00000000-0000-0000-0000-000000000001' and r.status<>'DELETED'
                and %3$s and not r.hidden
                and (%1$s r.created_at,r.id) < (%1$s timestamptz '2026-01-01 00:00+00' - interval '10000 seconds',
                    '00000000-0000-0000-0000-000000000000'::uuid)
                order by %2$s r.created_at desc,r.id desc limit 101
                """.formatted(current ? "" : "0::numeric,", current ? "" : "0::numeric desc,", visibility);
    }

    // Timings are diagnostic only. Hardware and planner costs vary across runners.
    private void measure(String label, String query, int expectedRows) {
        var times = new double[3];
        int blocks = 0;
        var indexes = new java.util.TreeSet<String>();
        for (int i = 0; i < times.length; i++) {
            var result = json.readTree(jdbc.sql("explain (analyze,buffers,timing off,format json) " + query)
                    .query(String.class).single()).get(0);
            var plan = result.get("Plan");
            assertThat(plan.get("Actual Rows").asInt()).as(label).isEqualTo(expectedRows);
            plan.findValues("Index Name").forEach(name -> indexes.add(name.asString()));
            blocks = plan.get("Shared Hit Blocks").asInt() + plan.get("Shared Read Blocks").asInt();
            times[i] = result.get("Execution Time").asDouble();
        }
        Arrays.sort(times);
        System.out.printf("DBCHECK %s rows=%d blocks=%d median_ms=%.3f indexes=%s%n", label, expectedRows, blocks, times[1], indexes);
    }
}
