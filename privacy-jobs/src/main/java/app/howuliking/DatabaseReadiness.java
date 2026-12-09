package app.howuliking;

import java.time.Clock;

import org.springframework.boot.health.contributor.Health;
import org.springframework.boot.health.contributor.HealthIndicator;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.dao.DataAccessException;
import org.springframework.jdbc.core.simple.JdbcClient;

@Configuration(proxyBeanMethods = false)
class DatabaseReadiness {
    @Bean
    Clock clock() {
        return Clock.systemUTC();
    }

    @Bean
    HealthIndicator dbHealthIndicator(JdbcClient jdbc) {
        return () -> {
            try {
                boolean primary = jdbc.sql("select not pg_is_in_recovery()").query(Boolean.class).single();
                return primary ? Health.up().build() : Health.down().build();
            } catch (DataAccessException unavailable) {
                return Health.down().build();
            }
        };
    }
}
