package app.howuliking;

import java.net.http.HttpClient;
import java.time.Duration;
import java.util.List;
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
    record Owner(UUID id) {}

    @Bean
    @Order(1)
    SecurityFilterChain moderationWebSecurity(HttpSecurity http,
            @Value("${rating.moderation.single-owner:false}") boolean singleOwner,
            @Value("${rating.moderator-ids:}") String moderator,
            @Value("${rating.moderation.web.issuer}") String issuer,
            @Value("${rating.moderation.web.audience}") String audience,
            @Value("${rating.moderation.web.email}") String email) throws Exception {
        Owner owner = singleOwner && !moderator.isBlank() ? new Owner(UUID.fromString(moderator.strip())) : null;
        var decoder = accessDecoder(issuer, audience, owner == null ? "" : email.strip());
        var csrf = new CookieCsrfTokenRepository();
        csrf.setCookieName("__Host-moderation-csrf");
        csrf.setCookieCustomizer(cookie -> cookie.path("/").secure(true).httpOnly(true).sameSite("Strict"));
        AuthenticationEntryPoint denied = (request, response, failure) -> response.sendError(401);
        var provider = new JwtAuthenticationProvider(decoder);
        provider.setJwtAuthenticationConverter(token -> UsernamePasswordAuthenticationToken.authenticated(owner, null, List.of()));
        var access = new BearerTokenAuthenticationFilter(provider::authenticate);
        access.setBearerTokenResolver(request -> request.getHeader("Cf-Access-Jwt-Assertion"));
        access.setAuthenticationEntryPoint(denied);
        return http.securityMatcher(PATH, PATH + "/**")
                .csrf(config -> config.csrfTokenRepository(csrf))
                // Cloudflare adds its assertion to browser cookie requests. Keep CSRF enabled for those requests.
                .addFilterAt(access, BearerTokenAuthenticationFilter.class)
                .exceptionHandling(errors -> errors.authenticationEntryPoint(denied))
                .sessionManagement(session -> session.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
                .headers(headers -> headers
                        .referrerPolicy(policy -> policy.policy(ReferrerPolicy.NO_REFERRER))
                        .contentSecurityPolicy(csp -> csp.policyDirectives("default-src 'none'; style-src 'unsafe-inline'; "
                                + "img-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'")))
                .authorizeHttpRequests(requests -> requests.anyRequest().access((authentication, context) ->
                        new AuthorizationDecision(authentication.get().getPrincipal() instanceof Owner)))
                .build();
    }

    private static NimbusJwtDecoder accessDecoder(String issuer, String audience, String email) {
        var requests = new JdkClientHttpRequestFactory(HttpClient.newBuilder().proxy(HttpClient.Builder.NO_PROXY)
                .connectTimeout(Duration.ofSeconds(2)).build());
        requests.setReadTimeout(Duration.ofSeconds(3));
        var decoder = NimbusJwtDecoder.withJwkSetUri(issuer + "/cdn-cgi/access/certs")
                .restOperations(new RestTemplate(requests)).build();
        decoder.setJwtValidator(new DelegatingOAuth2TokenValidator<>(JwtValidators.createDefaultWithIssuer(issuer),
                new JwtClaimValidator<List<String>>("aud", values -> !audience.isBlank() && values != null && values.contains(audience)),
                new JwtClaimValidator<Object>("exp", expiry -> expiry != null),
                new JwtClaimValidator<String>("type", "app"::equals),
                new JwtClaimValidator<String>("email", value -> !email.isBlank() && email.equalsIgnoreCase(value))));
        return decoder;
    }
}
