package app.howuliking;

import app.howuliking.media.ModerationMode;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Primary;
import org.springframework.core.env.Environment;
import org.springframework.scheduling.annotation.EnableScheduling;
import org.springframework.scheduling.concurrent.ThreadPoolTaskScheduler;

@SpringBootApplication
@EnableScheduling
@EnableConfigurationProperties(OutboundTimeouts.class)
public class HowULikingApplication {
    public static void main(String[] args) {
        if (args.length > 0 && args[0].equals("moderation-worker")) {
            new org.springframework.boot.builder.SpringApplicationBuilder(
                    app.howuliking.media.ReviewWorkerConfiguration.class)
                    .profiles("moderation-worker")
                    .run(args);
        } else {
            SpringApplication.run(HowULikingApplication.class, args);
        }
    }

    @Bean
    ModerationMode moderationMode(Environment environment) {
        return ModerationMode.from(environment);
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
}
