package app.howuliking;

import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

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
    private final ApiAdmissionFilter filter = new ApiAdmissionFilter(json, metrics, 3, 1, 1, 1);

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
                assertThat(shedBallot.getStatus()).isEqualTo(503);
                assertThat(shedBallot.getHeader("Retry-After")).isEqualTo("1");
                assertThat(shedBallot.getHeader("Cache-Control")).isEqualTo("no-store");
                assertThat(json.readTree(shedBallot.getContentAsString()).path("code").asString()).isEqualTo("API_BUSY");
                assertThat(request("GET", "/v1/activity/feed", (input, response) -> calls.incrementAndGet()).getStatus())
                        .isEqualTo(503);
                assertThat(calls.get()).isZero();

                assertThat(request("POST", "/v1/media/uploads", (input, response) -> calls.incrementAndGet()).getStatus())
                        .isEqualTo(200);
                assertThat(calls.get()).isEqualTo(1);
                assertThat(metrics.counter("rating.api.admission.rejected", "traffic", "ballot").count()).isEqualTo(1);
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
    void aFailedDownstreamRequestReleasesBothPermits() throws Exception {
        assertThatThrownBy(() -> request("PUT", BALLOT, (input, response) -> {
            throw new ServletException("failure after admission");
        })).isInstanceOf(ServletException.class);
        assertThat(request("PUT", BALLOT, (input, response) -> {}).getStatus()).isEqualTo(200);
    }

    private MockHttpServletResponse request(String method, String path, FilterChain chain) throws Exception {
        var token = Jwt.withTokenValue("fixture").header("alg", "RS256").subject("fixture").build();
        var context = SecurityContextHolder.createEmptyContext();
        context.setAuthentication(new JwtAuthenticationToken(token));
        SecurityContextHolder.setContext(context);
        try {
            var input = new MockHttpServletRequest(method, path);
            input.setAttribute(RequestDiagnostics.ATTRIBUTE, "fixture-request");
            var response = new MockHttpServletResponse();
            filter.doFilter(input, response, chain);
            return response;
        } finally {
            SecurityContextHolder.clearContext();
        }
    }
}
