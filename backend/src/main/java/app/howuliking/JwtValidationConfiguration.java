package app.howuliking;

import java.time.DateTimeException;
import java.util.UUID;

import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.security.oauth2.core.OAuth2Error;
import org.springframework.security.oauth2.core.OAuth2TokenValidator;
import org.springframework.security.oauth2.core.OAuth2TokenValidatorResult;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.jwt.JwtTimestampValidator;

/**
 * Adds the application-specific checks to Spring Boot's resource-server decoder.
 *
 * <p>The decoder itself remains Boot/Spring Security's Nimbus decoder so that
 * issuer discovery, configured algorithms, audience checks, and JWKS refresh
 * retain their standard behavior.</p>
 */
@Configuration(proxyBeanMethods = false)
class JwtValidationConfiguration {
    @Bean
    OAuth2TokenValidator<Jwt> requiredJwtTimestampValidator() {
        var validator = new JwtTimestampValidator();
        validator.setAllowEmptyExpiryClaim(false);
        return validator;
    }

    @Bean
    OAuth2TokenValidator<Jwt> revocableSessionValidator() {
        return jwt -> {
            try {
                SessionRevocations.sessionId(jwt);
                SessionRevocations.sessionEnd(jwt);
                return OAuth2TokenValidatorResult.success();
            } catch (IllegalArgumentException | DateTimeException invalid) {
                return OAuth2TokenValidatorResult.failure(new OAuth2Error("invalid_token"));
            }
        };
    }

    @Bean
    OAuth2TokenValidator<Jwt> uuidSubjectValidator() {
        return jwt -> {
            String subject = jwt.getSubject();
            if (subject != null) {
                try {
                    if (UUID.fromString(subject).toString().equalsIgnoreCase(subject)) {
                        return OAuth2TokenValidatorResult.success();
                    }
                } catch (IllegalArgumentException ignored) {
                    // Fall through to the generic invalid-token result.
                }
            }
            return OAuth2TokenValidatorResult.failure(new OAuth2Error(
                    "invalid_token", "sub must be a UUID", "https://www.rfc-editor.org/rfc/rfc7519"));
        };
    }
}
