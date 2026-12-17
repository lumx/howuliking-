package app.howuliking;

import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.SQLException;
import java.sql.PreparedStatement;
import java.util.concurrent.TimeUnit;
import java.util.UUID;
import java.time.Duration;
import java.time.Instant;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.dao.DataAccessException;
import io.micrometer.core.instrument.MeterRegistry;
import org.springframework.jdbc.support.SqlArrayValue;

import javax.sql.DataSource;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.core.env.Environment;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.jdbc.datasource.SingleConnectionDataSource;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/** Mirror the allowlisted projection into an exclusively owned website on pinned Umami 3.5. */
@Component
@ConditionalOnProperty(name = "rating.product-analytics.export-enabled", havingValue = "true")
class ProductAnalyticsExport {
    private static final Logger log = LoggerFactory.getLogger(ProductAnalyticsExport.class);
    private final DataSource source;
    private final String url;
    private final String username;
    private final String password;
    private final UUID website;
    private final String websiteName;
    private final MeterRegistry meters;
    private Instant lastFull = Instant.MIN;
    private volatile long lastSuccess;
    private record Change(UUID audience, UUID revision) {}

    ProductAnalyticsExport(DataSource source, @Value("${rating.product-analytics.export-url}") String url,
            @Value("${rating.product-analytics.export-user}") String username,
            @Value("${rating.product-analytics.export-password}") String password,
            @Value("${rating.product-analytics.website}") UUID website, Environment environment, MeterRegistry meters) {
        this.meters = meters;
        meters.gauge("rating.analytics.export.last.success.seconds", this, exporter -> exporter.lastSuccess);
        this.source = source;
        this.url = url;
        this.username = username;
        this.password = password;
        this.website = website;
        this.websiteName = environment.matchesProfiles("local", "workstation-synthetic") ? "howuliking-product-synthetic" : "howuliking-product-beta";
    }

    @Scheduled(fixedDelayString = "${rating.product-analytics.export-delay-ms:60000}")
    void reconcile() {
        try {
            export();
        } catch (SQLException | DataAccessException | IllegalStateException failure) {
            meters.counter("rating.analytics.export.failures").increment();
            log.warn("Analytics reconciliation failed type={}", failure.getClass().getSimpleName());
        }
    }

