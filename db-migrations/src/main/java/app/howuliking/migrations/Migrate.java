package app.howuliking.migrations;

import org.flywaydb.core.Flyway;

public final class Migrate {
    public static void main(String[] args) {
        Flyway.configure()
                .dataSource(required("RATING_MIGRATION_JDBC_URL"), required("RATING_MIGRATION_USER"),
                        required("RATING_MIGRATION_PASSWORD"))
                .schemas(System.getenv().getOrDefault("RATING_DB_SCHEMA", "howuliking"))
                .load().migrate();
    }

    private static String required(String name) {
        String value = System.getenv(name);
        if (value == null || value.isBlank()) throw new IllegalArgumentException("Missing " + name);
        return value;
    }
}
