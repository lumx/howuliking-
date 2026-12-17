package app.howuliking;

import java.net.http.HttpClient;
import java.time.Duration;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.annotation.Order;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.authorization.AuthorizationDecision;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.oauth2.core.DelegatingOAuth2TokenValidator;
import org.springframework.security.oauth2.jwt.JwtClaimValidator;
import org.springframework.security.oauth2.jwt.JwtValidators;
import org.springframework.security.oauth2.jwt.NimbusJwtDecoder;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationProvider;
import org.springframework.security.oauth2.server.resource.web.authentication.BearerTokenAuthenticationFilter;
import org.springframework.security.web.AuthenticationEntryPoint;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.csrf.CookieCsrfTokenRepository;
import org.springframework.security.web.header.writers.ReferrerPolicyHeaderWriter.ReferrerPolicy;
import org.springframework.web.client.RestTemplate;

@Configuration(proxyBeanMethods = false)
@ConditionalOnProperty(name = "rating.moderation.web.enabled", havingValue = "true")
class ModerationWebAccess {
    static final String PATH = "/moderation-console";
    record Reviewer(UUID id) {}

    @Bean
    @Order(1)
    SecurityFilterChain moderationWebSecurity(HttpSecurity http,
            ModerationAccess policy,
            @Value("${rating.moderation.web.reviewers:}") String mappings,
            @Value("${rating.moderation.web.issuer}") String issuer,
            @Value("${rating.moderation.web.audience}") String audience,
            @Value("${rating.moderation.web.email}") String email) throws Exception {
        Map<String, Reviewer> reviewers = policy.publicAdmission()
                ? reviewers(mappings, policy.moderators())
                : policy.singleOwner() && policy.moderators().size() == 1 && !email.isBlank()
                        ? Map.of(normalize(email), new Reviewer(policy.moderators().iterator().next()))
                        : Map.of();
        var decoder = accessDecoder(issuer, audience, reviewers.keySet());
        var csrf = new CookieCsrfTokenRepository();
        csrf.setCookieName("__Host-moderation-csrf");
        csrf.setCookieCustomizer(cookie -> cookie.path("/").secure(true).httpOnly(true).sameSite("Strict"));
        AuthenticationEntryPoint denied = (request, response, failure) -> response.sendError(401);
        var provider = new JwtAuthenticationProvider(decoder);
        provider.setJwtAuthenticationConverter(token -> UsernamePasswordAuthenticationToken.authenticated(
                reviewers.get(normalize(token.getClaimAsString("email"))), null, List.of()));
        var access = new BearerTokenAuthenticationFilter(provider::authenticate);
        access.setBearerTokenResolver(request -> request.getHeader("Cf-Access-Jwt-Assertion"));
        access.setAuthenticationEntryPoint(denied);
        String[] routes = policy.publicAdmission()
                ? new String[]{PATH, PATH + "/**", "/v1/moderation", "/v1/moderation/**"}
                : new String[]{PATH, PATH + "/**"};
        return http.securityMatcher(routes)
                .csrf(config -> config.csrfTokenRepository(csrf))
                // Cloudflare adds its assertion to browser cookie requests. Keep CSRF enabled for those requests.
                .addFilterAt(access, BearerTokenAuthenticationFilter.class)
                .exceptionHandling(errors -> errors.authenticationEntryPoint(denied))
                .sessionManagement(session -> session.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
                .headers(headers -> headers
                        .referrerPolicy(headersPolicy -> headersPolicy.policy(ReferrerPolicy.NO_REFERRER))
                        .contentSecurityPolicy(csp -> csp.policyDirectives("default-src 'none'; style-src 'unsafe-inline'; "
                                + "img-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'")))
                .authorizeHttpRequests(requests -> requests.anyRequest().access((authentication, context) ->
                        new AuthorizationDecision(authentication.get().getPrincipal() instanceof Reviewer)))
                .build();
    }

    private static String normalize(String email) {
        return email.strip().toLowerCase(Locale.ROOT);
    }

    static Map<String, Reviewer> reviewers(String mappings, Set<UUID> allowed) {
        var result = new HashMap<String, Reviewer>();
        var assigned = new HashSet<UUID>();
        for (String pair : mappings.split(",", -1)) {
            String[] parts = pair.split("=", 2);
            if (parts.length != 2 || !parts[0].strip().matches("[^@\\s]+@[^@\\s]+")) {
                throw new IllegalArgumentException("Expected a reviewer email and account ID per mapping.");
            }
            UUID id;
            try {
                id = UUID.fromString(parts[1].strip());
            } catch (IllegalArgumentException invalid) {
                throw new IllegalArgumentException("Invalid reviewer account ID.");
            }
            if (!allowed.contains(id) || !assigned.add(id)
                    || result.putIfAbsent(normalize(parts[0]), new Reviewer(id)) != null) {
                throw new IllegalArgumentException("Reviewer mappings must be unique and allowlisted.");
            }
        }
        return Map.copyOf(result);
    }

    private static NimbusJwtDecoder accessDecoder(String issuer, String audience, Set<String> emails) {
        var requests = new JdkClientHttpRequestFactory(HttpClient.newBuilder().proxy(HttpClient.Builder.NO_PROXY)
                .connectTimeout(Duration.ofSeconds(2)).build());
        requests.setReadTimeout(Duration.ofSeconds(3));
        var decoder = NimbusJwtDecoder.withJwkSetUri(issuer + "/cdn-cgi/access/certs")
                .restOperations(new RestTemplate(requests)).build();
        decoder.setJwtValidator(new DelegatingOAuth2TokenValidator<>(JwtValidators.createDefaultWithIssuer(issuer),
                new JwtClaimValidator<List<String>>("aud", values -> !audience.isBlank() && values != null && values.contains(audience)),
                new JwtClaimValidator<Object>("exp", expiry -> expiry != null),
                new JwtClaimValidator<String>("type", "app"::equals),
                new JwtClaimValidator<Object>("email", value -> value instanceof String email && emails.contains(normalize(email)))));
        return decoder;
    }
}
