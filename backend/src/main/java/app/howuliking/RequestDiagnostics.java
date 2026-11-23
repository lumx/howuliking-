package app.howuliking;

import java.io.IOException;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.TimeUnit;
import java.util.regex.Pattern;

import io.opentelemetry.api.trace.Span;
import io.opentelemetry.api.trace.StatusCode;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.slf4j.MDC;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;
import org.springframework.web.servlet.HandlerMapping;

@Component
@Order(Ordered.HIGHEST_PRECEDENCE + 2)
class RequestDiagnostics extends OncePerRequestFilter {
    static final String HEADER = "X-Request-ID";
    static final String TRACE_HEADER = "X-Trace-ID";
    static final String ATTEMPT_HEADER = "X-Mobile-Attempt-ID";
    static final String ATTRIBUTE = RequestDiagnostics.class.getName() + ".id";
    private static final Logger log = LoggerFactory.getLogger(RequestDiagnostics.class);
    private static final Pattern ATTEMPT_ID = Pattern.compile("[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}");
    private static final Set<String> ROUTES = Set.of(
            "/v1/me", "/v1/me/session", "/v1/me/diagnostics-consent", "/v1/diagnostics/mobile",
            "/v1/devices/{id}", "/v1/media/{id}", "/v1/media/uploads",
            "/v1/media/uploads/{id}", "/v1/rounds",
            "/v1/activity", "/v1/activity/feed", "/v1/friend-requests", "/v1/friend-requests/{id}/decision",
            "/v1/rounds/{id}/close",
            "/v1/rounds/published", "/v1/rounds/{id}", "/v1/rounds/{id}/invites", "/v1/rounds/{id}/decline",
            "/v1/rounds/{id}/ballot", "/v1/rounds/{id}/results", "/v1/friend-links/{token}/accept",
            "/v1/public/templates/{shareId}", "/v1/public/templates/{shareId}/copy");

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws ServletException, IOException {
        var id = UUID.randomUUID().toString();
        request.setAttribute(ATTRIBUTE, id);
        response.setHeader(HEADER, id);
        var trace = Span.current().getSpanContext();
        if (trace.isValid()) response.setHeader(TRACE_HEADER, trace.getTraceId());
        String supplied = request.getHeader(ATTEMPT_HEADER);
        String attempt = supplied != null && ATTEMPT_ID.matcher(supplied).matches() ? supplied : null;
        long start = System.nanoTime();
        try (var requestScope = MDC.putCloseable("requestId", id);
             var attemptScope = MDC.putCloseable("attemptId", attempt)) {
            try {
                chain.doFilter(request, response);
            } catch (ServletException | IOException | RuntimeException failure) {
                logCompletion(request, HttpServletResponse.SC_INTERNAL_SERVER_ERROR, start);
                throw failure;
            }
            logCompletion(request, response.getStatus(), start);
        }
    }

    private void logCompletion(HttpServletRequest request, int status, long start) {
        if (status >= 500) Span.current().setStatus(StatusCode.ERROR);
        Object pattern = request.getAttribute(HandlerMapping.BEST_MATCHING_PATTERN_ATTRIBUTE);
        String route;
        if (pattern instanceof String matched && ROUTES.contains(matched)) {
            route = matched;
        } else if (pattern == null && status >= 400 && request.getRequestURI().startsWith("/v1/")) {
            route = "unmapped-api";
        } else {
            return;
        }
        String method = switch (request.getMethod()) {
            case "GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS" -> request.getMethod();
            default -> "OTHER";
        };
        log.info("API request completed (method={}, route={}, status={}, durationMs={})", method, route, status,
                TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - start));
    }
}
