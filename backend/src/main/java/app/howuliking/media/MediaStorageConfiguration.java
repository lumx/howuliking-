package app.howuliking.media;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Duration;
import java.util.LinkedHashMap;
import java.util.UUID;
import java.util.regex.Pattern;

import app.howuliking.BetaTelemetry;
import app.howuliking.generated.model.MediaUploadFile;
import app.howuliking.generated.model.MediaUploadTransfer;
import app.howuliking.generated.model.MediaUploadTransfer.VariantEnum;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Import;
import org.springframework.core.env.Environment;
import org.springframework.core.env.Profiles;
import software.amazon.awssdk.core.sync.RequestBody;
import software.amazon.awssdk.core.exception.SdkClientException;
import software.amazon.awssdk.services.s3.S3Client;
import software.amazon.awssdk.services.s3.S3Configuration;
import software.amazon.awssdk.services.s3.model.S3Exception;
import software.amazon.awssdk.services.s3.model.ListObjectsV2Response;
import software.amazon.awssdk.services.s3.presigner.S3Presigner;

import static app.howuliking.media.StoredMedia.APPROVED;
import static app.howuliking.media.StoredMedia.key;
import static app.howuliking.media.StoredMedia.stagingKey;

@Configuration(proxyBeanMethods = false)
@Import(StorageClientConfiguration.class)
public class MediaStorageConfiguration {
    @Bean
    S3Presigner storagePresigner(S3Client s3, StorageClientConfiguration.Settings settings, Environment environment) {
        var config = s3.serviceClientConfiguration();
        return S3Presigner.builder().endpointOverride(settings.storageUploadEndpoint() == null
                        ? settings.storageEndpoint() : settings.storageUploadEndpoint())
                .region(config.region()).credentialsProvider(config.credentialsProvider())
                .serviceConfiguration(S3Configuration.builder()
                        .pathStyleAccessEnabled(settings.storagePathStyle() || environment.acceptsProfiles(Profiles.of("local & !deployed")))
                        .build()).build();
    }

    @Bean
    ObjectStore s3Store(S3Client s3, S3Presigner presigner, StorageClientConfiguration.Settings settings,
            BetaTelemetry telemetry, StoredMedia storedMedia) {
        return new ObjectStore(s3, presigner, settings.storageBucket(), telemetry, storedMedia);
    }

    record ObjectStore(S3Client client, S3Presigner presigner, String bucket, BetaTelemetry telemetry, StoredMedia storedMedia) {
        // Match only the canonical object names emitted by StoredMedia.key.
        static Pattern photoKey(String prefix) {
            return Pattern.compile(Pattern.quote(prefix)
                    + "([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})(?:-thumbnail)?[.]jpg");
        }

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
            return observationBytes(id, thumbnail, variant, true);
        }

        byte[] observationBytes(UUID id, boolean thumbnail, PreparedJpeg variant, boolean approved) {
            return telemetry.measure("s3.get", () -> {
                try (var body = client.getObject(request -> request.bucket(bucket).key(key(id, thumbnail, approved)))) {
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

        void deletePhoto(UUID id, boolean hasThumbnail, boolean approved) {
            storedMedia.delete(id, false, approved);
            if (hasThumbnail) storedMedia.delete(id, true, approved);
        }

        void deleteKey(String key) {
            storedMedia.deleteKey(key);
        }

        ListObjectsV2Response approvedObjects(String afterKey) {
            return telemetry.measure("s3.list_approved", () -> client.listObjectsV2(
                    request -> request.bucket(bucket).prefix(APPROVED).maxKeys(100).startAfter(afterKey.isEmpty() ? null : afterKey)));
        }
    }
}
