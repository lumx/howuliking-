package app.howuliking;

import java.sql.SQLException;

import org.springframework.beans.factory.ObjectProvider;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.core.env.Environment;
import org.springframework.test.context.DynamicPropertyRegistrar;
import org.testcontainers.postgresql.PostgreSQLContainer;

@TestConfiguration(proxyBeanMethods = false)
public class PostgresTestConfiguration {
    @Bean(initMethod = "start", destroyMethod = "stop")
    @ConditionalOnProperty(name = "test.postgres.templates", havingValue = "false", matchIfMissing = true)
    PostgreSQLContainer postgres() {
        return BetaTestImages.postgres();
    }

    @Bean
    DynamicPropertyRegistrar postgresProperties(ObjectProvider<PostgreSQLContainer> standalone, Environment env)
            throws SQLException {
        // Never inject the seed server into a test: its default database is not a clone.
        var dedicated = standalone.getIfAvailable();
        var postgres = dedicated != null ? dedicated : PostgresTemplates.server;
        String url = dedicated != null ? postgres.getJdbcUrl() : PostgresTemplates.fresh(env.matchesProfiles("rewrite"));
        return properties -> {
            properties.add("spring.datasource.url", () -> url);
            properties.add("spring.datasource.username", postgres::getUsername);
            properties.add("spring.datasource.password", postgres::getPassword);
            properties.add("spring.flyway.url", () -> url);
            properties.add("spring.flyway.user", postgres::getUsername);
            properties.add("spring.flyway.password", postgres::getPassword);
        };
    }
}
