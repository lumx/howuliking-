package app.howuliking;

import java.io.IOException;
import java.util.concurrent.Semaphore;

import io.micrometer.core.instrument.Counter;
import io.micrometer.core.instrument.Gauge;
import io.micrometer.core.instrument.MeterRegistry;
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
            int maxWrites) {
        if (maxReads < 1 || maxBallots < 1 || maxWrites < 1 || (long) maxReads + maxBallots >= maxInFlight) {
            throw new IllegalArgumentException("API admission limits must leave room for other writes.");
        }
        this.json = json;
        this.total = permits(metrics, "total", maxInFlight);
        this.reads = new Lane(permits(metrics, "read", maxReads), rejected(metrics, "read"));
        this.ballots = new Lane(permits(metrics, "ballot", maxBallots), rejected(metrics, "ballot"));
        this.writes = new Lane(permits(metrics, "write", Math.min(maxWrites, maxInFlight - 1)), rejected(metrics, "write"));
    }

    private static Semaphore permits(MeterRegistry metrics, String traffic, int limit) {
        var permits = new Semaphore(limit);
        Gauge.builder("rating.api.admission.inflight", permits, semaphore -> limit - semaphore.availablePermits())
                .tag("traffic", traffic).register(metrics);
        return permits;
    }

    private static Counter rejected(MeterRegistry metrics, String traffic) {
        return metrics.counter("rating.api.admission.rejected", "traffic", traffic);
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
        if (!lane.permits().tryAcquire()) {
            reject(request, response, lane, head);
            return;
        }
        try {
            if (!total.tryAcquire()) {
                reject(request, response, lane, head);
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

    private void reject(HttpServletRequest request, HttpServletResponse response, Lane lane, boolean head) throws IOException {
        lane.rejections().increment();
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

    private record Lane(Semaphore permits, Counter rejections) {}
}
