package app.howuliking;

import app.howuliking.migrations.RewriteDatabase;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.jdbc.datasource.SingleConnectionDataSource;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.postgresql.PostgreSQLContainer;

import static org.assertj.core.api.Assertions.assertThat;

/** Identical domain writes in two separate synthetic databases, including trigger side effects. */
@Testcontainers
class RewriteFootprintTest {
    @Container static final PostgreSQLContainer postgres = BetaTestImages.postgres();

    @Test
    void comparePhysicalWritesForTheSameLogicalData() throws Exception {
        var rewrite = new DriverManagerDataSource(postgres.getJdbcUrl(), postgres.getUsername(), postgres.getPassword());
        new JdbcTemplate(rewrite).execute("create database baseline");
        var baseline = new DriverManagerDataSource("jdbc:postgresql://" + postgres.getHost() + ":"
                + postgres.getMappedPort(5432) + "/baseline", postgres.getUsername(), postgres.getPassword());
        Flyway.configure().schemas("howuliking").dataSource(baseline).target("90").load().migrate();
        RewriteDatabase.flyway(rewrite).migrate();
        long before = measure(baseline, false);
        long after = measure(rewrite, true);
        assertThat(after).isLessThan(before);
    }

    private static long measure(DriverManagerDataSource source, boolean rewrite) throws Exception {
        source.setSchema(rewrite ? "howuliking_v2" : "howuliking");
        try (var connection = source.getConnection()) {
            var db = new JdbcTemplate(new SingleConnectionDataSource(connection, true));
            long initial = size(db);
            String start = db.queryForObject("select pg_current_wal_insert_lsn()::text", String.class);
            connection.setAutoCommit(false);
            db.execute("""
                    insert into accounts(id,auth_subject)
                    select md5('account'||n)::uuid,'fixture-'||n from generate_series(1,1001) n
                    """);
            String templates = """
                    insert into templates(id,owner_id,name%s)
                    select md5('template'||n)::uuid,md5('account'||n)::uuid,'Edition '||n%s
                    from generate_series(1,1000) n
                    """;
            db.execute(templates.formatted(rewrite ? ",prompts" : "",
                    rewrite ? ",array['Prompt 0','Prompt 1','Prompt 2','Prompt 3','Prompt 4']" : ""));
            String receipts = """
                    select md5('account1001')::uuid,id%s from templates where owner_id is not null
                    """;
            if (rewrite) {
                db.execute("insert into template_interactions(account_id,template_id,saved,favourite,stars) "
                        + receipts.formatted(",true,true,4"));
            } else {
                db.execute("""
                        insert into template_questions(template_id,position,prompt)
                        select id,n,'Prompt '||n from templates cross join generate_series(0,4) n where owner_id is not null
                        """);
                db.execute("insert into template_saves " + receipts.formatted(""));
                db.execute("insert into template_favourites " + receipts.formatted(""));
                db.execute("insert into template_ratings " + receipts.formatted(",4"));
            }
            long rows = db.queryForObject("""
                    select sum(n_tup_ins+n_tup_upd+n_tup_del) from pg_stat_xact_user_tables
                    where schemaname=current_schema()
                    """, Long.class);
            connection.commit();
            long wal = db.queryForObject("select pg_wal_lsn_diff(pg_current_wal_insert_lsn(),?::pg_lsn)::bigint",
                    Long.class,start);
            assertThat(db.queryForObject("""
                    select count(*) from templates t join template_interactions i on i.template_id=t.id
                    where i.saved and i.favourite and i.stars=4 and t.question_count=5 and
                        array(select q.prompt::text from template_questions q where q.template_id=t.id order by position)
                        = array['Prompt 0','Prompt 1','Prompt 2','Prompt 3','Prompt 4']
                    """,Integer.class)).isEqualTo(1000);
            System.out.printf("Footprint rewrite=%s rows_written=%d growth_bytes=%d wal_bytes=%d%n",
                    rewrite, rows, size(db)-initial, wal);
            return rows;
        }
    }

    private static long size(JdbcTemplate db) {
        return db.queryForObject("""
                select sum(pg_total_relation_size(oid)) from pg_class
                where relnamespace=current_schema()::regnamespace and relkind in ('r','m')
                """, Long.class);
    }
}
