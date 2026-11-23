package app.howuliking;

import java.util.concurrent.atomic.AtomicReference;

import io.micrometer.core.instrument.Gauge;
import io.micrometer.core.instrument.MeterRegistry;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.dao.DataAccessException;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

@Component
class BetaKpis {
    private static final Logger log = LoggerFactory.getLogger(BetaKpis.class);
    private static final String[] KPIS = {"signups", "rounds_published", "votes_submitted", "friend_links_accepted",
            "activated_as_host", "activated_as_voter", "photo_uploading", "photo_processing", "photo_retrying",
            "photo_dispatch_overdue_seconds", "push_intent_overdue_seconds", "push_delivery_overdue_seconds"};
    private final AtomicReference<long[]> snapshot = new AtomicReference<>();
    private final JdbcClient jdbc;

    BetaKpis(JdbcClient jdbc, MeterRegistry meters) {
        this.jdbc = jdbc;
        for (int index = 0; index < KPIS.length; index++) {
            int position = index;
            Gauge.builder("rating.beta.kpi", snapshot, source -> {
                long[] values = source.get();
                return values == null ? Double.NaN : values[position];
            }).tag("name", KPIS[index]).register(meters);
        }
        Gauge.builder("rating.beta.kpi.available", snapshot, value -> value.get() == null ? 0 : 1).register(meters);
    }

    @Scheduled(fixedDelay = 60_000, initialDelay = 10_000)
    void refresh() {
        try {
            snapshot.set(jdbc.sql("""
                    with recent as (select now() - interval '24 hours' as since),
                    signups as (
                        select id from accounts, recent where created_at >= since and deleted_at is null
                    ),
                    photo as (
                        select count(*) filter (where status = 'UPLOADING') as uploading,
                               count(*) filter (where status = 'PROCESSING') as processing,
                               count(*) filter (where retries > 0 and status = 'PROCESSING') as retrying,
                               greatest(0, extract(epoch from now() - min(next_attempt_at)))::bigint as overdue_seconds
                        from media_uploads where status in ('UPLOADING', 'PROCESSING')
                    )
                    select (select count(*) from signups),
                           (select count(*) from rounds where created_at >= since and status <> 'DELETED'),
                           (select count(*) from ballots where submitted_at >= since),
                           (select count(*) from friend_links where accepted_at >= since),
                           (select count(*) from signups s where exists (
                               select from rounds r where r.owner_id = s.id and r.status <> 'DELETED')),
                           (select count(*) from signups s where exists (select from ballots b where b.voter_id = s.id)),
                           uploading, processing, retrying, overdue_seconds,
                           greatest(0, extract(epoch from now() - (select min(created_at) from notification_intents)))::bigint,
                           greatest(0, extract(epoch from now() - (select min(next_attempt_at) from push_deliveries)))::bigint
                    from recent cross join photo
                    """).query((rs, row) -> new long[] {rs.getLong(1), rs.getLong(2), rs.getLong(3), rs.getLong(4),
                            rs.getLong(5), rs.getLong(6), rs.getLong(7), rs.getLong(8), rs.getLong(9), rs.getLong(10), rs.getLong(11), rs.getLong(12)}).single());
        } catch (DataAccessException failure) {
            snapshot.set(null);
            log.warn("Beta KPI refresh unavailable (exception={})", failure.getClass().getSimpleName());
        }
    }
}
