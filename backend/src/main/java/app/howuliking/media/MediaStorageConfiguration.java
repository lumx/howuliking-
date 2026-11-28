package app.howuliking.media;

import java.io.IOException;
import java.net.URI;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Duration;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.UUID;

import app.howuliking.BetaTelemetry;
import app.howuliking.OutboundTimeouts;
import app.howuliking.generated.model.MediaUploadFile;
import app.howuliking.generated.model.MediaUploadTransfer;
import app.howuliking.generated.model.MediaUploadTransfer.VariantEnum;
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
import software.amazon.awssdk.core.sync.RequestBody;
import software.amazon.awssdk.core.exception.SdkClientException;
import software.amazon.awssdk.regions.Region;
import software.amazon.awssdk.services.s3.S3Client;
import software.amazon.awssdk.services.s3.S3Configuration;
import software.amazon.awssdk.services.s3.model.S3Exception;
import software.amazon.awssdk.services.s3.model.ListObjectsV2Response;
import software.amazon.awssdk.services.s3.presigner.S3Presigner;

@Configuration(proxyBeanMethods = false)
@EnableConfigurationProperties(MediaStorageConfiguration.Settings.class)
class MediaStorageConfiguration {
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

    @Bean
    S3Presigner storagePresigner(S3Client s3, Settings settings, Environment environment) {
        var config = s3.serviceClientConfiguration();
        return S3Presigner.builder().endpointOverride(settings.storageUploadEndpoint() == null
                        ? settings.storageEndpoint() : settings.storageUploadEndpoint())
                .region(config.region()).credentialsProvider(config.credentialsProvider())
                .serviceConfiguration(S3Configuration.builder()
                        .pathStyleAccessEnabled(settings.storagePathStyle() || environment.acceptsProfiles(Profiles.of("local & !deployed")))
                        .build()).build();
    }

    @Bean
    ObjectStore s3Store(S3Client s3, S3Presigner presigner, Settings settings, BetaTelemetry telemetry) {
        return new ObjectStore(s3, presigner, settings.storageBucket(), telemetry);
    }

    record ObjectStore(S3Client client, S3Presigner presigner, String bucket, BetaTelemetry telemetry) {
        private static final String APPROVED = "approved/";

        MediaUploadTransfer sign(UUID id, boolean thumbnail, MediaUploadFile file, Duration validity) {
            var signed = telemetry.measure("s3.sign_put", () -> presigner.presignPutObject(request -> request.signatureDuration(validity)
                    .putObjectRequest(put -> put.bucket(bucket).key(stagingKey(id, thumbnail))
                            .contentType("image/jpeg").contentLength(file.getByteLength().longValue())
                            .checksumSHA256(file.getSha256()))));
            var headers = new LinkedHashMap<String, String>();
            signed.signedHeaders().forEach((name, values) -> {
                if (!name.equalsIgnoreCase("host")) headers.put(name, String.join(",", values));
            });
            return new MediaUploadTransfer(thumbnail ? VariantEnum.THUMBNAIL : VariantEnum.DETAIL,
                    signed.url().toExternalForm(), headers);
        }

        boolean staged(UUID id, boolean thumbnail) {
            try {
                telemetry.measure("s3.head", () -> client.headObject(
                        request -> request.bucket(bucket).key(stagingKey(id, thumbnail))));
                return true;
            } catch (S3Exception failure) {
                if (failure.statusCode() == 404) return false;
                throw failure;
            }
        }

        byte[] readStaging(UUID id, boolean thumbnail, int length, Path destination) {
            return telemetry.measure("s3.read_staging", () -> readChecked(id, thumbnail, length, destination));
        }

        private byte[] readChecked(UUID id, boolean thumbnail, int length, Path destination) {
            boolean complete = false;
            try (var body = client.getObject(request -> request.bucket(bucket).key(stagingKey(id, thumbnail)))) {
                var digest = MessageDigest.getInstance("SHA-256");
                if (body.response().contentLength() != length || !"image/jpeg".equals(body.response().contentType())) {
                    body.abort();
                    throw PreparedJpeg.invalid();
                }
                try (var output = Files.newOutputStream(destination, StandardOpenOption.CREATE_NEW,
                        StandardOpenOption.WRITE)) {
                    byte[] buffer = new byte[Math.min(64 * 1024, Math.max(1, length))];
                    int remaining = length;
                    while (remaining > 0) {
                        int count = body.read(buffer, 0, Math.min(buffer.length, remaining));
                        if (count < 0) throw PreparedJpeg.invalid();
                        if (count == 0) continue;
                        output.write(buffer, 0, count);
                        digest.update(buffer, 0, count);
                        remaining -= count;
                    }
                    if (body.read() != -1) {
                        body.abort();
                        throw PreparedJpeg.invalid();
                    }
                }
                complete = true;
                return digest.digest();
            } catch (NoSuchAlgorithmException failure) {
                throw new IllegalStateException("SHA-256 unavailable", failure);
            } catch (IOException failure) {
                throw SdkClientException.create("Staged photo read interrupted", failure);
            } finally {
                if (!complete) {
                    try {
                        Files.deleteIfExists(destination);
                    } catch (IOException ignored) {
                        // The original storage error is more useful to the retry path.
                    }
                }
            }
        }

        void putApproved(UUID id, boolean thumbnail, Path data) {
            telemetry.measure("s3.put_approved", () -> client.putObject(
                    request -> request.bucket(bucket).key(key(id, thumbnail, true)).contentType("image/jpeg"),
                    RequestBody.fromFile(data)));
        }

        byte[] get(UUID id, boolean thumbnail, boolean approved) {
            return telemetry.measure("s3.get", () -> client.getObjectAsBytes(
                    request -> request.bucket(bucket).key(key(id, thumbnail, approved))).asByteArray());
        }

        byte[] observationBytes(UUID id, boolean thumbnail, PreparedJpeg variant) {
            return telemetry.measure("s3.get", () -> {
                try (var body = client.getObject(request -> request.bucket(bucket).key(key(id, thumbnail, true)))) {
                    long length = body.response().contentLength();
                    if (length <= 0 || length > Integer.MAX_VALUE) {
                        body.abort();
                        throw PreparedJpeg.invalid();
                    }
                    variant.validateLength((int) length);
                    byte[] bytes = body.readNBytes((int) length + 1);
                    if (bytes.length != length) throw PreparedJpeg.invalid();
                    return bytes;
                } catch (IOException failure) {
                    throw SdkClientException.create("Observation read interrupted", failure);
                }
            });
        }

        void delete(UUID id, boolean thumbnail, boolean approved) {
            deleteKey(key(id, thumbnail, approved));
        }

        void deleteStaging(UUID id, boolean thumbnail) {
            deleteKey(stagingKey(id, thumbnail));
        }

        ListObjectsV2Response approvedObjects(String continuation) {
            return telemetry.measure("s3.list_approved", () -> client.listObjectsV2(
                    request -> request.bucket(bucket).prefix(APPROVED).maxKeys(100).continuationToken(continuation)));
        }

        void deleteKey(String key) {
            telemetry.measure("s3.delete", () -> client.deleteObject(request -> request.bucket(bucket).key(key)));
        }

        private static String stagingKey(UUID id, boolean thumbnail) {
            return "staging/" + key(id, thumbnail, false);
        }

        private static String key(UUID id, boolean thumbnail, boolean approved) {
            return (approved ? APPROVED : "") + id + (thumbnail ? "-thumbnail.jpg" : ".jpg");
        }
    }
}
