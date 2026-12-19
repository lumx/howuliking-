package app.howuliking;

import java.net.URI;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.util.UUID;

import app.howuliking.media.UploadWebhook;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.test.context.TestPropertySource;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@TestPropertySource(properties = {"rating.photo-webhook.enabled=true", "rating.photo-webhook.port=0",
        "rating.photo-webhook.token=private-synthetic-webhook-fixture-only"})
class UploadWebhookFlowTest extends AppFlowFixture {
    @Autowired UploadWebhook listener;

    @Test void signedPutWakesOnlyThroughPrivatePortAndExportsAggregateOutcomes() throws Exception {
        var owner = profile("hookowner");
        var data = jpeg(160, 160);
        var job = parseUpload(http.perform(reserveUpload(owner, UUID.randomUUID(), "AVATAR", data, null))
                .andExpect(status().isAccepted()).andReturn());
        transfer(job, data, null);
        assertThat(callback(port, job.getId())).isBetween(400, 499);
        assertThat(callback(listener.port(), job.getId())).isEqualTo(204);
        assertThat(awaitUpload(owner, job.getId()).getStatus().name()).isEqualTo("SUCCEEDED");
        assertThat(callback(listener.port(), job.getId())).isEqualTo(204);
        var request = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + "/actuator/prometheus"))
                .header("Authorization", "Bearer metrics-fixture-only").build();
        var scrape = uploadHttp.send(request, HttpResponse.BodyHandlers.ofString());
        assertThat(scrape.statusCode()).isEqualTo(200);
        assertThat(scrape.body()).containsPattern("rating_photo_webhook_total\\{[^}]*outcome=\"ready\"[^}]*} 1[.]0")
                .containsPattern("rating_photo_webhook_total\\{[^}]*outcome=\"ignored\"[^}]*} 1[.]0")
                .doesNotContain(job.getId().toString());
    }

    @Test void aLostCallbackStillCompletesThroughTheSweep() throws Exception {
        var owner = profile("sweepfallback");
        var data = jpeg(160, 160);
        var job = parseUpload(http.perform(reserveUpload(owner, UUID.randomUUID(), "AVATAR", data, null))
                .andExpect(status().isAccepted()).andReturn());
        assertThat(jdbc.sql("select next_attempt_at > now() from media_uploads where id=:id")
                .param("id", job.getId()).query(Boolean.class).single()).isTrue();
        transfer(job, data, null);
        assertThat(awaitUpload(owner, job.getId()).getStatus().name()).isEqualTo("SUCCEEDED");
    }

    private int callback(int target, UUID id) throws Exception {
        var uri = URI.create("http://127.0.0.1:" + target + "/internal/storage/upload");
        var request = HttpRequest.newBuilder(uri).header("Authorization", "Bearer private-synthetic-webhook-fixture-only")
                .POST(HttpRequest.BodyPublishers.ofString("""
                        {"event_type":"create","key":"/buckets/%s/staging/%s.jpg"}
                        """.formatted(PHOTO_BUCKET, id))).build();
        return uploadHttp.send(request, HttpResponse.BodyHandlers.discarding()).statusCode();
    }
}
