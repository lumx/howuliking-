package app.howuliking;

import java.nio.file.Path;
import java.sql.SQLException;
import java.util.List;

import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.postgresql.PostgreSQLContainer;
import org.testcontainers.utility.MountableFile;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatExceptionOfType;

@Testcontainers
class WorkstationRecoveryTest {
    @Container static final PostgreSQLContainer postgres = BetaTestImages.postgres();

    @Test
    void existingInteractionsFollowLegacyWritesAndReaderPrivileges() throws Exception {
        var source = new DriverManagerDataSource(postgres.getJdbcUrl(), postgres.getUsername(), postgres.getPassword());
        var migration = Flyway.configure().schemas("howuliking").dataSource(source);
        migration.target("81").load().migrate();
        source.setSchema("howuliking");
        try (var connection = source.getConnection(); var db = connection.createStatement()) {
            db.execute("insert into accounts(id,auth_subject) values(gen_random_uuid(),'fixture')");
            db.execute("""
                    insert into templates(owner_id,name)
                    select id, name from accounts cross join (values ('Both'),('Saved'),('Favourite')) t(name)
                    """);
            db.execute("""
                    insert into template_questions(template_id,position,prompt)
                    select id,position,prompt from templates cross join (values (1,'Second'),(0,'First')) q(position,prompt)
                    where owner_id is not null
                    """);
            db.execute("""
                    insert into data_exports(account_id,state,expires_at,download_token_hash)
                    select id,'READY',now()+interval '1 hour',repeat('a',64) from accounts
                    """);
            db.execute("insert into template_saves select owner_id,id from templates where owner_id is not null and name <> 'Favourite'");
            db.execute("insert into template_favourites select owner_id,id from templates where owner_id is not null and name <> 'Saved'");
            db.execute("insert into template_ratings select owner_id,id,4 from templates where owner_id is not null and name='Both'");
        }

        // Rehearse the deployed V81 backup on a separate database. Never migrate the source.
        var recovered = restore("application", postgres.getDatabaseName(), "recovered");
        recovered.setSchema("howuliking");
        var upgrade = Flyway.configure().schemas("howuliking").dataSource(recovered);
        upgrade.target("89").load().migrate();
        try (var connection = recovered.getConnection(); var db = connection.createStatement()) {
            db.execute("update template_ratings set stars=5");
            var current = upgrade.target("90").load();
            current.migrate();
            current.validate();
            assertThat(current.migrate().migrationsExecuted).isZero();

            String query = """
                    select count(*), count(*) filter(where saved), count(*) filter(where favourite), sum(stars)
                    from template_interactions
                    """;
            try (var rows = db.executeQuery(query)) {
                assertThat(rows.next()).isTrue();
                assertThat(rows.getInt(1)).isEqualTo(3);
                assertThat(rows.getInt(2)).isEqualTo(2);
                assertThat(rows.getInt(3)).isEqualTo(2);
                assertThat(rows.getInt(4)).isEqualTo(5);
            }

            db.execute("create role interaction_reader nologin");
            db.execute("grant usage on schema howuliking to interaction_reader");
            db.execute("""
                    grant select on template_interactions, template_saves, template_ratings, template_favourites
                    to interaction_reader
                    """);
            db.execute("set role interaction_reader");
            try (var rows = db.executeQuery(query)) {
                assertThat(rows.next()).isTrue();
                assertThat(rows.getInt(1)).isEqualTo(3);
                assertThat(rows.getInt(2)).isEqualTo(2);
                assertThat(rows.getInt(3)).isEqualTo(2);
                assertThat(rows.getInt(4)).isEqualTo(5);
            }
            db.execute("reset role");
            db.execute("revoke select on template_ratings from interaction_reader");
            db.execute("set role interaction_reader");
            assertThatExceptionOfType(SQLException.class).isThrownBy(() -> db.executeQuery(query))
                    .satisfies(error -> assertThat(error.getSQLState()).isEqualTo("42501"));
            db.execute("reset role");
            var primary = upgrade.target("latest").load();
            primary.migrate();
            primary.validate();
            assertThat(primary.migrate().migrationsExecuted).isZero();
            try (var rows = db.executeQuery(query)) {
                assertThat(rows.next()).isTrue();
                assertThat(rows.getInt(1)).isEqualTo(3);
                assertThat(rows.getInt(2)).isEqualTo(2);
                assertThat(rows.getInt(3)).isEqualTo(2);
                assertThat(rows.getInt(4)).isEqualTo(5);
            }
            try (var rows = db.executeQuery("""
                    select (select count(*) from templates where prompts=array['First','Second'] and question_count=2)=3
                        and (select count(*) from data_export_download_tokens where token_hash=repeat('a',64))=1
                        and to_regclass('template_saves') is null and to_regclass('push_subscription_versions') is null
                        and not has_table_privilege('interaction_reader','template_interactions','SELECT')
                    """)) {
                assertThat(rows.next()).isTrue();
                assertThat(rows.getBoolean(1)).isTrue();
            }
        }
    }

    @Test
    void umamiBackupKeepsConfigurationAndExcludesMeasurementRows() throws Exception {
        var measurements = List.of("website_event", "event_data", "revenue", "session", "session_data",
                "session_link", "heatmap_event", "session_replay", "session_replay_saved", "error_issue", "error_event");
        run("createdb", "-U", postgres.getUsername(), "umami");
        try (var connection = database("umami").getConnection(); var db = connection.createStatement()) {
            db.execute("create table website as select 1 as id");
            for (String table : measurements) db.execute("create table " + table + " as select 1 as id");
        }
        var restored = restore("umami", "umami", "restored_umami");
        try (var connection = restored.getConnection(); var db = connection.createStatement()) {
            try (var rows = db.executeQuery("select id from website")) {
                assertThat(rows.next()).isTrue();
                assertThat(rows.getInt(1)).isOne();
            }
            for (String table : measurements) {
                try (var rows = db.executeQuery("select id from " + table)) {
                    assertThat(rows.next()).as(table).isFalse();
                }
            }
        }
    }

    private DriverManagerDataSource restore(String mode, String original, String destination) throws Exception {
        String user = postgres.getUsername();
        String script = "/tmp/" + mode + "-backup";
        String archive = "/tmp/" + mode + ".dump";
        postgres.copyFileToContainer(MountableFile.forHostPath(Path.of("../scripts/analytics/backup").toAbsolutePath()),
                script);
        run("env", "PGUSER=" + user, "PGDATABASE=" + original,
                "sh", "-ec", "sh " + script + " " + mode + " > " + archive);
        run("createdb", "-U", user, destination);
        run("pg_restore", "-U", user, "-d", destination, "--exit-on-error", archive);
        return database(destination);
    }

    private DriverManagerDataSource database(String name) {
        return new DriverManagerDataSource("jdbc:postgresql://" + postgres.getHost() + ":"
                + postgres.getMappedPort(5432) + "/" + name, postgres.getUsername(), postgres.getPassword());
    }

    private void run(String... command) throws Exception {
        assertThat(postgres.execInContainer(command).getExitCode()).as(command[0]).isZero();
    }
}
