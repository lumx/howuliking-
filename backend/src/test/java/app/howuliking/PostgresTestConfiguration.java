package app.howuliking;

import java.sql.SQLException;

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

    @Bean(destroyMethod = "")
    @ConditionalOnProperty(name = "test.postgres.templates", havingValue = "true")
    PostgreSQLContainer sharedPostgres() {
        return PostgresTemplates.server;
    }

    @Bean
    DynamicPropertyRegistrar postgresProperties(PostgreSQLContainer postgres, Environment env) throws SQLException {
        // Spring still validates each clone. Compatible classes share the normal Spring context cache.
        String url = env.getProperty("test.postgres.templates", Boolean.class, false)
                ? PostgresTemplates.fresh(env.matchesProfiles("rewrite")) : postgres.getJdbcUrl();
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
