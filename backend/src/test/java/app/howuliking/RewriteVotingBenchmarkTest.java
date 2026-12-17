package app.howuliking;

import java.sql.Connection;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Locale;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import app.howuliking.migrations.RewriteDatabase;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.jdbc.datasource.SingleConnectionDataSource;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.postgresql.PostgreSQLContainer;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Database comparison only. All variants write five scores and read a receipt before commit.
 * No HTTP, authorization, Activity fanout or notification work. Async receipts can lag until
 * the next burst boundary. Timings are observations, never pass/fail thresholds.
 */
@Testcontainers
class RewriteVotingBenchmarkTest {
    @Container static final PostgreSQLContainer postgres = BetaTestImages.postgres();
    private enum Mode { SYNC, ASYNC_BATCH, ON_DEMAND }
    private static final int WRITERS = 4;
    private static final int BURST = 20;
    private static final int VOTES = 100;
    private static final int ROUNDS = 5;
    private static final int QUESTIONS = 5;

    private record Summary(int invited, int votes, int scores, int total, List<Integer> questions) {}
    private final DriverManagerDataSource source = new DriverManagerDataSource();

    @Test
    void compareSummaryStrategiesOnConcentratedBallots() throws Exception {
        source.setUrl(postgres.getJdbcUrl());
        source.setUsername(postgres.getUsername());
        source.setPassword(postgres.getPassword());
        RewriteDatabase.flyway(source).migrate();
        source.setSchema("howuliking_v2");
        try (var connection = source.getConnection()) {
            var db = client(connection);
            var modes = Mode.values();
            // Warm all paths, then rotate execution order to distribute cache and checkpoint effects.
            for (int trial = 0; trial <= modes.length; trial++) {
                for (int i = 0; i < modes.length; i++) {
                    run(connection, db, modes[(trial + i) % modes.length], trial);
                }
            }
        }
    }

    private void run(Connection connection, JdbcTemplate db, Mode mode, int trial) throws Exception {
        seed(db, mode);
        String start = db.queryForObject("select pg_current_wal_insert_lsn()::text", String.class);
        long[] writes = new long[VOTES];
        long[] reads = new long[VOTES];
        long drainNs = 0;
        try (var workers = Executors.newFixedThreadPool(WRITERS)) {
            for (int burst = 0; burst < VOTES; burst += BURST) {
                var tasks = new ArrayList<Callable<Void>>();
                var ready = new CyclicBarrier(WRITERS);
                for (int worker = 0; worker < WRITERS; worker++) {
                    int first = burst + worker;
                    int end = burst + BURST;
                    tasks.add(() -> {
                        try (var writer = source.getConnection()) {
                            writer.setAutoCommit(false);
                            var sql = client(writer);
                            ready.await(10, TimeUnit.SECONDS);
                            for (int n = first; n < end; n += WRITERS) {
                                long before = System.nanoTime();
                                vote(sql, mode, n);
                                writer.commit();
                                writes[n] = System.nanoTime() - before;
                            }
                        }
                        return null;
                    });
                }
                for (var result : workers.invokeAll(tasks, 30, TimeUnit.SECONDS)) result.get();
                if (mode == Mode.ASYNC_BATCH) {
                    long before = System.nanoTime();
                    connection.setAutoCommit(false);
                    // At most five dirty rounds, below the production batch limit of 24.
                    var ids = db.queryForList("""
                            select id from rounds where id in (select round_id from round_summary_work)
                            order by id limit 24 for no key update skip locked
                            """, UUID.class);
                    var batch = connection.createArrayOf("uuid", ids.toArray());
                    try {
                        db.update("delete from round_summary_work where round_id=any(?)", batch);
                        db.queryForObject("select 1 from refresh_round_summaries(?)", Integer.class, batch);
                        connection.commit();
                    } catch (Exception failure) {
                        connection.rollback();
                        throw failure;
                    } finally {
                        batch.free();
                        connection.setAutoCommit(true);
                    }
                    drainNs += System.nanoTime() - before;
                }
            }
        }
        long wal = db.queryForObject("select pg_wal_lsn_diff(pg_current_wal_insert_lsn(), ?::pg_lsn)::bigint",
                Long.class, start);
        assertThat(db.queryForObject("select count(*) from round_summary_work", Integer.class)).isZero();
        for (int n = 0; n < VOTES; n++) {
            int round = round(n);
            long before = System.nanoTime();
            var summary = read(db, mode, id(1000 + round));
            reads[n] = System.nanoTime() - before;
            assertThat(summary).as("%s round %d", mode, round).isEqualTo(expected(round));
        }
        if (trial > 0) {
            System.out.printf(Locale.ROOT, "Voting benchmark trial=%d mode=%s writers=%d ballots=%d hot=80%% "
                            + "vote_ms_p50=%.3f vote_ms_p95=%.3f read_ms_p50=%.3f read_ms_p95=%.3f "
                            + "drain_ms_total=%.3f wal_bytes=%d%n",
                    trial, mode, WRITERS, VOTES, percentile(writes, 50), percentile(writes, 95),
                    percentile(reads, 50), percentile(reads, 95), drainNs / 1e6, wal);
        }
    }

