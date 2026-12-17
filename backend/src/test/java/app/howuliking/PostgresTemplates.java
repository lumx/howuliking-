package app.howuliking;

import java.sql.DriverManager;
import java.sql.SQLException;
import java.util.HashSet;
import java.util.Set;

import app.howuliking.migrations.RewriteDatabase;
import org.flywaydb.core.Flyway;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.testcontainers.postgresql.PostgreSQLContainer;

/** One disposable server per focused Surefire fork. Only this class can open its seed databases. */
final class PostgresTemplates {
    private static final Set<String> ready = new HashSet<>();
    private static int sequence;
    static final PostgreSQLContainer server = BetaTestImages.postgres();

    static {
        server.start();
        Runtime.getRuntime().addShutdownHook(new Thread(server::stop, "stop-test-postgres"));
    }

    private PostgresTemplates() {}

    static synchronized String fresh(boolean rewrite) throws SQLException {
        String seed = rewrite ? "seed_rewrite" : "seed_standard";
        String database = "context_" + ++sequence;
        try (var connection = DriverManager.getConnection(server.getJdbcUrl(), server.getUsername(), server.getPassword());
             var sql = connection.createStatement()) {
            // The serial JDBC loop has already closed the previous Spring context.
            // Never force-disconnect a leaked session or drop another fork's database.
            if (Boolean.getBoolean("test.jdbc.loop") && sequence > 1) {
                sql.execute("drop database context_" + (sequence - 1));
            }
            if (!ready.contains(seed)) {
                sql.execute("create database " + seed + " template template0");
                var source = new DriverManagerDataSource(url(seed), server.getUsername(), server.getPassword());
                var flyway = rewrite ? RewriteDatabase.flyway(source)
                        : Flyway.configure().schemas("howuliking").dataSource(source).load();
                flyway.migrate();
                ready.add(seed);
            }
            sql.execute("create database " + database + " template " + seed);
        }
        return url(database);
    }

    private static String url(String database) {
        return "jdbc:postgresql://" + server.getHost() + ":" + server.getMappedPort(5432) + "/" + database;
    }
}
