package app.howuliking.media;

import java.net.URI;
import java.time.Duration;
import java.util.List;
import java.util.UUID;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Profile;
import org.springframework.core.env.Environment;
import org.springframework.core.env.Profiles;
import org.springframework.validation.annotation.Validated;
import software.amazon.awssdk.auth.credentials.AwsBasicCredentials;
import software.amazon.awssdk.auth.credentials.StaticCredentialsProvider;
import software.amazon.awssdk.core.sync.RequestBody;
import software.amazon.awssdk.regions.Region;
import software.amazon.awssdk.services.rekognition.RekognitionClient;
import software.amazon.awssdk.services.s3.S3Client;

@Configuration(proxyBeanMethods = false)
@EnableConfigurationProperties(MediaStorageConfiguration.Settings.class)
class MediaStorageConfiguration {
    @Validated
    @ConfigurationProperties("rating")
    record Settings(
            @NotNull URI storageEndpoint,
            @NotBlank String storageRegion,
            @NotBlank String storageBucket,
            @NotBlank String storageAccessKey,
            @NotBlank String storageSecretKey) {
    }

    @Bean
    S3Client storageClient(Settings settings, Environment environment) {
        boolean local = environment.acceptsProfiles(Profiles.of("local & !deployed"));
        URI endpoint = settings.storageEndpoint();
        String host = endpoint.getHost();
        boolean validOrigin = host != null && endpoint.getUserInfo() == null && endpoint.getQuery() == null
                && endpoint.getFragment() == null && (endpoint.getPath().isEmpty() || endpoint.getPath().equals("/"));
        boolean https = "https".equalsIgnoreCase(endpoint.getScheme());
        boolean loopback = host != null && List.of("localhost", "127.0.0.1", "[::1]").stream()
                .anyMatch(host::equalsIgnoreCase);
        if (!validOrigin || (local ? !loopback || (!https && !"http".equalsIgnoreCase(endpoint.getScheme())) : !https)) {
            throw new IllegalArgumentException("Storage endpoint must be a loopback origin locally or an HTTPS origin when deployed.");
        }

        return S3Client.builder()
                .endpointOverride(endpoint)
                .region(Region.of(settings.storageRegion()))
                .forcePathStyle(local)
                .credentialsProvider(StaticCredentialsProvider.create(
                        AwsBasicCredentials.create(settings.storageAccessKey(), settings.storageSecretKey())))
                .overrideConfiguration(options -> options.apiCallTimeout(Duration.ofSeconds(8)))
                .build();
    }

    @Bean
    ObjectStore s3Store(S3Client s3, Settings settings) {
        return new ObjectStore(s3, settings.storageBucket());
    }

    @Bean
    @Profile("deployed")
    RekognitionClient rekognition(@Value("${rating.moderation-region}") String region) {
        return RekognitionClient.builder().region(Region.of(region))
                .overrideConfiguration(options -> options.apiCallTimeout(Duration.ofSeconds(8))).build();
    }

    record ObjectStore(S3Client client, String bucket) {
        void put(UUID id, boolean thumbnail, byte[] data) {
            client.putObject(request -> request.bucket(bucket).key(key(id, thumbnail)).contentType("image/jpeg"),
                    RequestBody.fromBytes(data));
        }

        byte[] get(UUID id, boolean thumbnail) {
            return client.getObjectAsBytes(request -> request.bucket(bucket).key(key(id, thumbnail))).asByteArray();
        }

        void delete(UUID id, boolean thumbnail) {
            client.deleteObject(request -> request.bucket(bucket).key(key(id, thumbnail)));
        }

        private static String key(UUID id, boolean thumbnail) {
            return id + (thumbnail ? "-thumbnail.jpg" : ".jpg");
        }
    }
}
