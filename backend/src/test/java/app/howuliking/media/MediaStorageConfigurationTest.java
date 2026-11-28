package app.howuliking.media;

import java.net.URI;
import java.time.Duration;

import app.howuliking.BetaTelemetry;
import app.howuliking.OutboundTimeouts;
import app.howuliking.media.MediaStorageConfiguration.ObjectStore;
import org.junit.jupiter.api.Test;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.boot.test.context.ConfigDataApplicationContextInitializer;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;
import software.amazon.awssdk.regions.Region;
import software.amazon.awssdk.services.s3.S3Client;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;

class MediaStorageConfigurationTest {
    @TestConfiguration(proxyBeanMethods = false)
    @EnableConfigurationProperties(OutboundTimeouts.class)
    static class TimeoutsConfiguration {}

    private final ApplicationContextRunner context = new ApplicationContextRunner()
            .withUserConfiguration(MediaStorageConfiguration.class, TimeoutsConfiguration.class)
            .withInitializer(new ConfigDataApplicationContextInitializer())
            .withBean(BetaTelemetry.class, () -> mock(BetaTelemetry.class))
            .withPropertyValues(
                    "rating.storage-region=fsn1",
                    "rating.storage-bucket=fixture-photos",
                    "rating.storage-access-key=fixture",
                    "rating.storage-secret-key=fixture");

    @Test
    void localRequiresLoopback() {
        active("local").withPropertyValues("rating.storage-endpoint=http://127.0.0.1:9090")
                .run(result -> {
                    assertThat(result).hasSingleBean(ObjectStore.class).hasSingleBean(S3Client.class);
                    var settings = result.getBean(S3Client.class).serviceClientConfiguration();
                    assertThat(settings.endpointOverride()).contains(URI.create("http://127.0.0.1:9090"));
                });
        active("local").withPropertyValues("rating.storage-endpoint=https://storage.example.test")
                .run(result -> assertThat(result).hasFailed());
    }

    @Test
    void onlyTheComposeStorageClientMayUseThePrivateMockAddress() {
        String internal = "http://s3mock:9090";
        var compose = active("local", "compose").withPropertyValues("rating.storage-endpoint=" + internal);
        compose.withPropertyValues("rating.storage-upload-endpoint=http://127.0.0.1:9090")
                .run(result -> assertThat(result).hasSingleBean(ObjectStore.class));
        compose.withPropertyValues("rating.storage-upload-endpoint=" + internal)
                .run(result -> assertThat(result).hasFailed());
        active("local").withPropertyValues("rating.storage-endpoint=" + internal)
                .run(result -> assertThat(result).hasFailed());
    }

    @Test
    void storageClientUsesDeploymentTimeoutAndRejectsUnboundedTimeouts() {
        var local = active("local").withPropertyValues("rating.storage-endpoint=http://127.0.0.1:9090");
        local.withPropertyValues("RATING_STORAGE_CALL_MS=1250").run(result -> {
            var sdk = result.getBean(S3Client.class).serviceClientConfiguration();
            assertThat(sdk.overrideConfiguration().apiCallTimeout()).contains(Duration.ofMillis(1250));
        });
        local.withPropertyValues("RATING_MODERATION_READ_MS=0").run(result -> assertThat(result).hasFailed());
    }

    @Test
    void hostedRequiresHttpsAndStorageCredentials() {
        for (String profile : new String[]{"dev", "prod"}) {
            var deployed = active(profile, "deployed");
            deployed.withPropertyValues("rating.storage-endpoint=https://storage.example.test")
                    .run(result -> {
                        assertThat(result).hasSingleBean(ObjectStore.class).hasSingleBean(S3Client.class);
                        var settings = result.getBean(S3Client.class).serviceClientConfiguration();
                        assertThat(settings.endpointOverride()).contains(URI.create("https://storage.example.test"));
                        assertThat(settings.region()).isEqualTo(Region.of("fsn1"));
                    });
            deployed.withPropertyValues("rating.storage-endpoint=http://storage.example.test")
                    .run(result -> assertThat(result).hasFailed());
            deployed.withPropertyValues("rating.storage-endpoint=https://storage.example.test", "rating.storage-secret-key=")
                    .run(result -> assertThat(result).hasFailed());
        }
    }

    @Test
    void workstationUploadUsesTheApiHostAndSignsTheBucketPath() {
        active("prod", "deployed").withPropertyValues(
                "rating.storage-path-style=true", "rating.storage-endpoint=https://admin.example.test:9443",
                "rating.storage-upload-endpoint=https://api.example.test")
                .run(result -> {
                    var signer = result.getBean(software.amazon.awssdk.services.s3.presigner.S3Presigner.class);
                    var signed = signer.presignPutObject(req -> req.signatureDuration(Duration.ofMinutes(5))
                            .putObjectRequest(put -> put.bucket("fixture-photos").key("staging/file.jpg")));
                    assertThat(signed.url().getHost()).isEqualTo("api.example.test");
                    assertThat(signed.url().getPath()).isEqualTo("/fixture-photos/staging/file.jpg");
                });
    }

    private ApplicationContextRunner active(String... profiles) {
        return context.withInitializer(application -> application.getEnvironment().setActiveProfiles(profiles));
    }
}
