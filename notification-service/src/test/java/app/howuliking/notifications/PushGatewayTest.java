package app.howuliking.notifications;

import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import com.google.api.client.json.GenericJson;
import com.google.api.client.json.gson.GsonFactory;
import com.google.firebase.ErrorCode;
import com.google.firebase.IncomingHttpResponse;
import com.google.firebase.messaging.FirebaseMessagingException;
import com.google.firebase.messaging.MessagingErrorCode;
import com.google.firebase.messaging.SendResponse;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.boot.test.context.ConfigDataApplicationContextInitializer;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class PushGatewayTest {
    private final ApplicationContextRunner profiles = new ApplicationContextRunner()
            .withInitializer(new ConfigDataApplicationContextInitializer())
            .withUserConfiguration(FixturePushGateway.class, FirebasePushConfiguration.class, FirebasePushGateway.class);

    private static final Instant NOW = Instant.parse("2026-12-01T10:00:00Z");

    @Test
    void projectOrUnspecifiedThrottlingPausesEvenWhenAnotherMessageWasAccepted() {
        var throttled = failed(null, ErrorCode.RESOURCE_EXHAUSTED, 429, null,
                Map.of("rEtRy-AfTeR", List.of("invalid", "180")));
        var result = FirebasePushGateway.outcomes(List.of(accepted(), throttled), NOW);
        assertThat(result.outcomes()).containsExactly(PushGateway.Outcome.ACCEPTED, PushGateway.Outcome.RETRY);
        assertThat(result.cooldownUntil()).isEqualTo(NOW.plusSeconds(180));
        assertThat(result.retryAfter(1)).isEqualTo(NOW.plusSeconds(180));

        var project = failed(MessagingErrorCode.QUOTA_EXCEEDED, null, 429, quota("projects/123"),
                Map.of("Retry-After", "bad header"));
        assertThat(FirebasePushGateway.outcomes(List.of(project), NOW).cooldownUntil()).isEqualTo(NOW.plusSeconds(60));
    }

    @ParameterizedTest
    @CsvSource({"registrations/test-token", "topics/test-topic"})
    void explicitDeviceAndTopicQuotasOnlyDelayAffectedJobs(String subject) {
        var throttled = failed(MessagingErrorCode.QUOTA_EXCEEDED, null, 429, quota(subject),
                Map.of("Retry-After", "Tue, 01 Dec 2026 10:04:00 GMT"));
        var result = FirebasePushGateway.outcomes(List.of(throttled, throttled), NOW);
        assertThat(result.cooldownUntil()).isNull();
        assertThat(result.retryAfter(0)).isEqualTo(NOW.plusSeconds(240));
        assertThat(result.retryAfter(1)).isEqualTo(NOW.plusSeconds(240));
    }

    @Test
    void transientFailuresKeepPerJobDeadlinesAndWholeBatchOutagesPauseProject() {
        var unavailable = failed(MessagingErrorCode.UNAVAILABLE, ErrorCode.UNAVAILABLE, 503, null, Map.of("Retry-After", "150"));
        var internal = failed(MessagingErrorCode.INTERNAL, ErrorCode.INTERNAL, 500, null, Map.of());
        var mixed = FirebasePushGateway.outcomes(List.of(unavailable, accepted()), NOW);
        assertThat(mixed.cooldownUntil()).isNull();
        assertThat(mixed.retryAfter(0)).isEqualTo(NOW.plusSeconds(150));
        assertThat(mixed.retryAfter(1)).isNull();
        var outage = FirebasePushGateway.outcomes(List.of(unavailable, internal), NOW);
        assertThat(outage.cooldownUntil()).isEqualTo(NOW.plusSeconds(150));
        assertThat(outage.retryAfter(1)).isEqualTo(outage.cooldownUntil());
    }

    private static String quota(String subject) {
        return """
                {"error":{"details":[{"@type":"type.googleapis.com/google.rpc.QuotaFailure","violations":[{"subject":"%s"}]}]}}
                """.formatted(subject);
    }

    private static SendResponse accepted() {
        var response = mock(SendResponse.class);
        when(response.isSuccessful()).thenReturn(true);
        return response;
    }

    private static SendResponse failed(MessagingErrorCode code, ErrorCode error, int status, String body,
            Map<String, Object> headers) {
        var response = mock(SendResponse.class);
        var failure = mock(FirebaseMessagingException.class);
        var http = mock(IncomingHttpResponse.class);
        when(response.getException()).thenReturn(failure);
        when(failure.getMessagingErrorCode()).thenReturn(code);
        when(failure.getErrorCode()).thenReturn(error);
        when(failure.getHttpResponse()).thenReturn(http);
        when(http.getStatusCode()).thenReturn(status);
        when(http.getContent()).thenReturn(body);
        when(http.getHeaders()).thenReturn(headers);
        return response;
    }

    @Test
    void distinguishesProviderErrorsFromPerTokenRetries() {
        assertThat(FirebasePushGateway.indicatesProviderFailure(MessagingErrorCode.UNAVAILABLE, ErrorCode.UNAVAILABLE)).isTrue();
        assertThat(FirebasePushGateway.indicatesProviderFailure(null, ErrorCode.DEADLINE_EXCEEDED)).isTrue();
        assertThat(FirebasePushGateway.indicatesProviderFailure(MessagingErrorCode.QUOTA_EXCEEDED,
                ErrorCode.RESOURCE_EXHAUSTED)).isFalse();
        assertThat(FirebasePushGateway.indicatesProviderFailure(MessagingErrorCode.SENDER_ID_MISMATCH,
                ErrorCode.PERMISSION_DENIED)).isFalse();
    }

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
        assertThat(batch.send().outcomes()).containsExactly(PushGateway.Outcome.RETRY, PushGateway.Outcome.INVALID_DEVICE,
                PushGateway.Outcome.ACCEPTED, PushGateway.Outcome.REJECTED, PushGateway.Outcome.ACCEPTED);
        assertThat(System.nanoTime() - started).isGreaterThanOrEqualTo(20_000_000);
    }

    private static PushQueue.Delivery job(String token, int attempts) {
        return new PushQueue.Delivery(UUID.randomUUID(), UUID.randomUUID(), token, "FRIEND_REQUEST", UUID.randomUUID(),
                UUID.randomUUID(), attempts, true, Instant.now().plusSeconds(60), null, null, Instant.now());
    }

    @ParameterizedTest
    @CsvSource(delimiter = '|', textBlock = """
            FRIEND_REQUEST | You have a friend request.
            FRIEND_ACCEPTED | Your friend request was accepted.
            ROUND_INVITE | You're invited to vote in a round.
            FIRST_BALLOT | Your round has its first vote.
            ALL_VOTES_IN | All votes are in for your round.
            ROUND_CLOSED | Voting on your round has ended.
            ROUND_SENT | Your round was sent.
            ROUND_REMINDER | You still have time to vote on a round.
            """)
    void hostedMessageUsesTheSameCopyOnBothPlatforms(String kind, String body) throws Exception {
        var job = new PushQueue.Delivery(UUID.randomUUID(), UUID.randomUUID(), "synthetic-token", kind,
                UUID.randomUUID(), UUID.randomUUID(), 0, true, Instant.now().plusSeconds(60), null, null, Instant.now());
        var json = GsonFactory.getDefaultInstance();
        var messages = new java.util.ArrayList<com.google.firebase.messaging.Message>();
        FirebasePushGateway.sendUnexpired(List.of(job), Instant.now(), batch -> {
            messages.addAll(batch);
            return new PushGateway.SendResult(List.of(PushGateway.Outcome.ACCEPTED));
        });
        var payload = json.fromString(json.toString(messages.getFirst()), GenericJson.class);
        var copy = Map.of("title", "how u liking?", "body", body);
        var dispatchId = job.dispatchId().toString();

        assertThat(payload.get("notification")).isEqualTo(copy);
        boolean completion = kind.equals("ROUND_SENT");
        assertThat((Map<?, ?>) ((Map<?, ?>) payload.get("android")).get("notification"))
                .isEqualTo(completion ? Map.of("tag", dispatchId, "channel_id", "round-send-completions",
                        "notification_priority", "PRIORITY_LOW") : Map.of("tag", dispatchId, "default_vibrate_timings", true));
        assertThat(payload.get("apns")).isEqualTo(Map.of(
                "payload", Map.of("aps", completion ? Map.of("alert", copy) : Map.of("alert", copy, "sound", "default")),
                "headers", Map.of("apns-collapse-id", dispatchId,
                        "apns-expiration", Long.toString(job.expiresAt().getEpochSecond()))));
        assertThat(payload.get("data")).isEqualTo(Map.of(
                "dispatchId", dispatchId, "activityId", job.activityId().toString(), "kind", kind, "entityId", job.entityId().toString()));
    }

    @Test
    void expiryAtHandoffNeverSendsZeroTtlOrShiftsRetryDeadlines() {
        var old = job("past", 0);
        var now = old.expiresAt();
        var live = new PushQueue.Delivery(UUID.randomUUID(), UUID.randomUUID(), "live", "FRIEND_REQUEST",
                UUID.randomUUID(), UUID.randomUUID(), 1, true, now.plusSeconds(5), null, null, now.minusSeconds(30));
        var deadline = now.plusSeconds(120);
        var result = FirebasePushGateway.sendUnexpired(List.of(old, live, old), now, messages -> {
            assertThat(messages).hasSize(1);
            return new PushGateway.SendResult(List.of(PushGateway.Outcome.RETRY), Map.of(0, deadline), now.plusSeconds(60));
        });
        assertThat(result.outcomes()).containsExactly(PushGateway.Outcome.EXPIRED, PushGateway.Outcome.RETRY,
                PushGateway.Outcome.EXPIRED);
        assertThat(result.retryDeadlines()).containsExactlyEntriesOf(Map.of(1, deadline));
        assertThat(result.cooldownUntil()).isEqualTo(now.plusSeconds(60));
        assertThat(FirebasePushGateway.sendUnexpired(List.of(old), now.plusSeconds(1), messages -> {
            throw new AssertionError("expired batch reached Firebase");
        }).outcomes()).containsExactly(PushGateway.Outcome.EXPIRED);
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
