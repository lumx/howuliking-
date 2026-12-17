package app.howuliking;

import java.io.IOException;
import java.util.concurrent.Semaphore;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;

import io.micrometer.core.instrument.Clock;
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
    private static final PathPatternRequestMatcher REWRITE = PathPatternRequestMatcher.withDefaults().matcher("/v2/**");
    private static final PathPatternRequestMatcher BALLOT = PathPatternRequestMatcher.withDefaults()
            .matcher(HttpMethod.PUT, "/v1/rounds/{id}/ballot");

    private final ObjectMapper json;
    private final Clock clock;
    private final AtomicLong firstRequest = new AtomicLong(Long.MIN_VALUE);
    private final int startupWaitMillis;
    private final Semaphore total;
    private final Lane reads;
    private final Lane ballots;
    private final Lane writes;

    ApiAdmissionFilter(ObjectMapper json, MeterRegistry metrics, int maxInFlight, int maxReads, int maxBallots,
            int maxWrites, int readWaitMillis, int ballotWaitMillis, int startupWaitMillis) {
        if (maxReads < 1 || maxBallots < 1 || maxWrites < 1 || (long) maxReads + maxBallots >= maxInFlight) {
            throw new IllegalArgumentException("API admission limits must leave room for other writes.");
        }
        if (readWaitMillis < 0 || readWaitMillis > 1000 || ballotWaitMillis < 0 || ballotWaitMillis > 1000) {
            throw new IllegalArgumentException("API admission wait must be between 0 and 1000 milliseconds.");
        }
        if (startupWaitMillis < 0 || startupWaitMillis > 2000) {
            throw new IllegalArgumentException("Startup admission wait must be between 0 and 2000 milliseconds.");
        }
        this.clock = metrics.config().clock();
        this.startupWaitMillis = startupWaitMillis;
        this.json = json;
        this.total = permits(metrics, "total", maxInFlight);
        this.reads = lane(metrics, "read", maxReads, readWaitMillis);
        this.ballots = lane(metrics, "ballot", maxBallots, ballotWaitMillis);
        this.writes = lane(metrics, "write", Math.min(maxWrites, maxInFlight - 1), 0);
    }

    private static Semaphore permits(MeterRegistry metrics, String traffic, int limit) {
        var permits = new Semaphore(limit, true);
        Gauge.builder("rating.api.admission.inflight", permits, semaphore -> limit - semaphore.availablePermits())
                .tag("traffic", traffic).register(metrics);
        return permits;
    }

    private static Lane lane(MeterRegistry metrics, String traffic, int limit, int waitMillis) {
        var queued = new AtomicInteger();
        Gauge.builder("rating.api.admission.queued", queued, AtomicInteger::get)
                .tag("traffic", traffic).register(metrics);
        int queueCapacity = 4 * Math.min(limit, 24);
        return new Lane(permits(metrics, traffic, limit), queued, queueCapacity, waitMillis,
                metrics.timer("rating.api.admission.wait", "traffic", traffic),
                metrics.counter("rating.api.admission.rejected", "traffic", traffic, "reason", "lane_limit"),
                metrics.counter("rating.api.admission.rejected", "traffic", traffic, "reason", "total_limit"));
    }

    // Anchor the one-time window to authenticated traffic. Health checks can precede it by minutes.
    private int startupWait() {
        if (startupWaitMillis == 0) return 0;
        long now = clock.monotonicTime();
        long first = firstRequest.get();
        if (first == Long.MIN_VALUE) {
            firstRequest.compareAndSet(Long.MIN_VALUE, now);
            first = firstRequest.get();
        }
        return now - first < TimeUnit.SECONDS.toNanos(10) ? startupWaitMillis : 0;
    }

    @Override
    protected boolean shouldNotFilter(HttpServletRequest request) {
        return (!API.matches(request) && !REWRITE.matches(request))
                || !(SecurityContextHolder.getContext().getAuthentication() instanceof JwtAuthenticationToken);
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws ServletException, IOException {
        boolean head = HttpMethod.HEAD.matches(request.getMethod());
        Lane lane = BALLOT.matches(request) ? ballots
                : head || HttpMethod.GET.matches(request.getMethod()) ? reads : writes;
        if (!lane.enter(lane == writes ? 0 : startupWait())) {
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

    private record Lane(Semaphore permits, AtomicInteger queued, int queueCapacity,
            int waitMillis, Timer waitTime, Counter laneRejections, Counter totalRejections) {
        boolean enter(int startupWait) {
            // Untimed tryAcquire can bypass a fair semaphore. Leave released slots for queued callers.
            if (queued.get() == 0 && permits.tryAcquire()) return true;
            int timeout = Math.max(waitMillis, startupWait);
            if (timeout == 0 || queued.getAndUpdate(n -> n < queueCapacity ? n + 1 : n) >= queueCapacity) {
                return false;
            }
            long started = System.nanoTime();
            try {
                // Wait before holding the total permit or entering database-backed authorization.
                return permits.tryAcquire(timeout, TimeUnit.MILLISECONDS);
            } catch (InterruptedException interrupted) {
                Thread.currentThread().interrupt();
                return false;
            } finally {
                queued.decrementAndGet();
                waitTime.record(System.nanoTime() - started, TimeUnit.NANOSECONDS);
            }
        }
    }
}
