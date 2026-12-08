package app.howuliking;

import java.io.IOException;
import java.util.concurrent.Semaphore;
import java.util.concurrent.TimeUnit;

import io.micrometer.core.instrument.Counter;
import io.micrometer.core.instrument.Gauge;
import io.micrometer.core.instrument.MeterRegistry;
import io.micrometer.core.instrument.Timer;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;
import org.springframework.security.web.servlet.util.matcher.PathPatternRequestMatcher;
import org.springframework.web.filter.OncePerRequestFilter;
import tools.jackson.databind.ObjectMapper;

final class ApiAdmissionFilter extends OncePerRequestFilter {
    static final String REJECTED = ApiAdmissionFilter.class.getName() + ".rejected";
    private static final PathPatternRequestMatcher API = PathPatternRequestMatcher.withDefaults().matcher("/v1/**");
    private static final PathPatternRequestMatcher BALLOT = PathPatternRequestMatcher.withDefaults()
            .matcher(HttpMethod.PUT, "/v1/rounds/{id}/ballot");

    private final ObjectMapper json;
    private final Semaphore total;
    private final Lane reads;
    private final Lane ballots;
    private final Lane writes;

    ApiAdmissionFilter(ObjectMapper json, MeterRegistry metrics, int maxInFlight, int maxReads, int maxBallots,
            int maxWrites, int readWaitMillis, int ballotWaitMillis) {
        if (maxReads < 1 || maxBallots < 1 || maxWrites < 1 || (long) maxReads + maxBallots >= maxInFlight) {
            throw new IllegalArgumentException("API admission limits must leave room for other writes.");
        }
        if (readWaitMillis < 0 || readWaitMillis > 1000 || ballotWaitMillis < 0 || ballotWaitMillis > 1000) {
            throw new IllegalArgumentException("API admission wait must be between 0 and 1000 milliseconds.");
        }
        this.json = json;
        this.total = permits(metrics, "total", maxInFlight);
        this.reads = lane(metrics, "read", maxReads, readWaitMillis);
        this.ballots = lane(metrics, "ballot", maxBallots, ballotWaitMillis);
        this.writes = lane(metrics, "write", Math.min(maxWrites, maxInFlight - 1), 0);
    }

    private static Semaphore permits(MeterRegistry metrics, String traffic, int limit) {
        var permits = new Semaphore(limit);
        Gauge.builder("rating.api.admission.inflight", permits, semaphore -> limit - semaphore.availablePermits())
                .tag("traffic", traffic).register(metrics);
        return permits;
    }

    private static Lane lane(MeterRegistry metrics, String traffic, int limit, int waitMillis) {
        int queueCapacity = waitMillis == 0 ? 0 : Math.max(1, limit / 2);
        var queue = new Semaphore(queueCapacity);
        Gauge.builder("rating.api.admission.queued", queue, semaphore -> queueCapacity - semaphore.availablePermits())
                .tag("traffic", traffic).register(metrics);
        return new Lane(permits(metrics, traffic, limit), queue, waitMillis,
                metrics.timer("rating.api.admission.wait", "traffic", traffic),
                metrics.counter("rating.api.admission.rejected", "traffic", traffic, "reason", "lane_limit"),
                metrics.counter("rating.api.admission.rejected", "traffic", traffic, "reason", "total_limit"));
    }

    @Override
    protected boolean shouldNotFilter(HttpServletRequest request) {
        return !API.matches(request)
                || !(SecurityContextHolder.getContext().getAuthentication() instanceof JwtAuthenticationToken);
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws ServletException, IOException {
        boolean head = HttpMethod.HEAD.matches(request.getMethod());
        Lane lane = BALLOT.matches(request) ? ballots
                : head || HttpMethod.GET.matches(request.getMethod()) ? reads : writes;
        if (!lane.enter()) {
            reject(request, response, lane.laneRejections(), head);
            return;
        }
        try {
            if (!total.tryAcquire()) {
                reject(request, response, lane.totalRejections(), head);
                return;
            }
            try {
                chain.doFilter(request, response);
            } finally {
                total.release();
            }
        } finally {
            lane.permits().release();
        }
    }

    private void reject(HttpServletRequest request, HttpServletResponse response, Counter rejections, boolean head) throws IOException {
        rejections.increment();
        request.setAttribute(REJECTED, true);
        response.setHeader(HttpHeaders.RETRY_AFTER, "1");
        response.setHeader(HttpHeaders.CACHE_CONTROL, "no-store");
        if (head) {
            response.setStatus(HttpStatus.SERVICE_UNAVAILABLE.value());
            response.setContentType(MediaType.APPLICATION_PROBLEM_JSON_VALUE);
        } else {
            ApiErrors.writeProblem(json, response, ApiErrors.forRequest(HttpStatus.SERVICE_UNAVAILABLE, "API_BUSY",
                    "Too many requests are in progress. Try again shortly.", request));
        }
    }

    private record Lane(Semaphore permits, Semaphore queue, int waitMillis, Timer waitTime,
            Counter laneRejections, Counter totalRejections) {
        boolean enter() {
            if (permits.tryAcquire()) return true;
            if (!queue.tryAcquire()) return false;
            long started = System.nanoTime();
            try {
                // Wait before holding the total permit or entering database-backed authorization.
                return permits.tryAcquire(waitMillis, TimeUnit.MILLISECONDS);
            } catch (InterruptedException interrupted) {
                Thread.currentThread().interrupt();
                return false;
            } finally {
                queue.release();
                waitTime.record(System.nanoTime() - started, TimeUnit.NANOSECONDS);
            }
        }
    }
}
