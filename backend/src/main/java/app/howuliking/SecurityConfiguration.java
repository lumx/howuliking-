package app.howuliking;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.UUID;

import jakarta.servlet.http.HttpServletResponse;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.annotation.Order;
import org.springframework.dao.DataAccessException;
import org.springframework.http.HttpHeaders;

import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ProblemDetail;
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

@Configuration(proxyBeanMethods = false)
class SecurityConfiguration {
    @Bean
    @Order(0)
    SecurityFilterChain scrapeSecurity(HttpSecurity http, @Value("${rating.scrape-token}") String token) throws Exception {
        var expected = ("Bearer " + token).getBytes(StandardCharsets.UTF_8);
        return http.securityMatcher("/actuator/prometheus")
                .csrf(AbstractHttpConfigurer::disable)
                .sessionManagement(session -> session.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
                .authorizeHttpRequests(requests -> requests.anyRequest().access((authentication, context) -> {
                    String supplied = context.getRequest().getHeader(HttpHeaders.AUTHORIZATION);
                    return new AuthorizationDecision(!token.isBlank() && supplied != null
                            && MessageDigest.isEqual(expected, supplied.getBytes(StandardCharsets.UTF_8)));
                })).build();
    }

    @Bean
    SecurityFilterChain apiSecurity(HttpSecurity http, JdbcClient jdbc, ObjectMapper json) throws Exception {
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
                .csrf(AbstractHttpConfigurer::disable)
                .sessionManagement(session -> session.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
                .authorizeHttpRequests(requests -> requests
                        .requestMatchers(HttpMethod.GET, "/actuator/health", "/actuator/health/**",
                                "/.well-known/*", "/f/*", "/r/*", "/t/*", "/support", "/privacy", "/terms", "/delete-account",
                                "/v1/public/templates/*").permitAll()
                        .requestMatchers("/error").permitAll()
                        .requestMatchers(HttpMethod.DELETE, "/v1/me/session").authenticated()
                        .requestMatchers("/v1/**").access((authentication, context) -> {
                            if (!(authentication.get() instanceof JwtAuthenticationToken token)) {
                                return new AuthorizationDecision(false);
                            }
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
                                if (session == null) {
                                    boolean disabled = !deletion && jdbc.sql("""
                                            select exists (select 1 from accounts
                                                where id = :account and (deleted_at is not null or suspended_at is not null))
                                            """).param("account", account).query(Boolean.class).single();
                                    return new AuthorizationDecision(!disabled);
                                }
                                boolean denied = jdbc.sql("""
                                        select (not :deletion and exists (select 1 from accounts
                                            where id = :account and (deleted_at is not null or suspended_at is not null))
                                        ) or exists (select 1 from api_session_revocations
                                            where account_id = :account and session_id = :session and expires_at > now())
                                        """).param("account", account).param("session", session).param("deletion", deletion)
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

    private static void writeProblem(ObjectMapper json, HttpServletResponse response, ProblemDetail problem)
            throws IOException {
        response.setStatus(problem.getStatus());
        response.setContentType(MediaType.APPLICATION_PROBLEM_JSON_VALUE);
        json.writeValue(response.getOutputStream(), problem);
    }
}
