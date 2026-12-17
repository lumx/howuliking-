package app.howuliking;

import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Base64;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.TimeUnit;
import javax.imageio.ImageIO;

import app.howuliking.generated.model.MediaUploadStatus;
import app.howuliking.media.ImageObservation;
import app.howuliking.media.MediaService;
import app.howuliking.media.OpenModerateClient;
import app.howuliking.rounds.RoundSummaries;
import org.junit.jupiter.api.BeforeEach;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistrar;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.test.web.servlet.request.RequestPostProcessor;
import org.testcontainers.containers.GenericContainer;
import org.testcontainers.containers.wait.strategy.Wait;
import software.amazon.awssdk.services.s3.S3Client;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.contains;
import static org.hamcrest.Matchers.not;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.when;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@Import({PostgresTestConfiguration.class, AppFlowFixture.Storage.class})
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, properties = {
        // These tests inspect server-wide sessions or provision worker roles.
        "test.postgres.templates=false",
        "rating.ios-app-id=TEST123456.com.howuliking.app.local",
        "rating.android-package-id=com.howuliking.app.dev",
        "rating.android-cert-sha256=ab:ab:ab:ab:ab:ab:ab:ab:ab:ab:ab:ab:ab:ab:ab:ab:ab:ab:ab:ab:ab:ab:ab:ab:ab:ab:ab:ab:ab:ab:ab:ab",
        "rating.install-url=https://install.example.test",
        "logging.file.name=",
        "rating.scrape-token=metrics-fixture-only",
        "rating.photo-poll-ms=100",
        // PhotoPublicationTest advances the shared storage cursor explicitly, one page at a time.
        "rating.photo-reconciliation-initial-delay-ms=3600000",
        "rating.round-summary-poll-ms=3600000",
        "rating.photo-workers=8",
        "spring.datasource.hikari.maximum-pool-size=8"
})
@ActiveProfiles("local")
abstract class AppFlowFixture extends ApiMvcFixture {
    static final String PHOTO_BUCKET = "fixture-photos";

    @TestConfiguration(proxyBeanMethods = false)
    static class Storage {
        @Bean(initMethod = "start", destroyMethod = "stop")
        GenericContainer<?> objectStorage() {
            return BetaTestImages.objectStorage()
                    .withEnv("COM_ADOBE_TESTING_S3MOCK_STORE_INITIAL_BUCKETS", PHOTO_BUCKET)
                    .withExposedPorts(9090)
                    .waitingFor(Wait.forHttp("/" + PHOTO_BUCKET));
        }

        @Bean
        DynamicPropertyRegistrar storageProperties(@Qualifier("objectStorage") GenericContainer<?> objectStorage) {
            return properties -> {
                properties.add("rating.storage-endpoint", () -> "http://" + objectStorage.getHost()
                        + ":" + objectStorage.getMappedPort(9090));
                properties.add("rating.storage-bucket", () -> PHOTO_BUCKET);
            };
        }
    }

    @Autowired RoundSummaries roundSummaries;
    @Autowired RequestDiagnostics diagnostics;
    @Autowired AccountErasureJobs deletions;
    @Autowired MediaService media;
    @LocalServerPort int port;
    @MockitoBean OpenModerateClient moderation;
    @MockitoSpyBean S3Client storage;

    static final HttpClient uploadHttp = HttpClient.newHttpClient();
    @BeforeEach
    void mvc() {
        when(moderation.observe(any(Path.class))).thenAnswer(invocation -> checkedObservation(true));
        configureHttp(diagnostics, context.getBean(ConditionalResponse.class));
    }

    static byte[] jpeg(int width, int height) throws Exception {
        var bytes = new ByteArrayOutputStream();
        ImageIO.write(new BufferedImage(width, height, BufferedImage.TYPE_INT_RGB), "jpeg", bytes);
        return bytes.toByteArray();
    }

    static byte[] readStaged(Path path) {
        try {
            return java.nio.file.Files.readAllBytes(path);
        } catch (java.io.IOException failure) {
            throw new AssertionError(failure);
        }
    }

    List<UUID> seedFriends(UUID owner, int count) {
        int batchSize = 1_000;
        var friends = new ArrayList<UUID>();
        for (int seeded = 0; seeded < count;) {
            int end = seeded + Math.min(batchSize, count - seeded);
            friends.addAll(jdbc.sql("""
                    with created as (
                        insert into accounts(id, auth_subject, username, display_name)
                        select id, id::text, left(cast(:owner as text),8) || '_fixture' || n, 'Same name' from
                            (select n, gen_random_uuid() id from generate_series(:start, :end) n) seed
                        returning id
                    )
                    insert into friendships(user_id, friend_id) select :owner, id from created returning friend_id
                    """).param("owner", owner).param("start", seeded + 1).param("end", end).query(UUID.class).list());
            seeded = end;
        }
        return friends;
    }

