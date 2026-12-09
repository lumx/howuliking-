package app.howuliking.media;

import java.io.IOException;
import java.io.OutputStream;
import java.util.UUID;

import app.howuliking.BetaTelemetry;
import software.amazon.awssdk.services.s3.S3Client;

class StoredMedia {
    static final String APPROVED = "approved/";
    private final S3Client client;
    private final String bucket;
    private final BetaTelemetry telemetry;

    StoredMedia(S3Client client, StorageClientConfiguration.Settings settings, BetaTelemetry telemetry) {
        this.client = client;
        this.bucket = settings.storageBucket();
        this.telemetry = telemetry;
    }

    void copyTo(UUID id, boolean approved, OutputStream output) throws IOException {
        try (var body = client.getObject(request -> request.bucket(bucket).key(key(id, false, approved)))) {
            try {
                body.transferTo(output);
            } catch (IOException | RuntimeException failure) {
                body.abort();
                throw failure;
            }
        }
    }

    void delete(UUID id, boolean thumbnail, boolean approved) {
        deleteKey(key(id, thumbnail, approved));
    }

    void deleteStaging(UUID id, boolean thumbnail) {
        deleteKey(stagingKey(id, thumbnail));
    }

    void deleteKey(String key) {
        telemetry.measure("s3.delete", () -> client.deleteObject(request -> request.bucket(bucket).key(key)));
    }

    static String stagingKey(UUID id, boolean thumbnail) {
        return "staging/" + key(id, thumbnail, false);
    }

    static String key(UUID id, boolean thumbnail, boolean approved) {
        return (approved ? APPROVED : "") + id + (thumbnail ? "-thumbnail.jpg" : ".jpg");
    }
}
