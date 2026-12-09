package app.howuliking.media;

import java.net.URI;
import java.time.Duration;
import java.util.List;

import app.howuliking.BetaTelemetry;
import app.howuliking.OutboundTimeouts;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.env.Environment;
import org.springframework.core.env.Profiles;
import org.springframework.validation.annotation.Validated;
import software.amazon.awssdk.auth.credentials.AwsBasicCredentials;
import software.amazon.awssdk.auth.credentials.StaticCredentialsProvider;
import software.amazon.awssdk.regions.Region;
import software.amazon.awssdk.services.s3.S3Client;

@Configuration(proxyBeanMethods = false)
@EnableConfigurationProperties(StorageClientConfiguration.Settings.class)
public class StorageClientConfiguration {
    @Validated
    @ConfigurationProperties("rating")
    record Settings(
            @NotNull URI storageEndpoint,
            URI storageUploadEndpoint,
            boolean storagePathStyle,
            @NotBlank String storageRegion,
            @NotBlank String storageBucket,
            @NotBlank String storageAccessKey,
            @NotBlank String storageSecretKey) {
    }

    @Bean
    StoredMedia storedMedia(S3Client client, Settings settings, BetaTelemetry telemetry) {
        return new StoredMedia(client, settings, telemetry);
    }

    @Bean
    S3Client storageClient(Settings settings, Environment environment, OutboundTimeouts timeouts) {
        boolean local = environment.acceptsProfiles(Profiles.of("local & !deployed"));
        URI endpoint = settings.storageEndpoint();
        boolean compose = environment.matchesProfiles("local & compose & !deployed");
        validateOrigin(endpoint, local, compose && URI.create("http://s3mock:9090").equals(endpoint));
        if (settings.storageUploadEndpoint() != null) validateOrigin(settings.storageUploadEndpoint(), local, false);

        return S3Client.builder()
                .endpointOverride(endpoint)
                .region(Region.of(settings.storageRegion()))
                .forcePathStyle(local || settings.storagePathStyle())
                .credentialsProvider(StaticCredentialsProvider.create(
                        AwsBasicCredentials.create(settings.storageAccessKey(), settings.storageSecretKey())))
                .overrideConfiguration(options -> options.apiCallTimeout(Duration.ofMillis(timeouts.storageCallMs())))
                .build();
    }

    private static void validateOrigin(URI endpoint, boolean local, boolean internalMock) {
        String host = endpoint.getHost();
        boolean validOrigin = host != null && endpoint.getUserInfo() == null && endpoint.getQuery() == null
                && endpoint.getFragment() == null && (endpoint.getPath().isEmpty() || endpoint.getPath().equals("/"));
        boolean https = "https".equalsIgnoreCase(endpoint.getScheme());
        boolean loopback = host != null && List.of("localhost", "127.0.0.1", "[::1]").stream()
                .anyMatch(host::equalsIgnoreCase);
        boolean allowed = local ? (loopback || internalMock) && (https || "http".equalsIgnoreCase(endpoint.getScheme())) : https;
        if (!validOrigin || !allowed) {
            throw new IllegalArgumentException("Invalid storage origin for the active profile: check the endpoint scheme and host.");
        }
    }

}
