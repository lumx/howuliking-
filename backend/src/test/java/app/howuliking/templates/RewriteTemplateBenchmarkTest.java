package app.howuliking.templates;

import java.sql.Connection;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Locale;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;

import app.howuliking.BetaTestImages;
import app.howuliking.migrations.RewriteDatabase;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.jdbc.datasource.SingleConnectionDataSource;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.postgresql.PostgreSQLContainer;

import static org.assertj.core.api.Assertions.assertThat;

/** Isolated database microbenchmarks. Assert parity, never machine-specific latency limits. */
@Testcontainers
class RewriteTemplateBenchmarkTest {
    @Container static final PostgreSQLContainer postgres = BetaTestImages.postgres();
    private static final int WRITERS = 8;
    private static final int CHANGES = 101;
    private static final int SAMPLES = 21;
    private final DriverManagerDataSource source =
            new DriverManagerDataSource(postgres.getJdbcUrl(), postgres.getUsername(), postgres.getPassword());

    @Test void compareRankingAndContendedCounterCosts() throws Exception {
        RewriteDatabase.flyway(source).migrate();
        source.setSchema("howuliking_v2");
        try (Connection connection = source.getConnection()) {
            var db = new JdbcTemplate(new SingleConnectionDataSource(connection,true));
            db.execute("""
                    insert into accounts(id,auth_subject)
                    select ('00000000-0000-0000-0000-'||lpad(n::text,12,'0'))::uuid,'benchmark-'||n
                    from generate_series(0,8) n
                    """);
            db.execute("""
                    insert into templates(id,owner_id,name,prompts,visibility,public_token,listed,first_listed_at)
                    select md5(n::text)::uuid,'00000000-0000-0000-0000-000000000000','Benchmark '||n,
                        array['Question'],'PUBLIC',md5(n::text),true,now()
                    from generate_series(1,5000) n
                    """);
            db.execute("""
                    insert into template_interactions(account_id,template_id,saved,stars)
                    select a.id,t.id,true,1+(get_byte(uuid_send(t.id),0)%5)
                    from templates t join accounts a on a.auth_subject='benchmark-1' where t.listed
                    """);
            while (db.queryForObject("select compact_template_stats()",Integer.class)>0) { /* drain initial balances */ }
            db.execute("refresh materialized view template_rankings");
            db.execute("""
                    update template_interactions set stars=1+stars%5
                    where template_id in (select id from templates where listed order by id limit 50)
                    """);
            db.execute("analyze");
            compareRankings(db);
            compareCounters(db);
        }
    }

    private void compareRankings(JdbcTemplate db) {
        // Use the deployed scoring expression on both paths. This isolates score calculation
        // and ordering, excluding the API's shared visibility, card and fallback queries.
        String definition = db.queryForObject("select pg_get_viewdef('template_rankings'::regclass)",String.class);
        db.execute("create temp view live_rankings as " + definition);
        String page = "select id,score from %s order by score desc,id desc limit 21";
        String live = page.formatted("live_rankings");
        String stored = page.formatted("template_rankings");
        long start = System.nanoTime();
        db.execute("refresh materialized view concurrently template_rankings");
        double refresh = (System.nanoTime()-start)/1e6;
        assertThat(db.queryForList(live)).hasSize(21).isEqualTo(db.queryForList(stored));
        assertThat(db.queryForObject("""
                select count(*) from live_rankings l full join template_rankings r using(id)
                where l.id is null or r.id is null or l.score is distinct from r.score
                """,Integer.class)).isZero();
        var online = new long[SAMPLES];
        var cached = new long[SAMPLES];
        for (int i=-4; i<SAMPLES; i++) {
            for (int pass=0; pass<2; pass++) {
                boolean materialized = (i+pass)%2==0;
                long begin = System.nanoTime();
                db.queryForList(materialized ? stored : live);
                if (i>=0) (materialized ? cached : online)[i] = System.nanoTime()-begin;
            }
        }
        System.out.printf(Locale.ROOT,
                "V2 ranking 5000 editions, 50 changes, top 21, n=%d: live p50/p95 %.3f/%.3f ms, materialized %.3f/%.3f ms, concurrent refresh %.3f ms%n",
                SAMPLES,ms(online,.50),ms(online,.95),ms(cached,.50),ms(cached,.95),refresh);
    }

