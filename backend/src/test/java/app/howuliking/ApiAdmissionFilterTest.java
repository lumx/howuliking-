package app.howuliking;

import java.time.Duration;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

import io.micrometer.core.instrument.MockClock;
import io.micrometer.core.instrument.simple.SimpleConfig;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import org.junit.jupiter.api.Test;
import org.springframework.http.ProblemDetail;
import org.springframework.http.converter.json.ProblemDetailJacksonMixin;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;
import tools.jackson.databind.json.JsonMapper;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class ApiAdmissionFilterTest {
    private static final String BALLOT = "/v1/rounds/00000000-0000-0000-0000-000000000001/ballot";
    private final JsonMapper json = JsonMapper.builder()
            .addMixIn(ProblemDetail.class, ProblemDetailJacksonMixin.class).build();
    private final SimpleMeterRegistry metrics = new SimpleMeterRegistry();
    private final ApiAdmissionFilter filter = new ApiAdmissionFilter(json, metrics, 3, 1, 1, 1, 0, 0, 0);

    @Test
    void fullBallotAndReadLanesStillLeaveCapacityForAnotherWrite() throws Exception {
        var started = new CountDownLatch(2);
        var release = new CountDownLatch(1);
        var calls = new AtomicInteger();
        FilterChain hold = (request, response) -> {
            started.countDown();
            try {
                if (!release.await(5, TimeUnit.SECONDS)) throw new ServletException("Test request was not released");
            } catch (InterruptedException interrupted) {
                Thread.currentThread().interrupt();
                throw new ServletException(interrupted);
            }
        };
        try (var executor = Executors.newVirtualThreadPerTaskExecutor()) {
            var ballot = executor.submit(() -> request("PUT", BALLOT, hold));
            var read = executor.submit(() -> request("GET", "/v1/activity/feed", hold));
            try {
                assertThat(started.await(5, TimeUnit.SECONDS)).isTrue();
                var shedBallot = request("PUT", BALLOT, (input, response) -> calls.incrementAndGet());
                var refusal = RoundApiExamples.example("admissionRefusal");
                assertThat(shedBallot.getStatus()).isEqualTo(refusal.path("status").asInt());
                refusal.path("headers").properties().forEach(header ->
                        assertThat(shedBallot.getHeader(header.getKey())).isEqualTo(header.getValue().asString()));
                assertThat(json.readTree(shedBallot.getContentAsString()).get("code"))
                        .isEqualTo(refusal.path("body").get("code"));
                assertThat(request("GET", "/v1/activity/feed", (input, response) -> calls.incrementAndGet()).getStatus())
                        .isEqualTo(503);
                assertThat(calls.get()).isZero();

                assertThat(request("POST", "/v1/media/uploads", (input, response) -> calls.incrementAndGet()).getStatus())
                        .isEqualTo(200);
                assertThat(calls.get()).isEqualTo(1);
                assertThat(metrics.counter("rating.api.admission.rejected", "traffic", "ballot", "reason", "lane_limit").count()).isEqualTo(1);
            } finally {
                release.countDown();
            }
            ballot.get(5, TimeUnit.SECONDS);
            read.get(5, TimeUnit.SECONDS);
        }
        assertThat(request("PUT", BALLOT, (input, response) -> calls.incrementAndGet()).getStatus()).isEqualTo(200);
        assertThat(metrics.get("rating.api.admission.inflight").tag("traffic", "total").gauge().value()).isZero();
    }

    @Test
    void fullWriteLaneStillAdmitsReadsAndBallots() throws Exception {
        var started = new CountDownLatch(1);
        var release = new CountDownLatch(1);
        try (var executor = Executors.newVirtualThreadPerTaskExecutor()) {
            var write = executor.submit(() -> request("POST", "/v1/media/uploads", (input, response) -> {
                started.countDown();
                try {
                    if (!release.await(5, TimeUnit.SECONDS)) throw new ServletException("Test request was not released");
                } catch (InterruptedException interrupted) {
                    Thread.currentThread().interrupt();
                    throw new ServletException(interrupted);
                }
            }));
            try {
                assertThat(started.await(5, TimeUnit.SECONDS)).isTrue();
                var refused = request("POST", "/v1/media/uploads", (input, response) -> {});
                assertThat(refused.getStatus()).isEqualTo(503);
                assertThat(refused.getHeader("Retry-After")).isEqualTo("1");
                assertThat(request("GET", "/v1/activity/feed", (input, response) -> {}).getStatus()).isEqualTo(200);
                assertThat(request("PUT", BALLOT, (input, response) -> {}).getStatus()).isEqualTo(200);
            } finally {
                release.countDown();
            }
            assertThat(write.get(5, TimeUnit.SECONDS).getStatus()).isEqualTo(200);
        }
    }

    @Test
    void anAvailableLaneReportsTheTotalLimitWhenOtherRequestsFillIt() throws Exception {
        var registry = new SimpleMeterRegistry();
        var shared = new ApiAdmissionFilter(json, registry, 3, 1, 1, 2, 0, 0, 0);
        var started = new CountDownLatch(3);
        var release = new CountDownLatch(1);
        FilterChain hold = (input, response) -> {
            started.countDown();
            try {
                if (!release.await(5, TimeUnit.SECONDS)) throw new ServletException("Test request was not released");
            } catch (InterruptedException interrupted) {
                Thread.currentThread().interrupt();
                throw new ServletException(interrupted);
            }
        };
        try (var executor = Executors.newVirtualThreadPerTaskExecutor()) {
            var firstWrite = executor.submit(() -> request(shared, "POST", "/v1/media/uploads", hold));
            var secondWrite = executor.submit(() -> request(shared, "POST", "/v1/media/uploads", hold));
            var read = executor.submit(() -> request(shared, "GET", "/v1/activity/feed", hold));
            try {
                assertThat(started.await(5, TimeUnit.SECONDS)).isTrue();
                var refused = request(shared, "PUT", BALLOT, (input, response) -> {});
                assertThat(refused.getStatus()).isEqualTo(503);
                assertThat(registry.counter("rating.api.admission.rejected", "traffic", "ballot", "reason", "total_limit").count()).isEqualTo(1);
                assertThat(registry.counter("rating.api.admission.rejected", "traffic", "ballot", "reason", "lane_limit").count()).isZero();
            } finally {
                release.countDown();
            }
            for (var admitted : List.of(firstWrite, secondWrite, read)) {
                assertThat(admitted.get(5, TimeUnit.SECONDS).getStatus()).isEqualTo(200);
            }
        }
        assertThat(request(shared, "PUT", BALLOT, (input, response) -> {}).getStatus()).isEqualTo(200);
    }

    @Test
    void boundedBallotWaitKeepsTheWriteLaneUsableAndShedsAnExtraWaiter() throws Exception {
        var registry = new SimpleMeterRegistry();
        var waitingFilter = new ApiAdmissionFilter(json, registry, 3, 1, 1, 1, 0, 1000, 0);
        var ballotStarted = new CountDownLatch(1);
        var releaseBallot = new CountDownLatch(1);
        try (var executor = Executors.newVirtualThreadPerTaskExecutor()) {
            var active = executor.submit(() -> request(waitingFilter, "PUT", BALLOT, (input, response) -> {
                ballotStarted.countDown();
                try {
                    if (!releaseBallot.await(5, TimeUnit.SECONDS)) throw new ServletException("Test request was not released");
                } catch (InterruptedException interrupted) {
                    Thread.currentThread().interrupt();
                    throw new ServletException(interrupted);
                }
            }));
            try {
                assertThat(ballotStarted.await(5, TimeUnit.SECONDS)).isTrue();
                var waiting = java.util.stream.IntStream.range(0, 4)
                        .mapToObj(i -> executor.submit(() -> request(waitingFilter, "PUT", BALLOT, (input, response) -> {})))
                        .toList();
                var queued = registry.get("rating.api.admission.queued").tag("traffic", "ballot").gauge();
                long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(1);
                while (queued.value() < 4 && System.nanoTime() < deadline) Thread.sleep(1);
                assertThat(queued.value()).isEqualTo(4);
                assertThat(registry.get("rating.api.admission.inflight").tag("traffic", "total").gauge().value())
                        .isEqualTo(1);
                assertThat(request(waitingFilter, "POST", "/v1/media/uploads", (input, response) -> {}).getStatus())
                        .isEqualTo(200);
                assertThat(request(waitingFilter, "PUT", BALLOT, (input, response) -> {}).getStatus()).isEqualTo(503);
                releaseBallot.countDown();
                for (var pending : waiting) assertThat(pending.get(5, TimeUnit.SECONDS).getStatus()).isEqualTo(200);
            } finally {
                releaseBallot.countDown();
            }
            assertThat(active.get(5, TimeUnit.SECONDS).getStatus()).isEqualTo(200);
            assertThat(registry.get("rating.api.admission.wait").tag("traffic", "ballot").timer().count()).isEqualTo(4);
        }
    }

    @Test
    void steadyWaitTimesOutAndReleasesQueueSpaceWithoutEnteringTheHandler() throws Exception {
        var registry = new SimpleMeterRegistry();
        var admission = new ApiAdmissionFilter(json, registry, 3, 1, 1, 1, 15, 15, 0);
        for (String method : List.of("GET", "PUT")) {
            String path = method.equals("GET") ? "/v1/activity/feed" : BALLOT;
            String lane = method.equals("GET") ? "read" : "ballot";
            request(admission, method, path, (input, response) -> {
                try {
                    var timedOut = request(admission, method, path, (i, o) -> {
                        throw new AssertionError("Timed-out request entered the handler");
                    });
                    assertThat(timedOut.getStatus()).isEqualTo(503);
                    assertThat(timedOut.getHeader("Retry-After")).isEqualTo("1");
                } catch (Exception e) {
                    throw new ServletException(e);
                }
            });
            assertThat(registry.get("rating.api.admission.queued").tag("traffic", lane).gauge().value()).isZero();
            assertThat(registry.get("rating.api.admission.wait").tag("traffic", lane).timer().count()).isOne();
            assertThat(request(admission, method, path, (i, o) -> {}).getStatus()).isEqualTo(200);
        }
    }

    @Test
    void startupQueueIsBoundedAndExpiresOnceForReadsAndBallots() throws Exception {
        for (boolean read : List.of(true, false)) {
            var clock = new MockClock();
            var registry = new SimpleMeterRegistry(SimpleConfig.DEFAULT, clock);
            var admission = new ApiAdmissionFilter(json, registry, 3, 1, 1, 1, 0, 0, 1500);
            String method = read ? "GET" : "PUT";
            String path = read ? "/v1/activity/feed" : BALLOT;
            var queued = registry.get("rating.api.admission.queued").tag("traffic", read ? "read" : "ballot").gauge();
            var started = new CountDownLatch(1);
            var release = new CountDownLatch(1);
            FilterChain pass = (input, response) -> {};
            clock.add(Duration.ofMinutes(2));
            try (var executor = Executors.newVirtualThreadPerTaskExecutor()) {
                var active = executor.submit(() -> request(admission, method, path, (input, response) -> {
                    started.countDown();
                    try {
                        if (!release.await(5, TimeUnit.SECONDS)) throw new ServletException("Request was not released");
                    } catch (InterruptedException interrupted) {
                        Thread.currentThread().interrupt();
                        throw new ServletException(interrupted);
                    }
                }));
                try {
                    assertThat(started.await(5, TimeUnit.SECONDS)).isTrue();
                    var waiting = java.util.stream.IntStream.range(0, 4)
                            .mapToObj(i -> executor.submit(() -> request(admission, method, path, pass))).toList();
                    long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(1);
                    while (queued.value() < 4 && System.nanoTime() < deadline) Thread.sleep(1);
                    assertThat(queued.value()).isEqualTo(4);
                    assertThat(request(admission, method, path, pass).getStatus()).isEqualTo(503);
                    assertThat(request(admission, "POST", "/v1/media/uploads", pass).getStatus()).isEqualTo(200);
                    release.countDown();
                    for (var pending : waiting) assertThat(pending.get(5, TimeUnit.SECONDS).getStatus()).isEqualTo(200);
                } finally {
                    release.countDown();
                }
                assertThat(active.get(5, TimeUnit.SECONDS).getStatus()).isEqualTo(200);
                assertThat(queued.value()).isZero();
                clock.add(Duration.ofSeconds(10));
                request(admission, method, path, (input, response) -> {
                    try {
                        assertThat(request(admission, method, path, pass).getStatus()).isEqualTo(503);
                    } catch (Exception failure) {
                        throw new ServletException(failure);
                    }
                });
                assertThat(registry.get("rating.api.admission.wait").tag("traffic", read ? "read" : "ballot")
                        .timer().count()).isEqualTo(4);
            }
        }
    }

    @Test
    void aFailedDownstreamRequestReleasesBothPermits() throws Exception {
        assertThatThrownBy(() -> request("PUT", BALLOT, (input, response) -> {
            throw new ServletException("failure after admission");
        })).isInstanceOf(ServletException.class);
        assertThat(request("PUT", BALLOT, (input, response) -> {}).getStatus()).isEqualTo(200);
    }

    private MockHttpServletResponse request(String method, String path, FilterChain chain) throws Exception {
        return request(filter, method, path, chain);
    }

    private MockHttpServletResponse request(ApiAdmissionFilter admission, String method, String path, FilterChain chain) throws Exception {
        var token = Jwt.withTokenValue("fixture").header("alg", "RS256").subject("fixture").build();
        var context = SecurityContextHolder.createEmptyContext();
        context.setAuthentication(new JwtAuthenticationToken(token));
        SecurityContextHolder.setContext(context);
        try {
            var input = new MockHttpServletRequest(method, path);
            input.setAttribute(RequestDiagnostics.ATTRIBUTE, "fixture-request");
            var response = new MockHttpServletResponse();
            admission.doFilter(input, response, chain);
            return response;
        } finally {
            SecurityContextHolder.clearContext();
        }
    }
}