    private void export() throws SQLException {
        try (var destination = DriverManager.getConnection(url, username, password)) {
            destination.setAutoCommit(false);
            var sql = JdbcClient.create(new SingleConnectionDataSource(destination, true));
            sql.sql("set local search_path to public,pg_catalog").update();
            sql.sql("set local statement_timeout = '30s'").update();
            // Serialize competing exporters before taking the primary snapshot, including after a restore.
            if (!sql.sql("select pg_try_advisory_xact_lock(hashtextextended(:id,0))")
                    .param("id", website.toString()).query(Boolean.class).single()) return;
            if (!sql.sql("select exists(select 1 from website where website_id=:id and name=:name and deleted_at is null)")
                    .param("id", website).param("name", websiteName).query(Boolean.class).single()) throw new IllegalStateException("Analytics website unavailable");
            // Repairs include destination restores and events aging out without another write.
            boolean full = lastFull.isBefore(Instant.now().minus(Duration.ofHours(1)));
            var primary = JdbcClient.create(source);
            var changes = primary.sql("select audience_id,revision from product_export_pending order by queued_at limit 256")
                    .query((row, i) -> new Change(row.getObject(1, UUID.class),row.getObject(2, UUID.class))).list();
            if (!full && changes.isEmpty()) {
                lastSuccess = Instant.now().getEpochSecond();
                return;
            }
            long started = System.nanoTime();
            sql.sql("""
                    create temporary table projection(event_id uuid primary key, session_id uuid, name text,
                        platform text, build text, occurred_at timestamptz) on commit drop
                    """).update();
            var audienceIds = changes.stream().map(Change::audience).toArray();
            int rows = stageSnapshot(destination, full, audienceIds);
            sql.sql("""
                    insert into session(session_id,website_id,distinct_id,created_at)
                    select session_id,:site,session_id::text,min(occurred_at) from projection group by session_id
                    on conflict(session_id) do update set created_at=excluded.created_at
                    where session.website_id=excluded.website_id and session.created_at is distinct from excluded.created_at
                    """).param("site", website).update();
            sql.sql("""
                    insert into website_event(event_id,website_id,session_id,visit_id,event_type,event_name,url_path,tag,created_at)
                    select event_id,:site,session_id,md5(session_id::text||(occurred_at at time zone 'UTC')::date)::uuid,
                        2,name,'/product',concat_ws('/',platform,build),occurred_at from projection
                    on conflict(event_id) do nothing
                    """).param("site", website).update();
            sql.sql("""
                    delete from website_event e where e.website_id=:site and (:full or e.session_id=any(:audiences)) and not exists
                        (select 1 from projection p where p.event_id=e.event_id)
                    """).param("site", website).param("full", full).param("audiences", new SqlArrayValue("uuid", audienceIds)).update();
            sql.sql("""
                    delete from session s where s.website_id=:site and (:full or s.session_id=any(:audiences)) and not exists
                        (select 1 from projection p where p.session_id=s.session_id)
                    """).param("site", website).param("full", full).param("audiences", new SqlArrayValue("uuid", audienceIds)).update();
            destination.commit();
            // ACK only after commit and only the exact revisions captured before the snapshot.
            if (!changes.isEmpty()) primary.sql("""
                    delete from product_export_pending p using unnest(:ids, :revisions) as ack(id, revision)
                    where p.audience_id=ack.id and p.revision=ack.revision
                    """)
                    .param("revisions", new SqlArrayValue("uuid", changes.stream().map(Change::revision).toArray()))
                    .param("ids", new SqlArrayValue("uuid", audienceIds)).update();
            if (full) lastFull = Instant.now();
            lastSuccess = Instant.now().getEpochSecond();
            meters.counter("rating.analytics.export.rows").increment(rows);
            meters.timer("rating.analytics.export.duration").record(Duration.ofNanos(System.nanoTime()-started));
        }
    }

    // Stream one snapshot of the events. Any revision newer than the queue read survives the ACK.
    int stageSnapshot(Connection destination, boolean full, Object[] audiences) throws SQLException {
        String mode = full ? "full" : "incremental";
        try (var write = destination.prepareStatement("insert into projection values (?,?,?,?,?,?)")) {
            int count;
            long started = System.nanoTime();
            try (var primary = source.getConnection()) {
                meters.timer("rating.analytics.export.acquire", "mode", mode).record(System.nanoTime() - started,
                        TimeUnit.NANOSECONDS);
                long acquired = System.nanoTime();
                try {
                    count = readSnapshot(primary, write, full, audiences);
                } finally {
                    meters.timer("rating.analytics.export.primary", "mode", mode).record(System.nanoTime() - acquired,
                            TimeUnit.NANOSECONDS);
                }
            }
            // Small runs release the primary before the first destination write.
            if (count > 0) write.executeBatch();
            return count;
        }
    }

    private int readSnapshot(Connection primary, PreparedStatement write, boolean full,
            Object[] audiences) throws SQLException {
        primary.setAutoCommit(false);
        int count = 0;
        try (var read = primary.prepareStatement("""
                select export_id, audience_id, name, platform, build, occurred_at from product_export
                where occurred_at > now() - interval '89 days 23 hours'
                """ + (full ? "" : " and audience_id=any(?)"))) {
            if (!full) read.setArray(1, primary.createArrayOf("uuid", audiences));
            read.setFetchSize(256);
            read.setQueryTimeout(30);
            try (var rows = read.executeQuery()) {
                while (rows.next()) {
                    if (count > 0 && count % 256 == 0) write.executeBatch();
                    for (int field = 1; field <= 6; field++) write.setObject(field, rows.getObject(field));
                    write.addBatch();
                    count++;
                }
            }
            primary.commit();
            return count;
        } catch (SQLException failure) {
            primary.rollback();
            throw failure;
        }
    }
}
