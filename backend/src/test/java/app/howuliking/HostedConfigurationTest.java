package app.howuliking;

import org.junit.jupiter.api.Test;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.env.YamlPropertySourceLoader;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;
import org.springframework.core.io.ClassPathResource;
import org.springframework.mock.env.MockEnvironment;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;

class HostedConfigurationTest {
    private final ApplicationContextRunner context = new ApplicationContextRunner()
            .withUserConfiguration(HostedConfiguration.class)
            .withPropertyValues(
                    "rating.public-url=https://api.example.test",
                    "rating.auth-admin-url=https://auth-admin.example.test",
                    "rating.auth-admin-token=synthetic-admin-token",
                    "rating.support-email=support@example.test",
                    "spring.security.oauth2.resourceserver.jwt.issuer-uri=https://auth.example.test/auth/v1",
                    "spring.security.oauth2.resourceserver.jwt.jwk-set-uri=https://auth.example.test/auth/v1/.well-known/jwks.json");

    @Test
    void reservedContactDomainsCannotBecomePublicMailLinks() {
        for (String placeholder : new String[]{"", "test@beta.TEST", "a@invalid", "a@anything.example.org",
                "a@company.localhost", "a@example.net", "user@anything.example"}) {
            assertThat(LinkPages.publicMailbox(placeholder)).isFalse();
        }
        assertThat(LinkPages.publicMailbox("privacy+requests@howuliking.org")).isTrue();
    }

    @Test
    void publicPagesRequireConfiguredContactAndNotice() {
        var pending = new LinkPages("", "help@example.test", "", "howuliking", "", "", "how u liking?", "");
        for (var page : new org.springframework.web.servlet.ModelAndView[]{
                pending.support(), pending.privacy(), pending.deleteAccount()}) {
            assertThat(page.getModel().get("action")).isNull();
            assertThat(page.getModel().get("description").toString()).contains("TODO");
        }
        assertThat(pending.privacy().getModel()).containsEntry("privacyReady", false);
        var ready = new LinkPages("", "help@howuliking.org", "", "howuliking", "", "", "Operator", "Reviewed details");
        assertThat(ready.privacy().getModel()).containsEntry("privacyReady", true);
        assertThat(ready.support().getModel()).containsEntry("action", "mailto:help@howuliking.org");
        assertThat(ready.deleteAccount().getModel().get("action").toString()).startsWith("mailto:help@howuliking.org?");
        var incomplete = new LinkPages("", "help@howuliking.org", "", "howuliking", "", "", "Operator", "TODO");
        assertThat(incomplete.privacy().getModel()).containsEntry("privacyReady", false);
    }

    @Test
    void deployedProfileLoadsConsoleAndOptionalFileLoggingTogether() throws Exception {
        var profile = new YamlPropertySourceLoader().load("deployed",
                new ClassPathResource("application-deployed.yaml"));
        assertThat(profile).hasSize(1);
        assertThat(profile.getFirst().getProperty("logging.structured.format.console")).isEqualTo("logstash");
        assertThat(profile.getFirst().getProperty("logging.file.name")).isEqualTo("${RATING_LOG_FILE:}");
        assertThat(profile.getFirst().getProperty("logging.structured.format.file"))
                .isEqualTo("${RATING_LOG_FILE_FORMAT:}");
    }

    @Test
    void hostedProfilesAcceptHttpsAndRejectPlaintextOnEveryEndpoint() {
        for (String profile : new String[]{"dev", "prod"}) {
            active("container", profile, "deployed").run(result -> assertThat(result).hasNotFailed());
            for (String property : new String[]{"rating.public-url", "rating.auth-admin-url",
                    "spring.security.oauth2.resourceserver.jwt.issuer-uri",
                    "spring.security.oauth2.resourceserver.jwt.jwk-set-uri"}) {
                active("container", profile, "deployed").withPropertyValues(property + "=http://example.test")
                        .run(result -> assertThat(result).hasFailed());
            }
            active("container", profile, "deployed").withPropertyValues("rating.auth-admin-token=")
                    .run(result -> assertThat(result).hasFailed());
            active("container", profile, "deployed").withPropertyValues("rating.support-email=")
                    .run(result -> assertThat(result).hasFailed());
        }
    }

    @Test
    void containerRequiresExactlyOneHostedProfileAndLocalStillAllowsHttp() {
        var guard = new ContainerProfileGuard();
        var application = new SpringApplication(HowULikingApplication.class);
        var environment = new MockEnvironment();
        for (String[] profiles : new String[][]{{"container"}, {"container", "local"},
                {"container", "dev", "prod", "deployed"}, {"container", "dev", "deployed", "local"}}) {
            environment.setActiveProfiles(profiles);
            assertThatCode(() -> guard.postProcessEnvironment(environment, application))
                    .isInstanceOf(IllegalStateException.class)
                    .hasMessageContaining("Set SPRING_PROFILES_ACTIVE to dev or prod");
        }
        for (String profile : new String[]{"dev", "prod"}) {
            environment.setActiveProfiles("container", profile, "deployed");
            assertThatCode(() -> guard.postProcessEnvironment(environment, application)).doesNotThrowAnyException();
        }
        environment.setActiveProfiles("local");
        assertThatCode(() -> guard.postProcessEnvironment(environment, application)).doesNotThrowAnyException();
        active("local").withPropertyValues("rating.public-url=http://localhost:8080")
                .run(result -> assertThat(result).hasNotFailed());
    }

    private ApplicationContextRunner active(String... profiles) {
        return context.withInitializer(application -> application.getEnvironment().setActiveProfiles(profiles));
    }
}