    void seedHostedRounds(UUID host, int count) {
        jdbc.sql("""
                with photos as (
                    insert into media_assets(id, owner_id, kind)
                    select gen_random_uuid(), :host, 'ROUND' from generate_series(1, :count) returning id
                ), created as (
                    insert into rounds (owner_id, asset_id, title, created_at, closes_at)
                    select :host, id, 'Fixture ' || n, now() - n * interval '1 second', now() + interval '1 day'
                    from (select id, row_number() over () n from photos) seed returning id
                )
                insert into round_summaries (round_id, invited_count, voted_count, score_count, score_total, question_totals)
                select id, 0, 0, 0, 0, '{}' from created
                """).param("host", host).param("count", count).update();
    }

    MockHttpServletRequestBuilder reserveUpload(
            UUID owner, UUID key, String kind, byte[] detail, byte[] thumbnail) throws Exception {
        return reserveUpload(owner, key, kind, detail, thumbnail, null);
    }

    MockHttpServletRequestBuilder reserveUpload(
            UUID owner, UUID key, String kind, byte[] detail, byte[] thumbnail, Map<String, Object> round) throws Exception {
        var body = new HashMap<String, Object>();
        body.put("kind", kind);
        body.put("detail", descriptor(detail));
        if (thumbnail != null) body.put("thumbnail", descriptor(thumbnail));
        if (round != null) body.put("round", round);
        return post("/v1/media/uploads").with(as(owner)).header("Idempotency-Key", key)
                .contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(body));
    }

    static Map<String, Object> queuedRound(String key, List<UUID> friends, List<String> groups) {
        return Map.of("publishKey", key, "title", "Karaoke", "questions", List.of("Song choice", "Performance"),
                "recipients", Map.of("friendIds", friends, "groupIds", groups));
    }

    static Map<String, Object> descriptor(byte[] data) throws Exception {
        return Map.of("byteLength", data.length, "sha256", Base64.getEncoder().encodeToString(
                MessageDigest.getInstance("SHA-256").digest(data)));
    }

    MediaUploadStatus parseUpload(MvcResult response) throws Exception {
        return json.readValue(response.getResponse().getContentAsString(), MediaUploadStatus.class);
    }

    void transfer(MediaUploadStatus job, byte[] detail, byte[] thumbnail) throws Exception {
        if (job.getTransfers() == null) return;
        for (var target : job.getTransfers()) {
            byte[] data = target.getVariant().name().equals("DETAIL") ? detail : thumbnail;
            if (data == null) continue;
            var request = HttpRequest.newBuilder(URI.create(target.getUrl()))
                    .PUT(HttpRequest.BodyPublishers.ofByteArray(data));
            target.getHeaders().forEach((name, value) -> {
                if (!name.equalsIgnoreCase("content-length")) request.header(name, value);
            });
            assertThat(uploadHttp.send(request.build(), HttpResponse.BodyHandlers.discarding()).statusCode())
                    .isBetween(200, 299);
        }
    }

    MediaUploadStatus awaitUpload(UUID owner, UUID id) throws Exception {
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(12);
        MediaUploadStatus status;
        do {
            status = parseUpload(http.perform(get("/v1/media/uploads/{id}", id).with(as(owner)))
                    .andExpect(status().isOk()).andReturn());
            if (!List.of("UPLOADING", "PROCESSING").contains(status.getStatus().name())) return status;
            Thread.sleep(50);
        } while (System.nanoTime() < deadline);
        throw new AssertionError("Upload did not finish: " + status.getStatus());
    }

    MediaUploadStatus transferAndAwait(UUID owner, UUID key, String kind, byte[] detail, byte[] thumbnail)
            throws Exception {
        var job = parseUpload(http.perform(reserveUpload(owner, key, kind, detail, thumbnail))
                .andExpect(status().isAccepted()).andReturn());
        transfer(job, detail, thumbnail);
        return awaitUpload(owner, job.getId());
    }

    static ImageObservation checkedObservation(boolean safe) {
        return new ImageObservation(safe, true, List.of());
    }

    UUID profile(String username) throws Exception {
        UUID id = UUID.randomUUID();
        return createProfile(id, username, as(id));
    }

    void acceptTerms(UUID id) throws Exception {
        acceptTerms(as(id));
    }

    String field(MvcResult result, String key) throws Exception {
        return json.readTree(result.getResponse().getContentAsString()).get(key).asString();
    }

    static RequestPostProcessor as(UUID id) {
        return jwt().jwt(token -> token.subject(id.toString()).claim("sid", id.toString()).claim("email", id + "@example.test"));
    }
}