    private static void vote(JdbcTemplate db, Mode mode, int n) {
        UUID round = id(1000 + round(n));
        // Synchronous rebuilds require serialization before insertion to avoid stale overwrites.
        String lock = mode == Mode.SYNC ? "for no key update" : "for share";
        db.queryForObject("select id from rounds where id=? " + lock, UUID.class, round);
        String enqueue = mode == Mode.ASYNC_BATCH
                ? ", queued as (insert into round_summary_work(round_id) select round_id from submitted)" : "";
        db.update("""
                with submitted as (
                    insert into ballots(round_id, voter_id) values (?, ?) returning id, round_id
                )
                """ + enqueue + """
                insert into ballot_scores(round_id, ballot_id, question_id, score)
                select b.round_id, b.id, q.id, (? + q.position) % 6
                from submitted b join round_questions q on q.round_id=b.round_id
                """, round, id(n + 1), n);
        if (mode == Mode.SYNC) db.queryForObject("select 1 from refresh_round_summary(?)", Integer.class, round);
        read(db, mode, round);
    }

    private static Summary read(JdbcTemplate db, Mode mode, UUID round) {
        String sql = mode == Mode.ON_DEMAND
                ? "select * from compute_round_summary(?)" : "select * from round_summaries where round_id=?";
        return db.queryForObject(sql, (rs, i) -> new Summary(rs.getInt("invited_count"), rs.getInt("voted_count"),
                rs.getInt("score_count"), rs.getInt("score_total"),
                Arrays.asList((Integer[]) rs.getArray("question_totals").getArray())), round);
    }

    private static void seed(JdbcTemplate db, Mode mode) {
        db.execute("truncate accounts cascade");
        db.update("""
                insert into accounts(id, auth_subject)
                select lpad(to_hex(n),32,'0')::uuid, 'synthetic-' || n from generate_series(0,?) n
                """, VOTES);
        for (int i = 0; i < ROUNDS; i++) {
            UUID round = id(1000 + i);
            db.update("insert into rounds(id,owner_id,title,closes_at) values (?,?,'Fixture',now()+interval '1 day')",
                    round, id(0));
            db.update("""
                    insert into round_questions(round_id,position,prompt)
                    select ?, n, 'Question ' || n from generate_series(0,?) n
                    """, round, QUESTIONS - 1);
        }
        var invitations = new ArrayList<Object[]>();
        for (int n = 0; n < VOTES; n++) invitations.add(new Object[]{id(1000 + round(n)), id(n + 1)});
        db.batchUpdate("insert into round_recipients(round_id,user_id) values (?,?)", invitations);
        if (mode != Mode.ON_DEMAND) {
            db.queryForObject("select 1 from refresh_round_summaries(array(select id from rounds))", Integer.class);
        }
    }

    private static Summary expected(int round) {
        int votes = 0;
        int[] totals = new int[QUESTIONS];
        for (int n = 0; n < VOTES; n++) {
            if (round(n) != round) continue;
            votes++;
            for (int q = 0; q < QUESTIONS; q++) totals[q] += (n + q) % 6;
        }
        return new Summary(votes, votes, votes * QUESTIONS, Arrays.stream(totals).sum(),
                Arrays.stream(totals).boxed().toList());
    }

    private static int round(int n) { return n % 5 == 0 ? 1 + (n / 5) % (ROUNDS - 1) : 0; }
    private static UUID id(int n) { return new UUID(0, n); }
    private static JdbcTemplate client(Connection connection) {
        return new JdbcTemplate(new SingleConnectionDataSource(connection, true));
    }
    private static double percentile(long[] samples, int percent) {
        Arrays.sort(samples);
        return samples[(samples.length * percent + 99) / 100 - 1] / 1e6;
    }
}
