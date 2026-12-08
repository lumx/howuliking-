package app.howuliking;

import java.util.concurrent.atomic.AtomicReference;

import io.micrometer.core.instrument.Gauge;
import io.micrometer.core.instrument.MeterRegistry;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.dao.DataAccessException;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

@Component
class BetaKpis {
    private static final Logger log = LoggerFactory.getLogger(BetaKpis.class);
    private static final String[] KPIS = {"new_analytics_grants", "rounds_published", "votes_submitted", "friend_links_accepted",
            "activated_as_host", "activated_as_voter", "photo_uploading", "photo_processing", "photo_retrying",
            "photo_dispatch_overdue_seconds", "push_intent_overdue_seconds", "push_delivery_overdue_seconds",
            "urgent_report_targets"};
    private final AtomicReference<long[]> snapshot = new AtomicReference<>();
    private final JdbcClient jdbc;
    private final boolean productAnalytics;
    private final boolean invitedModeration;

    BetaKpis(JdbcClient jdbc, MeterRegistry meters,
            @Value("${rating.product-analytics.enabled:false}") boolean productAnalytics,
            @Value("${rating.moderation.single-owner:false}") boolean invitedModeration) {
        this.productAnalytics = productAnalytics;
        this.invitedModeration = invitedModeration;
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
                    new_grants as (
                        select account_id from measured_accounts, recent where :enabled and changed_at >= since
                    ),
                    photo as (
                        select count(*) filter (where status = 'UPLOADING') as uploading,
                               count(*) filter (where status = 'PROCESSING') as processing,
                               count(*) filter (where retries > 0 and status = 'PROCESSING') as retrying,
                               greatest(0, extract(epoch from now() - min(next_attempt_at)))::bigint as overdue_seconds
                        from media_uploads where status in ('UPLOADING', 'PROCESSING')
                    )
                    select (select count(*) from new_grants),
                           (select count(*) from measured_rounds where :enabled and created_at >= since),
                           (select count(*) from measured_ballots where :enabled and submitted_at >= since),
                           (select count(*) from measured_friend_links where :enabled and accepted_at >= since),
                           (select count(*) from new_grants s where exists (
                               select from measured_rounds r where r.owner_id = s.account_id)),
                           (select count(*) from new_grants s where exists (select from measured_ballots b where b.voter_id = s.account_id)),
                           uploading, processing, retrying, overdue_seconds,
                           greatest(0, extract(epoch from now() - (select min(created_at) from notification_intents)))::bigint,
                           greatest(0, extract(epoch from now() - (select min(next_attempt_at) from push_deliveries)))::bigint,
                           (select count(distinct (target_type, target_id)) from reports
                            where :invitedModeration and resolved_at is null and observation_key is null
                              and category in ('SAFETY_THREAT', 'PHOTO_WITHOUT_PERMISSION'))
                    from recent cross join photo
                    """).param("enabled", productAnalytics).param("invitedModeration", invitedModeration)
                    .query((rs, row) -> {
                        var values = new long[KPIS.length];
                        for (int i = 0; i < values.length; i++) {
                            values[i] = rs.getLong(i + 1);
                        }
                        return values;
                    }).single());
        } catch (DataAccessException failure) {
            snapshot.set(null);
            log.warn("Beta KPI refresh unavailable (exception={})", failure.getClass().getSimpleName());
        }
    }
}
