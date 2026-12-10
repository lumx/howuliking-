package app.howuliking.media;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import io.micrometer.core.instrument.Gauge;
import io.micrometer.core.instrument.MeterRegistry;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.health.contributor.Health;
import org.springframework.boot.health.contributor.HealthIndicator;
import org.springframework.context.annotation.Bean;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.security.authorization.AuthorizationDecision;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.web.SecurityFilterChain;

class ReviewManagement {
    @Bean
    SecurityFilterChain reviewManagementAccess(HttpSecurity http, @Value("${rating.scrape-token:}") String token) {
        byte[] expected = ("Bearer " + token).getBytes(StandardCharsets.UTF_8);
        return http.authorizeHttpRequests(auth -> auth
                .requestMatchers("/actuator/health/readiness","/actuator/health/liveness").permitAll()
                .requestMatchers("/actuator/prometheus").access((principal,context) -> {
                    String supplied = context.getRequest().getHeader("Authorization");
                    return new AuthorizationDecision(!token.isBlank() && supplied != null &&
                            MessageDigest.isEqual(expected,supplied.getBytes(StandardCharsets.UTF_8)));
                }).anyRequest().denyAll()).build();
    }

    @Bean
    HealthIndicator moderationPrimary(JdbcClient jdbc, MeterRegistry meters) {
        Gauge.builder("rating.moderation.oldest.pending.seconds", jdbc, db -> db.sql("""
                select coalesce(extract(epoch from now()-min(created_at)),0) from moderation_reviews
                where state in ('QUEUED','PROCESSING')
                """).query(Double.class).single()).register(meters);
        return () -> jdbc.sql("""
                select not pg_is_in_recovery() and current_setting('transaction_read_only')='off'
                    and has_column_privilege(current_user,'moderation_reviews','state','UPDATE')
                """).query(Boolean.class).single() ? Health.up().build() : Health.down().build();
    }
}
