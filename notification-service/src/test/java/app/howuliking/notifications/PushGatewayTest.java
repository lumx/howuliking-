package app.howuliking.notifications;

import java.time.Instant;
import java.util.List;
import java.util.UUID;

import com.google.firebase.messaging.MessagingErrorCode;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.ConfigDataApplicationContextInitializer;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;

import static org.assertj.core.api.Assertions.assertThat;

class PushGatewayTest {
    private final ApplicationContextRunner profiles = new ApplicationContextRunner()
            .withInitializer(new ConfigDataApplicationContextInitializer())
            .withUserConfiguration(FixturePushGateway.class, FirebasePushConfiguration.class, FirebasePushGateway.class);

    @Test
    void subscriptionsOnlyDoesNotInstantiateFirebaseOrClaimWork() {
        profiles.withUserConfiguration(DispatchWorker.class, NotificationListener.class)
                .withPropertyValues("spring.profiles.active=prod,subscriptions-only", "RATING_PUSH_WORKER_ENABLED=true")
                .run(context -> {
                    assertThat(context).hasNotFailed();
                    assertThat(context).doesNotHaveBean(PushGateway.class);
                    assertThat(context).doesNotHaveBean(DispatchWorker.class);
                    assertThat(context).doesNotHaveBean(NotificationListener.class);
                });
    }

    @Test
    void fixtureRequiresAnExplicitLocalProfile() {
        profiles.run(context -> assertThat(context).doesNotHaveBean(PushGateway.class));
        profiles.withPropertyValues("spring.profiles.active=local")
                .run(context -> assertThat(context).hasSingleBean(FixturePushGateway.class));
        profiles.withPropertyValues("spring.profiles.active=local,prod")
                .run(context -> assertThat(context).doesNotHaveBean(PushGateway.class));
        for (String profile : List.of("dev", "prod")) {
            profiles.withPropertyValues("spring.profiles.active=" + profile, "RATING_PUSH_WORKER_ENABLED=false")
                    .run(context -> assertThat(context.getStartupFailure())
                            .hasRootCauseMessage("Enable RATING_PUSH_WORKER_ENABLED to start a hosted notification service."));
        }
    }

    @Test
    void hostedProfilesResolveThePooledDatabaseRedisAndTraceCollector() {
        var settings = new ApplicationContextRunner().withInitializer(new ConfigDataApplicationContextInitializer())
                .withPropertyValues("RATING_JDBC_URL=jdbc:postgresql://pgdog:6432/fixture",
                        "RATING_DB_SCHEMA=fixture", "RATING_REDIS_URL=redis://redis:6379",
                        "RATING_TRACING_EXPORT=true", "RATING_OTLP_TRACES_URL=http://alloy:4318/v1/traces");
        for (String profile : List.of("dev", "prod")) {
            settings.withPropertyValues("spring.profiles.active=" + profile).run(context -> {
                var env = context.getEnvironment();
                assertThat(env.getRequiredProperty("spring.datasource.url")).isEqualTo("jdbc:postgresql://pgdog:6432/fixture");
                assertThat(env.getRequiredProperty("spring.datasource.hikari.schema")).isEqualTo("fixture");
                assertThat(env.getRequiredProperty("spring.data.redis.url")).isEqualTo("redis://redis:6379");
                assertThat(env.getRequiredProperty("management.tracing.export.otlp.enabled", Boolean.class)).isTrue();
                assertThat(env.getRequiredProperty("management.opentelemetry.tracing.export.otlp.endpoint"))
                        .isEqualTo("http://alloy:4318/v1/traces");
            });
        }
    }

    @Test
    void delayedFixtureReturnsOrderedDeviceOutcomesAndRecoversTheRetry() {
        var fixture = new FixturePushGateway(20);
        var jobs = List.of(job("local-fixture-retry-once-a", 0), job("local-fixture-unregistered-b", 0),
                job("local-fixture-c", 0), job("local-fixture-reject-d", 0), job("local-fixture-retry-once-a", 1));
        org.assertj.core.api.Assertions.assertThatIllegalStateException().isThrownBy(() ->
                fixture.prepare(List.of(job("non-fixture", 0)))).withMessageContaining("non-fixture registration");
        var batch = fixture.prepare(jobs);
        long started = System.nanoTime();
        assertThat(batch.send()).containsExactly(PushGateway.Outcome.RETRY, PushGateway.Outcome.INVALID_DEVICE,
                PushGateway.Outcome.ACCEPTED, PushGateway.Outcome.REJECTED, PushGateway.Outcome.ACCEPTED);
        assertThat(System.nanoTime() - started).isGreaterThanOrEqualTo(20_000_000);
    }

    private static PushQueue.Delivery job(String token, int attempts) {
        return new PushQueue.Delivery(UUID.randomUUID(), UUID.randomUUID(), token, "FRIEND_REQUEST", UUID.randomUUID(),
                UUID.randomUUID(), attempts, true, Instant.now().plusSeconds(60), null, null);
    }

    @Test
    void hostedMessageBuildsWithBothPlatformConfigurations() {
        assertThat(FirebasePushGateway.message(job("synthetic-token", 0))).isNotNull();
    }

    @Test
    void onlyConfirmedUnregistrationRetiresAnInstallation() {
        assertThat(FirebasePushGateway.failureOutcome(MessagingErrorCode.UNREGISTERED)).isEqualTo(PushGateway.Outcome.INVALID_DEVICE);
        assertThat(FirebasePushGateway.failureOutcome(MessagingErrorCode.INVALID_ARGUMENT)).isEqualTo(PushGateway.Outcome.REJECTED);
        assertThat(FirebasePushGateway.failureOutcome(MessagingErrorCode.SENDER_ID_MISMATCH)).isEqualTo(PushGateway.Outcome.RETRY);
        assertThat(FirebasePushGateway.failureOutcome(MessagingErrorCode.QUOTA_EXCEEDED)).isEqualTo(PushGateway.Outcome.RETRY);
        assertThat(FirebasePushGateway.failureOutcome(null)).isEqualTo(PushGateway.Outcome.RETRY);
    }
}
