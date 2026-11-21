package app.howuliking.media;

import java.net.URI;

import app.howuliking.BetaTelemetry;
import app.howuliking.media.MediaStorageConfiguration.ObjectStore;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;
import software.amazon.awssdk.regions.Region;
import software.amazon.awssdk.services.s3.S3Client;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;

class MediaStorageConfigurationTest {
    private final ApplicationContextRunner context = new ApplicationContextRunner()
            .withUserConfiguration(MediaStorageConfiguration.class)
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

    private ApplicationContextRunner active(String... profiles) {
        return context.withInitializer(application -> application.getEnvironment().setActiveProfiles(profiles));
    }
}
