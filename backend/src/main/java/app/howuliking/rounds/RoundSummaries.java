package app.howuliking.rounds;

import java.util.ArrayList;
import java.util.UUID;

import app.howuliking.activity.ActivityWriter;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.jdbc.support.SqlArrayValue;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

@Component
public class RoundSummaries {
    private final JdbcClient jdbc;
    private final ActivityWriter activity;
    private final int batchSize;

    RoundSummaries(JdbcClient jdbc, ActivityWriter activity,
            @Value("${rating.round-summary-batch-size:24}") int batchSize) {
        if (batchSize < 1 || batchSize > 64) throw new IllegalArgumentException("Round summary batch must be between 1 and 64.");
        this.jdbc = jdbc;
        this.activity = activity;
        this.batchSize = batchSize;
    }

    public void refresh(UUID id) {
        jdbc.sql("select 1 from refresh_round_summary(:id)").param("id", id).query(Integer.class).single();
    }

    public void refreshAll(UUID[] ids) {
        if (ids.length == 0) return;
        jdbc.sql("select 1 from refresh_round_summaries(:rounds::uuid[])")
                .param("rounds", new SqlArrayValue("uuid", ids)).query(Integer.class).single();
    }

    @Scheduled(fixedDelayString = "${rating.round-summary-poll-ms:200}",
            initialDelayString = "${rating.round-summary-poll-ms:200}")
    @Transactional
    public void refreshPending() {
        var rounds = jdbc.sql("""
                with oldest as (
                    select id, round_id from round_summary_work order by id limit 512
                ), candidates as (
                    select round_id, min(id) first_id from oldest group by round_id
                )
                select r.id
                from candidates c join rounds r on r.id = c.round_id join accounts a on a.id = r.owner_id
                order by c.first_id
                limit :batchSize
                for no key update of r skip locked for share of a skip locked
                """).param("batchSize", batchSize).query(UUID.class).list();
        if (rounds.isEmpty()) return;
        var ids = rounds.toArray(UUID[]::new);
        // Drain before recomputing. A later enqueue still has a durable work item.
        jdbc.sql("delete from round_summary_work where round_id = any(:rounds::uuid[])")
                .param("rounds", new SqlArrayValue("uuid", ids)).update();
        refreshAll(ids);

        var first = new ArrayList<ActivityWriter.Target>();
        var complete = new ArrayList<ActivityWriter.Target>();
        jdbc.sql("""
                select r.owner_id, r.id, s.voted_count, s.invited_count,
                    exists(select 1 from activity_items a
                        where a.user_id=r.owner_id and a.entity_id=r.id and a.kind='ALL_VOTES_IN') as completed_before
                from rounds r join round_summaries s on s.round_id = r.id
                where r.id = any(:rounds::uuid[]) and r.status <> 'DELETED' and s.voted_count > 0
                order by r.owner_id, r.id
                """).param("rounds", new SqlArrayValue("uuid", ids)).query(rows -> {
                    while (rows.next()) {
                        var target = new ActivityWriter.Target(rows.getObject("owner_id", UUID.class),
                                rows.getObject("id", UUID.class));
                        int voted = rows.getInt("voted_count");
                        int invited = rows.getInt("invited_count");
                        // A single-voter round may already have completed before its audience grew.
                        if (!rows.getBoolean("completed_before") && (voted != 1 || invited != 1)) first.add(target);
                        if (voted == invited) complete.add(target);
                    }
                    return true;
                });
        activity.addBatch("FIRST_BALLOT", first);
        activity.addBatch("ALL_VOTES_IN", complete);
    }
}
