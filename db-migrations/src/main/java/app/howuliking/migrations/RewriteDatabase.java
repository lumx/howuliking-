package app.howuliking.migrations;

import javax.sql.DataSource;

import org.flywaydb.core.Flyway;

/** A separate history in a disposable database. Never baseline an existing installation. */
public final class RewriteDatabase {
    private RewriteDatabase() {}

    public static Flyway flyway(DataSource source) {
        return Flyway.configure().dataSource(source).schemas("howuliking_v2")
                .locations("classpath:db/migration", "classpath:db/rewrite")
                .cleanDisabled(true).load();
    }
}
