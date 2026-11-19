package app.howuliking;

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
    }
}
