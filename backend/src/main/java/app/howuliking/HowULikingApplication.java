package app.howuliking;

import java.time.Clock;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.boot.health.contributor.Health;
import org.springframework.boot.health.contributor.HealthIndicator;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Primary;
import org.springframework.dao.DataAccessException;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.scheduling.annotation.EnableScheduling;
import org.springframework.scheduling.concurrent.ThreadPoolTaskScheduler;

@SpringBootApplication
@EnableScheduling
@EnableConfigurationProperties(OutboundTimeouts.class)
public class HowULikingApplication {
    public static void main(String[] args) {
        SpringApplication.run(HowULikingApplication.class, args);
    }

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

    @Bean
    @Primary
    ThreadPoolTaskScheduler taskScheduler() {
        var scheduler = new ThreadPoolTaskScheduler();
        // Slow storage and identity cleanup jobs must leave a thread for database-only jobs.
        scheduler.setPoolSize(4);
        scheduler.setThreadNamePrefix("rating-scheduler-");
        return scheduler;
    }

    @Bean
    ThreadPoolTaskScheduler dataExportScheduler() {
        var scheduler = new ThreadPoolTaskScheduler();
        scheduler.setPoolSize(1);
        scheduler.setThreadNamePrefix("data-export-");
        scheduler.setThreadPriority(Thread.MIN_PRIORITY);
        return scheduler;
    }
}
