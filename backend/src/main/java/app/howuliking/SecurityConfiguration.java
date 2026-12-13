package app.howuliking;

import java.util.UUID;

import io.micrometer.core.instrument.MeterRegistry;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.dao.DataAccessException;

import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.authentication.AuthenticationServiceException;
import org.springframework.security.authorization.AuthorizationDecision;
import org.springframework.security.config.Customizer;
import org.springframework.security.config.ObjectPostProcessor;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.annotation.web.configurers.AbstractHttpConfigurer;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.oauth2.core.OAuth2AuthenticationException;
import org.springframework.security.oauth2.server.resource.InvalidBearerTokenException;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;
import org.springframework.security.oauth2.server.resource.web.BearerTokenAuthenticationEntryPoint;
import org.springframework.security.oauth2.server.resource.web.access.BearerTokenAccessDeniedHandler;
import org.springframework.security.oauth2.server.resource.web.authentication.BearerTokenAuthenticationFilter;
import org.springframework.security.web.AuthenticationEntryPoint;
import org.springframework.security.web.SecurityFilterChain;
import tools.jackson.databind.ObjectMapper;

import static app.howuliking.ApiErrors.writeProblem;

@Configuration(proxyBeanMethods = false)
class SecurityConfiguration {
    @Bean
    SecurityFilterChain apiSecurity(HttpSecurity http, JdbcClient jdbc, ObjectMapper json, MeterRegistry metrics,
            @Value("${rating.store-review.enabled:false}") boolean reviewEnabled,
            @Value("${rating.api-admission.max-in-flight}") int inFlight,
            @Value("${rating.api-admission.max-reads}") int reads,
            @Value("${rating.api-admission.max-ballots}") int ballots,
            @Value("${rating.api-admission.max-writes:12}") int writes,
            @Value("${rating.api-admission.read-wait-ms:0}") int readWaitMillis,
            @Value("${rating.api-admission.ballot-wait-ms:0}") int ballotWaitMillis,
            @Value("${rating.api-admission.startup-wait-ms:0}") int startupWaitMillis) throws Exception {
        var bearerEntryPoint = new BearerTokenAuthenticationEntryPoint();
        var bearerDenied = new BearerTokenAccessDeniedHandler();
        AuthenticationEntryPoint signIn = (request, response, failure) -> {
            if (failure instanceof AuthenticationServiceException serviceFailure) {
                writeProblem(json, response, ApiErrors.serverFailure(HttpStatus.SERVICE_UNAVAILABLE,
                        serviceFailure, request));
                return;
            }
            // Spring's InvalidBearerTokenException copies the decoder message into
            // error_description. Keep the RFC 6750 challenge while preventing issuer,
            // key-server, or provider response details from reaching the client.
            var challengeFailure = failure instanceof OAuth2AuthenticationException
                    ? new InvalidBearerTokenException("Invalid access token") : null;
            bearerEntryPoint.commence(request, response, challengeFailure);
            writeProblem(json, response, ApiErrors.forRequest(HttpStatus.UNAUTHORIZED, "AUTH_REQUIRED",
                    "Sign in again to continue.", request));
        };
        return http
                .addFilterAfter(new ApiAdmissionFilter(json, metrics, inFlight, reads, ballots, writes,
                        readWaitMillis, ballotWaitMillis, startupWaitMillis),
                        BearerTokenAuthenticationFilter.class)
                .csrf(AbstractHttpConfigurer::disable)
                .sessionManagement(session -> session.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
                .authorizeHttpRequests(requests -> requests
                        .requestMatchers(HttpMethod.GET, "/actuator/health", "/actuator/health/**",
                                "/", "/child-safety", "/.well-known/*", "/f/*", "/r/*", "/t/*", "/support", "/privacy", "/terms", "/delete-account",
                                "/data-download", "/data-download-link.js").permitAll()
                        .requestMatchers("/error").permitAll()
                        .requestMatchers(HttpMethod.DELETE, "/v1/me/session").authenticated()
                        .requestMatchers("/v1/**").access((authentication, context) -> {
                            if (!(authentication.get() instanceof JwtAuthenticationToken token)) {
                                return new AuthorizationDecision(false);
                            }
                            var jwt = token.getToken();
                            if (!StoreReview.allowed(jwt, reviewEnabled)) return new AuthorizationDecision(false);
                            String group = StoreReview.group(jwt);
                            UUID account;
                            UUID session;
                            try {
                                account = UUID.fromString(token.getToken().getSubject());
                                session = SessionRevocations.sessionId(token.getToken());
                            } catch (IllegalArgumentException | NullPointerException invalidSubject) {
                                return new AuthorizationDecision(false);
                            }
                            try {
                                boolean deletion = "DELETE".equals(context.getRequest().getMethod())
                                        && (context.getRequest().getContextPath() + "/v1/me")
                                                .equals(context.getRequest().getRequestURI());
                                boolean initialize = "GET".equals(context.getRequest().getMethod())
                                        && (context.getRequest().getContextPath() + "/v1/me")
                                                .equals(context.getRequest().getRequestURI());
                                boolean denied = jdbc.sql("""
                                        select coalesce((select store_review_group is distinct from cast(:reviewGroup as text)
                                            from accounts where id = :account), :requiresAccount)
                                        or (not :deletion and exists (select 1 from accounts
                                            where id = :account and (deleted_at is not null or suspended_at is not null))
                                        ) or exists (select 1 from api_session_revocations
                                            where account_id = :account and session_id = :session and expires_at > now())
                                        """).param("reviewGroup", group).param("requiresAccount", group != null && !initialize)
                                        .param("account", account).param("session", session).param("deletion", deletion)
                                        .query(Boolean.class).single();
                                return new AuthorizationDecision(!denied);
                            } catch (DataAccessException unavailable) {
                                throw new AccessDeniedException("Account lookup unavailable", unavailable);
                            }
                        })
                        .anyRequest().denyAll())
                .exceptionHandling(errors -> errors.authenticationEntryPoint(signIn)
                        .accessDeniedHandler((request, response, failure) -> {
                            if (failure.getCause() instanceof DataAccessException unavailable) {
                                writeProblem(json, response, ApiErrors.serverFailure(
                                        HttpStatus.SERVICE_UNAVAILABLE, unavailable, request));
                            } else {
                                bearerDenied.handle(request, response, failure);
                                writeProblem(json, response, ApiErrors.forRequest(HttpStatus.FORBIDDEN,
                                        "ACCESS_DENIED", "This action is unavailable.", request));
                            }
                        }))
                .oauth2ResourceServer(resourceServer -> {
                    resourceServer.authenticationEntryPoint(signIn).jwt(Customizer.withDefaults());
                    resourceServer.addObjectPostProcessor(new ObjectPostProcessor<BearerTokenAuthenticationFilter>() {
                        @Override
                        public <T extends BearerTokenAuthenticationFilter> T postProcess(T filter) {
                            // Spring's default failure handler rethrows authentication service failures.
                            filter.setAuthenticationFailureHandler(signIn::commence);
                            return filter;
                        }
                    });
                })
                .build();
    }
}
