package app.howuliking.notifications;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.health.contributor.Health;
import org.springframework.boot.health.contributor.HealthIndicator;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.dao.DataAccessException;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.web.filter.OncePerRequestFilter;

@Configuration(proxyBeanMethods = false)
class WorkerManagement {
    @Bean
    HealthIndicator pushPrimary(JdbcClient jdbc, @Value("${RATING_PUSH_WORKER_ENABLED:false}") boolean pushWorkerEnabled) {
        return () -> {
            try {
                // Resolve the required schema and check the current connection can write to the primary.
                boolean writable = jdbc.sql("""
                        select not pg_is_in_recovery() and current_setting('transaction_read_only')='off'
                        and not exists(select expires_at from push_devices limit 0)
                        and not exists(select origin_trace_id, origin_span_id from push_deliveries limit 0)
                        and not exists(select origin_trace_id, origin_span_id from notification_intents limit 0)
                        and to_regclass('push_firebase_cooldowns') is not null
                        and (not :pushWorkerEnabled or (
                            has_table_privilege(current_user, to_regclass('push_firebase_cooldowns'), 'SELECT')
                            and has_table_privilege(current_user, to_regclass('push_firebase_cooldowns'), 'INSERT')
                            and has_table_privilege(current_user, to_regclass('push_firebase_cooldowns'), 'UPDATE')
                        ))
                        """).param("pushWorkerEnabled", pushWorkerEnabled).query(Boolean.class).single();
                return writable ? Health.up().build() : Health.down().build();
            } catch (DataAccessException unavailable) {
                return Health.down().build();
            }
        };
    }

    @Bean
    OncePerRequestFilter managementAccess(@Value("${RATING_SCRAPE_TOKEN:}") String token) {
        byte[] expected = ("Bearer " + token).getBytes(StandardCharsets.UTF_8);
        return new OncePerRequestFilter() {
            @Override
            protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
                    throws IOException, ServletException {
                String path = request.getRequestURI();
                boolean probe = path.equals("/actuator/health/liveness") || path.equals("/actuator/health/readiness");
                if (!"GET".equals(request.getMethod()) || (!probe && !path.equals("/actuator/prometheus"))) {
                    response.setStatus(404);
                    return;
                }
                String supplied = request.getHeader("Authorization");
                if (!probe && (token.isBlank() || supplied == null ||
                        !MessageDigest.isEqual(expected, supplied.getBytes(StandardCharsets.UTF_8)))) {
                    response.setStatus(403);
                    return;
                }
                chain.doFilter(request, response);
            }
        };
    }
}
