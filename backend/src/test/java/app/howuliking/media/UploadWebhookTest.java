package app.howuliking.media;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.util.UUID;

import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.ObjectMapper;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;

class UploadWebhookTest {
    private final MediaUploadJob uploads = mock(MediaUploadJob.class);
    private final SimpleMeterRegistry meters = new SimpleMeterRegistry();
    private final String secret = UUID.randomUUID().toString();
    private final UploadWebhook hook = new UploadWebhook(uploads, new ObjectMapper(), meters, "photos", secret, "127.0.0.1", 0);

    @Test void verifiesPathCredentialAndEventBeforeWaking() throws Exception {
        UUID id = UUID.randomUUID();
        String body = """
                {"event_type":"create","key":"/buckets/photos/staging/%s.jpg","message":{}}
                """.formatted(id);
        when(uploads.transferReady(id)).thenReturn(true, false).thenThrow(new IllegalStateException());
        try (var client = HttpClient.newHttpClient()) {
            hook.start();
            var url = "http://127.0.0.1:" + hook.port() + "/internal/storage/upload";
            assertThat(send(client, url, "wrong", body)).isEqualTo(403);
            assertThat(send(client, url + "/extra", secret, body)).isEqualTo(403);
            for (String invalid : new String[]{"{", "", "x".repeat(65537), body.replace("create", "delete"),
                    body.replace("photos", "other"), body.replace("staging", "approved"), body.replace(".jpg", "/x.jpg")})
                assertThat(send(client, url, secret, invalid)).isEqualTo(400);
            verifyNoInteractions(uploads);
            assertThat(send(client, url, secret, body)).isEqualTo(204);
            assertThat(send(client, url, secret, body)).isEqualTo(204);
            assertThat(send(client, url, secret, body.replace("create", "update").replace(".jpg", "-thumbnail.jpg")))
                    .isEqualTo(503);
            verify(uploads, times(3)).transferReady(id);
            for (String outcome : new String[]{"ready", "ignored", "denied", "invalid", "error"})
                assertThat(meters.get("rating.photo.webhook").tag("outcome", outcome).counter().count()).isPositive();
        } finally {
            hook.stop();
        }
    }

    private int send(HttpClient client, String url, String token, String body) throws Exception {
        return client.send(HttpRequest.newBuilder(URI.create(url)).header("Authorization", "Bearer " + token)
                .POST(HttpRequest.BodyPublishers.ofString(body)).build(), HttpResponse.BodyHandlers.discarding()).statusCode();
    }
}
