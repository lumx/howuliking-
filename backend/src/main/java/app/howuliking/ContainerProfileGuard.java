package app.howuliking;

import java.util.Properties;
import org.postgresql.Driver;
import org.springframework.boot.EnvironmentPostProcessor;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.context.config.ConfigDataEnvironmentPostProcessor;
import org.springframework.core.annotation.Order;
import org.springframework.core.env.ConfigurableEnvironment;

@Order(ConfigDataEnvironmentPostProcessor.ORDER + 1)
public class ContainerProfileGuard implements EnvironmentPostProcessor {
    @Override
    public void postProcessEnvironment(ConfigurableEnvironment environment, SpringApplication application) {
        if (environment.matchesProfiles("container") &&
                !environment.matchesProfiles("(dev & !prod & !local) | (prod & !dev & !local)")) {
            throw new IllegalStateException("Set SPRING_PROFILES_ACTIVE to dev or prod for the backend container.");
        }
        if (environment.getProperty("rating.moderation.pre-publish", Boolean.class, false)
                && (environment.getProperty("rating.moderation.async", Boolean.class, false)
                || environment.getProperty("rating.moderation.observe-only", Boolean.class, false)
                || environment.getProperty("rating.moderation-enforcement.enabled", Boolean.class, false)
                || environment.getProperty("rating.moderation-shadow.enabled", Boolean.class, false))) {
            throw new IllegalStateException("Pre-publication checks require exclusive ownership of upload moderation.");
        }
        if (environment.getProperty("rating.moderation.observe-only", Boolean.class, false)
                && (environment.getProperty("rating.moderation.auto-remove", Boolean.class, false)
                || environment.getProperty("rating.moderation.hold-exhausted", Boolean.class, false))) {
            throw new IllegalStateException("Observation-only moderation cannot remove flagged items or hold incomplete checks.");
        }
        if (environment.matchesProfiles("prod | (deployed & !workstation-synthetic)")) {
            requireVerifiedDatabase(environment.getProperty("spring.datasource.url"));
            String override = environment.getProperty("spring.datasource.hikari.jdbc-url");
            if (override != null) requireVerifiedDatabase(override);
        }
    }

    // Validate before the pool opens. Keep connection strings out of startup errors.
    private static void requireVerifiedDatabase(String url) {
        if (url != null && url.startsWith("jdbc:postgresql://") && url.contains("?")) {
            int modes = 0;
            for (String part : url.substring(url.indexOf('?') + 1).split("&")) {
                String key = part.split("=", 2)[0];
                if (key.equalsIgnoreCase("sslmode")) modes++;
                if (key.equalsIgnoreCase("service") || key.equalsIgnoreCase("sslfactory")
                        || key.equalsIgnoreCase("sslhostnameverifier")) throw invalidDatabase();
            }
            if (modes == 1) {
                Properties parsed = Driver.parseURL(url, new Properties());
                if (parsed != null && "verify-full".equals(parsed.getProperty("sslmode"))) return;
            }
        }
        throw invalidDatabase();
    }

    private static IllegalStateException invalidDatabase() {
        return new IllegalStateException("Hosted PostgreSQL connections require sslmode=verify-full and standard certificate verification.");
    }
}