    private void compareCounters(JdbcTemplate db) throws Exception {
        // Compare only the hot receipt and its counter. A direct implementation would also
        // have to change the API's FOR SHARE locks to avoid simultaneous lock upgrades.
        var edition = db.queryForObject("""
                insert into templates(name,prompts) values('Contended',array['Question']) returning id
                """,UUID.class);
        db.update("""
                insert into template_interactions(account_id,template_id,saved,stars)
                select id,?,true,1 from accounts where auth_subject<>'benchmark-0'
                """,edition);
        db.execute("""
                create function direct_counter_benchmark() returns trigger language plpgsql as $$
                begin
                    update templates set star_sum=star_sum+new.stars-old.stars where id=new.template_id;
                    return null;
                end $$
                """);
        db.execute("""
                create trigger direct_rating after update on template_interactions for each row
                execute function direct_counter_benchmark()
                """);
        db.execute("alter table template_interactions disable trigger direct_rating");
        // Alternate ordering across repetitions. A nonzero net rating change makes drift visible.
        for (boolean striped : new boolean[]{true,false,false,true}) {
            db.execute("alter table template_interactions " + (striped ? "enable" : "disable") + " trigger count_template_interactions");
            db.execute("alter table template_interactions " + (striped ? "disable" : "enable") + " trigger direct_rating");
            db.queryForObject("select compact_template_stats()",Integer.class);
            measureWriters(edition,striped);
            db.queryForObject("select compact_template_stats()",Integer.class);
            assertThat(db.queryForObject("""
                    select rating_count=? and star_sum=(select sum(stars) from template_interactions where template_id=t.id)
                    from templates t where id=?
                    """,Boolean.class,WRITERS,edition)).isTrue();
        }
    }

    private void measureWriters(UUID edition, boolean striped) throws Exception {
        var ready = new CountDownLatch(WRITERS);
        var start = new CountDownLatch(1);
        var times = new long[WRITERS*CHANGES];
        try (var pool = Executors.newFixedThreadPool(WRITERS)) {
            var tasks = new ArrayList<Future<Long>>();
            for (int i=0;i<WRITERS;i++) {
                int worker = i;
                tasks.add(pool.submit(() -> {
                    try (var conn = source.getConnection(); var update = conn.prepareStatement("""
                            update template_interactions set stars=1+stars%5 where account_id=? and template_id=?
                            """)) {
                        update.setObject(1,new UUID(0,worker+1));
                        update.setObject(2,edition);
                        update.setQueryTimeout(15);
                        for (int j=0;j<10;j++) assertThat(update.executeUpdate()).isOne();
                        ready.countDown();
                        if (!start.await(30,TimeUnit.SECONDS)) throw new IllegalStateException("Writer barrier timed out");
                        for (int j=0;j<CHANGES;j++) {
                            long begin = System.nanoTime();
                            int rows = update.executeUpdate();
                            times[worker*CHANGES+j] = System.nanoTime()-begin;
                            assertThat(rows).isOne();
                        }
                        return System.nanoTime();
                    }
                }));
            }
            boolean prepared = ready.await(30,TimeUnit.SECONDS);
            long begin = System.nanoTime();
            start.countDown();
            long end = begin;
            for (var task:tasks) end=Math.max(end,task.get(45,TimeUnit.SECONDS));
            assertThat(prepared).isTrue();
            System.out.printf(Locale.ROOT,
                    "V2 %s counter, %d writers x %d changes on one edition: %.0f updates/s, p50/p95 %.3f/%.3f ms%n",
                    striped ? "striped" : "direct",WRITERS,CHANGES,times.length*1e9/(end-begin),ms(times,.50),ms(times,.95));
        }
    }

    private static double ms(long[] timings, double quantile) {
        Arrays.sort(timings);
        return timings[(int)Math.ceil(timings.length*quantile)-1]/1e6;
    }
}
