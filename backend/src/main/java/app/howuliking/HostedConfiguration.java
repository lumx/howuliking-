package app.howuliking;

import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.NotBlank;
import org.hibernate.validator.constraints.URL;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Profile;
import org.springframework.validation.annotation.Validated;

@Configuration(proxyBeanMethods = false)
@Profile("deployed")
@EnableConfigurationProperties({HostedConfiguration.Endpoints.class, HostedConfiguration.Jwt.class})
class HostedConfiguration {
    @Validated
    @ConfigurationProperties("rating")
    record Endpoints(
            @NotBlank @URL(protocol = "https", regexp = "https://[^/?#\\s]+.*") String publicUrl,
            @NotBlank @URL(protocol = "https", regexp = "https://[^/?#\\s]+.*") String authAdminUrl,
            @NotBlank String authAdminToken,
            @NotBlank @Email String supportEmail) {
    }

    @Validated
    @ConfigurationProperties("spring.security.oauth2.resourceserver.jwt")
    record Jwt(
            @NotBlank @URL(protocol = "https", regexp = "https://[^/?#\\s]+.*") String issuerUri,
            @NotBlank @URL(protocol = "https", regexp = "https://[^/?#\\s]+.*") String jwkSetUri) {
    }
}
