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
    private static final String VERIFIED = "jdbc:postgresql://pgdog.fixture:6432/howuliking?"
            + "sslmode=verify-full&sslrootcert=/run/db-tls/root.crt&options=-c%20pgdog.role%3Dprimary";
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
                "a@company.localhost", "a@example.net", "user@anything.example", "a@b@howuliking.org", "a@howuliking.org?cc=x",
                "bad name@howuliking.org", "a@howuliking.org%0aBcc:other"}) {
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
            assertThat(page.getModel()).containsEntry("contactUnavailable", true);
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
    void prePublicationDoesNotAllowCompetingReviewPaths() {
        var guard = new ContainerProfileGuard();
        var app = new SpringApplication(HowULikingApplication.class);
        var env = new MockEnvironment().withProperty("rating.moderation.pre-publish", "true");
        for (String property : new String[]{"rating.moderation.async", "rating.moderation.observe-only",
                "rating.moderation-enforcement.enabled", "rating.moderation-shadow.enabled"}) {
            env.setProperty(property, "true");
            assertThatCode(() -> guard.postProcessEnvironment(env, app)).isInstanceOf(IllegalStateException.class);
            env.setProperty(property, "false");
        }
        assertThatCode(() -> guard.postProcessEnvironment(env, app)).doesNotThrowAnyException();
    }

    @Test
    void observationOnlyWorkerCannotApplyHoldsForFlagsOrExhaustedChecks() {
        var guard = new ContainerProfileGuard();
        var app = new SpringApplication(HowULikingApplication.class);
        var env = new MockEnvironment().withProperty("spring.datasource.url", VERIFIED)
                .withProperty("rating.moderation.async", "true")
                .withProperty("rating.moderation.observe-only", "true");
        env.setActiveProfiles("prod", "deployed", "moderation-worker");
        assertThatCode(() -> guard.postProcessEnvironment(env, app)).doesNotThrowAnyException();
        for (String action : new String[]{"auto-remove", "hold-exhausted"}) {
            env.setProperty("rating.moderation." + action, "true");
            assertThatCode(() -> guard.postProcessEnvironment(env, app)).isInstanceOf(IllegalStateException.class)
                    .hasMessageContaining("Observation-only");
            env.setProperty("rating.moderation." + action, "false");
        }
        env.setProperty("rating.moderation.observe-only", "false");
        env.setProperty("rating.moderation.auto-remove", "true");
        env.setProperty("rating.moderation.hold-exhausted", "true");
        assertThatCode(() -> guard.postProcessEnvironment(env, app)).doesNotThrowAnyException();
    }

    @Test
    void deployedDatabaseRequiresVerifiedTlsBeforePoolStartup() {
        var guard = new ContainerProfileGuard();
        var app = new SpringApplication(HowULikingApplication.class);
        var env = new MockEnvironment();
        env.setActiveProfiles("prod", "deployed", "workstation-synthetic");
        assertThatCode(() -> guard.postProcessEnvironment(env, app)).isInstanceOf(IllegalStateException.class);
        for (String query : new String[]{"", "sslmode=require", "sslmode=disable", "sslmode=verify-ca",
                "sslmode=verify-full&sslmode=disable", "sslmode=disable&sslmode=verify-full",
                "sslmode=verify-full&sslfactory=custom", "sslmode=verify-full&sslhostnameverifier=custom",
                "sslmode=verify-full&service=other", "other=sslmode=verify-full"}) {
            env.setProperty("spring.datasource.url", "jdbc:postgresql://db.fixture/app?password=synthetic&" + query);
            assertThatCode(() -> guard.postProcessEnvironment(env, app)).isInstanceOf(IllegalStateException.class)
                    .hasMessageContaining("verify-full").hasMessageNotContaining("synthetic");
        }
        env.setProperty("spring.datasource.url", VERIFIED);
        assertThatCode(() -> guard.postProcessEnvironment(env, app)).doesNotThrowAnyException();
        env.setProperty("spring.datasource.hikari.jdbc-url", "jdbc:postgresql://pgdog:6432/app");
        assertThatCode(() -> guard.postProcessEnvironment(env, app)).isInstanceOf(IllegalStateException.class);
        env.setActiveProfiles("dev", "deployed", "workstation-synthetic");
        assertThatCode(() -> guard.postProcessEnvironment(env, app)).doesNotThrowAnyException();
    }

    @Test
    void containerRequiresExactlyOneHostedProfileAndLocalStillAllowsHttp() {
        var guard = new ContainerProfileGuard();
        var application = new SpringApplication(HowULikingApplication.class);
        var environment = new MockEnvironment().withProperty("spring.datasource.url", VERIFIED);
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
