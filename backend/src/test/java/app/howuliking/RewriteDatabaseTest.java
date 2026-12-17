package app.howuliking;

import java.nio.charset.StandardCharsets;

import app.howuliking.migrations.RewriteDatabase;
import org.flywaydb.core.api.FlywayException;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.postgresql.PostgreSQLContainer;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

@Testcontainers
class RewriteDatabaseTest {
    @Container static final PostgreSQLContainer postgres = BetaTestImages.postgres();

    @Test
    void refusesExistingBetaAndMigratesFreshSchemaExactlyOnce() throws Exception {
        var source = new DriverManagerDataSource(postgres.getJdbcUrl(), postgres.getUsername(), postgres.getPassword());
        var jdbc = JdbcClient.create(source);
        jdbc.sql("create schema howuliking").update();
        var flyway = RewriteDatabase.flyway(source);
        assertThatThrownBy(flyway::migrate).isInstanceOf(FlywayException.class)
                .hasStackTraceContaining("Rewrite requires a separate database");
        assertThat(jdbc.sql("select to_regclass('howuliking_v2.accounts') is null").query(Boolean.class).single()).isTrue();
        jdbc.sql("drop schema howuliking").update();
        flyway.migrate();
        flyway.validate();
        assertThat(flyway.migrate().migrationsExecuted).isZero();
        source.setSchema("howuliking_v2");
        var tables = jdbc.sql("""
                select tablename from pg_tables where schemaname=current_schema() and tablename <> 'flyway_schema_history'
                """).query(String.class).list();
        assertThat(tables).hasSize(60).contains("template_interactions", "round_summary_work")
                .doesNotContain("media_upload_buckets","push_subscription_versions","template_questions",
                        "template_saves","template_ratings","template_favourites");
        assertThat(jdbc.sql("select viewname from pg_views where schemaname=current_schema()")
                .query(String.class).list()).doesNotContain("template_saves","template_ratings","template_favourites");
        assertThat(jdbc.sql("""
                select column_name from information_schema.columns where table_schema=current_schema()
                and (table_name='accounts' and column_name='avatar_url' or table_name='rounds' and column_name='photo_key')
                """).query(String.class).list()).isEmpty();
        assertThat(jdbc.sql("""
                select tgname from pg_trigger where not tgisinternal and tgrelid in
                    (select oid from pg_class where relnamespace=current_schema()::regnamespace)
                """).query(String.class).list()).doesNotContain("account_push_settings", "device_push_settings",
                        "preferences_push_settings", "diagnostics_push_settings", "fill_score_round");
        var indexes = jdbc.sql("select indexname from pg_indexes where schemaname=current_schema()").query(String.class).list();
        assertThat(indexes).contains("reports_submission_nonnull","reports_observation_nonnull")
                .doesNotContain("reports_submission","reports_observation_key_key");
        try (var connection = source.getConnection();
                var statement = connection.createStatement();
                var grants = getClass().getResourceAsStream("/grants/rewrite.sql")) {
            for (String role : new String[]{"rewrite_api","rewrite_sender","rewrite_moderation"}) {
                statement.execute("create role " + role + " nologin");
            }
            statement.execute(new String(grants.readAllBytes(), StandardCharsets.UTF_8));
            statement.execute("set role rewrite_api");
            statement.execute("insert into accounts(id,auth_subject) values(gen_random_uuid(),'fixture')");
            statement.execute("""
                    insert into template_interactions(account_id,template_id,saved,stars)
                    select a.id,t.id,true,4 from accounts a cross join templates t limit 1
                    """);
            statement.execute("select id from moderation_visible_templates limit 1 for share");
            statement.execute("delete from template_interactions");
            statement.execute("reset role");
        }
        assertThat(jdbc.sql("""
                select has_table_privilege('rewrite_api','template_interactions','DELETE')
                    and not has_table_privilege('rewrite_api','flyway_schema_history','UPDATE')
                    and not has_table_privilege('rewrite_api','product_export','SELECT')
                    and has_table_privilege('rewrite_moderation','template_questions','SELECT')
                    and not has_table_privilege('rewrite_moderation','template_interactions','SELECT')
                    and has_table_privilege('rewrite_sender','notification_preferences','SELECT')
                    and not has_column_privilege('rewrite_sender','accounts','email','SELECT')
                    and not has_table_privilege('rewrite_sender','data_export_download_tokens','SELECT')
                """).query(Boolean.class).single()).isTrue();
        System.out.printf("Rewrite catalog: %d application tables, %d indexes%n",tables.size(),indexes.size());
    }
}
