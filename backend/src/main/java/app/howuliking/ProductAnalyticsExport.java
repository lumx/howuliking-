package app.howuliking;

import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.SQLException;
import java.util.UUID;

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
    private final DataSource source;
    private final String url;
    private final String username;
    private final String password;
    private final UUID website;
    private final String websiteName;

    ProductAnalyticsExport(DataSource source, @Value("${rating.product-analytics.export-url}") String url,
            @Value("${rating.product-analytics.export-user}") String username,
            @Value("${rating.product-analytics.export-password}") String password,
            @Value("${rating.product-analytics.website}") UUID website, Environment environment) {
        this.source = source;
        this.url = url;
        this.username = username;
        this.password = password;
        this.website = website;
        this.websiteName = environment.matchesProfiles("local") ? "howuliking-product-synthetic" : "howuliking-product-beta";
    }

    @Scheduled(fixedDelayString = "${rating.product-analytics.export-delay-ms:60000}")
    void reconcile() throws SQLException {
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
            sql.sql("""
                    create temporary table projection(event_id uuid primary key, session_id uuid, name text,
                        platform text, build text, occurred_at timestamptz) on commit drop
                    """).update();
            stageSnapshot(destination);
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
                    delete from website_event e where e.website_id=:site and not exists
                        (select 1 from projection p where p.event_id=e.event_id)
                    """).param("site", website).update();
            sql.sql("""
                    delete from session s where s.website_id=:site and not exists
                        (select 1 from projection p where p.session_id=s.session_id)
                    """).param("site", website).update();
            destination.commit();
        }
    }

    // One primary snapshot per reconciliation. Keep the JDBC cursor and destination batch bounded.
    private void stageSnapshot(Connection destination) throws SQLException {
        try (var primary = source.getConnection()) {
            primary.setAutoCommit(false);
            try (var read = primary.prepareStatement("""
                    select export_id, audience_id, name, platform, build, occurred_at from product_export
                    where occurred_at > now() - interval '89 days 23 hours'
                    """);
                 var write = destination.prepareStatement("insert into projection values (?,?,?,?,?,?)")) {
                read.setFetchSize(256);
                read.setQueryTimeout(30);
                try (var rows = read.executeQuery()) {
                    int pending = 0;
                    while (rows.next()) {
                        for (int field = 1; field <= 6; field++) {
                            write.setObject(field, rows.getObject(field));
                        }
                        write.addBatch();
                        if (++pending == 256) {
                            write.executeBatch();
                            pending = 0;
                        }
                    }
                    if (pending > 0) write.executeBatch();
                }
                primary.commit();
            } catch (SQLException failure) {
                primary.rollback();
                throw failure;
            }
        }
    }
}
