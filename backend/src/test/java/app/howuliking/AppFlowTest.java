package app.howuliking;

import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.math.BigDecimal;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.Year;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Base64;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.function.Consumer;
import javax.imageio.ImageIO;

import app.howuliking.rounds.RoundSummaries;
import app.howuliking.media.MediaService;
import app.howuliking.media.OpenModerateClient;
import app.howuliking.media.ImageObservation;
import app.howuliking.generated.model.MediaUploadStatus;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.annotation.DirtiesContext;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.http.MediaType;
import org.springframework.jdbc.CannotGetJdbcConnectionException;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.test.web.servlet.request.RequestPostProcessor;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.context.WebApplicationContext;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.containers.GenericContainer;
import org.testcontainers.containers.wait.strategy.Wait;
import org.testcontainers.postgresql.PostgreSQLContainer;
import tools.jackson.databind.ObjectMapper;
import software.amazon.awssdk.core.exception.SdkClientException;
import software.amazon.awssdk.core.sync.RequestBody;
import software.amazon.awssdk.services.s3.S3Client;
import software.amazon.awssdk.services.s3.model.DeleteObjectRequest;
import software.amazon.awssdk.services.s3.model.GetObjectRequest;
import software.amazon.awssdk.services.s3.model.S3Exception;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.hamcrest.Matchers.contains;
import static org.hamcrest.Matchers.containsInAnyOrder;
import static org.hamcrest.Matchers.containsString;
import static org.hamcrest.Matchers.not;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.reset;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;
import static org.springframework.security.test.web.servlet.setup.SecurityMockMvcConfigurers.springSecurity;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

// Close the scheduled workers and connection pool before the class-scoped database stops.
@Testcontainers
@DirtiesContext(classMode = DirtiesContext.ClassMode.AFTER_CLASS)
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, properties = {
        "rating.ios-app-id=TEST123456.com.howuliking.app.local",
        "rating.android-package-id=com.howuliking.app.dev",
        "rating.android-cert-sha256=ab:ab:ab:ab:ab:ab:ab:ab:ab:ab:ab:ab:ab:ab:ab:ab:ab:ab:ab:ab:ab:ab:ab:ab:ab:ab:ab:ab:ab:ab:ab:ab",
        "rating.install-url=https://install.example.test",
        "logging.file.name=",
        "rating.scrape-token=metrics-fixture-only",
        "rating.photo-poll-ms=100",
        "rating.round-summary-poll-ms=3600000",
        "rating.photo-workers=8",
        "spring.datasource.hikari.maximum-pool-size=8"
})
@ActiveProfiles("local")
class AppFlowTest {
    private static final String PHOTO_BUCKET = "fixture-photos";

    @Container
    static final PostgreSQLContainer postgres = BetaTestImages.postgres();

    @Container
    static final GenericContainer<?> objectStorage = new GenericContainer<>(BetaTestImages.S3MOCK)
            .withEnv("COM_ADOBE_TESTING_S3MOCK_STORE_INITIAL_BUCKETS", PHOTO_BUCKET)
            .withExposedPorts(9090)
            .waitingFor(Wait.forHttp("/" + PHOTO_BUCKET));

    @DynamicPropertySource
    static void connect(DynamicPropertyRegistry properties) {
        properties.add("spring.datasource.url", postgres::getJdbcUrl);
        properties.add("spring.datasource.username", postgres::getUsername);
        properties.add("spring.datasource.password", postgres::getPassword);
        properties.add("spring.flyway.url", postgres::getJdbcUrl);
        properties.add("spring.flyway.user", postgres::getUsername);
        properties.add("spring.flyway.password", postgres::getPassword);
        properties.add("rating.storage-endpoint", () -> "http://" + objectStorage.getHost() + ":" + objectStorage.getMappedPort(9090));
        properties.add("rating.storage-bucket", () -> PHOTO_BUCKET);
    }

    @Autowired WebApplicationContext context;
    @Autowired ObjectMapper json;
    @Autowired JdbcClient jdbc;
    @Autowired RoundSummaries roundSummaries;
    @Autowired RequestDiagnostics diagnostics;
    @Autowired AccountDeletionService deletions;
    @Autowired MediaService media;
    @LocalServerPort int port;
    @MockitoBean OpenModerateClient moderation;
    @MockitoSpyBean S3Client storage;

    private static final HttpClient uploadHttp = HttpClient.newHttpClient();
    private MockMvc http;

    @BeforeEach
    void mvc() {
        when(moderation.observe(any(Path.class))).thenAnswer(invocation -> checkedObservation(true));
        http = MockMvcBuilders.webAppContextSetup(context).addFilters(diagnostics, context.getBean(ConditionalResponse.class)).apply(springSecurity()).build();
    }

    @Test
    void assignsItsOwnTraceAndRequestIdToUnauthorizedApiResponses() throws Exception {
        String forged = "11111111111111111111111111111111";
        var request = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + "/v1/me"))
                .header("traceparent", "00-" + forged + "-2222222222222222-01").build();
        var response = uploadHttp.send(request, HttpResponse.BodyHandlers.discarding());
        assertThat(response.statusCode()).isEqualTo(401);
        assertThat(response.headers().firstValue("X-Request-ID").orElseThrow()).matches("[0-9a-f-]{36}");
        assertThat(response.headers().firstValue("X-Trace-ID").orElseThrow()).matches("[0-9a-f]{32}").isNotEqualTo(forged);
    }

    @Test
    void prometheusRequiresItsDedicatedScrapeToken() throws Exception {
        String url = "http://127.0.0.1:" + port + "/actuator/prometheus";
        var request = HttpRequest.newBuilder(URI.create(url));
        var unauthorized = uploadHttp.send(request.build(), HttpResponse.BodyHandlers.discarding());
        assertThat(unauthorized.statusCode()).isEqualTo(403);
        var wrongToken = uploadHttp.send(request.header("Authorization", "Bearer wrong-token").build(),
                HttpResponse.BodyHandlers.discarding());
        assertThat(wrongToken.statusCode()).isEqualTo(403);
        var scrape = uploadHttp.send(request.setHeader("Authorization", "Bearer metrics-fixture-only").build(),
                HttpResponse.BodyHandlers.ofString());
        assertThat(scrape.statusCode()).isEqualTo(200);
        assertThat(scrape.body()).contains("jvm_memory_used_bytes", "http_server_requests_seconds_bucket");
    }

    @Test
    void mobileDiagnosticsRequireConsentAndWithdrawalRemovesExistingBatches() throws Exception {
        UUID owner = profile("diagnosticsfixture");
        String consent = "/v1/me/diagnostics-consent";
        String diagnostics = "/v1/diagnostics/mobile";
        var batch = post(diagnostics).with(as(owner)).contentType(MediaType.APPLICATION_JSON).content("""
                {"id":"%s","events":[{"operation":"PHOTO_PUT","outcome":"HTTP_ERROR","durationMs":83,"status":503}]}
                """.formatted(UUID.randomUUID()));
        http.perform(get(consent).with(as(owner))).andExpect(status().isOk()).andExpect(jsonPath("$.enabled").value(false));
        http.perform(batch).andExpect(status().isForbidden());
        http.perform(put(consent).with(as(owner)).contentType(MediaType.APPLICATION_JSON)
                .content("""
                        {"enabled":true,"noticeVersion":1}
                        """)).andExpect(status().isNoContent());
        http.perform(post(diagnostics).with(as(owner)).contentType(MediaType.APPLICATION_JSON)
                .content(" ".repeat(16_385))).andExpect(status().is(413));
        http.perform(batch).andExpect(status().isNoContent());
        http.perform(batch).andExpect(status().isNoContent());
        assertThat(jdbc.sql("select count(*) from mobile_diagnostics_batches where account_id = :account")
                .param("account", owner).query(Integer.class).single()).isEqualTo(1);
        http.perform(put(consent).with(as(owner)).contentType(MediaType.APPLICATION_JSON)
                .content("""
                        {"enabled":false,"noticeVersion":1}
                        """)).andExpect(status().isNoContent());
        http.perform(batch).andExpect(status().isForbidden());
        assertThat(jdbc.sql("select count(*) from mobile_diagnostics_batches where account_id = :account")
                .param("account", owner).query(Integer.class).single()).isZero();
    }

    @Test
    void reservesAnOwnerOnlyBackgroundUploadAndReplaysTheSameJob() throws Exception {
        UUID owner = profile("backgroundphoto");
        UUID stranger = profile("backgroundother");
        UUID key = UUID.randomUUID();
        var descriptor = Map.of("byteLength", 900, "sha256", "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=");
        String body = json.writeValueAsString(Map.of("kind", "AVATAR", "detail", descriptor));
        var reservation = post("/v1/media/uploads").with(as(owner)).header("Idempotency-Key", key)
                .contentType(MediaType.APPLICATION_JSON).content(body);
        String job = field(http.perform(reservation).andExpect(status().isAccepted())
                .andExpect(jsonPath("$.status").value("UPLOADING"))
                .andExpect(jsonPath("$.transfers[0].headers.content-length").value("900"))
                .andReturn(), "id");
        http.perform(reservation).andExpect(status().isAccepted()).andExpect(jsonPath("$.id").value(job));
        http.perform(get("/v1/media/uploads/{id}", job).with(as(stranger))).andExpect(status().isNotFound());
        http.perform(delete("/v1/media/uploads/{id}", job).with(as(owner))).andExpect(status().isNoContent());
        http.perform(get("/v1/media/uploads/{id}", job).with(as(owner)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.status").value("CANCELLED"))
                .andExpect(jsonPath("$.transfers").isEmpty());
    }

    @Test
    void consentIsRequiredForContentAndLegalPagesAndLinkFilesArePublic() throws Exception {
        UUID id = UUID.randomUUID();
        var profile = patch("/v1/me").with(as(id)).contentType(MediaType.APPLICATION_JSON)
                .content("""
                    {"username":"termsfixture","displayName":"Terms Fixture"}
                    """);
        http.perform(profile).andExpect(status().isForbidden()).andExpect(jsonPath("$.code").value("TERMS_REQUIRED"));
        http.perform(reserveUpload(id, UUID.randomUUID(), "AVATAR", new byte[]{0}, null))
                .andExpect(status().isForbidden()).andExpect(jsonPath("$.code").value("TERMS_REQUIRED"));
        http.perform(post("/v1/templates").with(as(id)).contentType(MediaType.APPLICATION_JSON)
                .content("""
                    {"name":"Karaoke","questions":["Stage presence"]}
                    """)).andExpect(status().isForbidden()).andExpect(jsonPath("$.code").value("TERMS_REQUIRED"));
        http.perform(put("/v1/me/terms").with(as(id)).contentType(MediaType.APPLICATION_JSON)
                .content("""
                    {"version":2}
                    """)).andExpect(status().isConflict());
        acceptTerms(id);
        acceptTerms(id);
        http.perform(profile).andExpect(status().isOk()).andExpect(jsonPath("$.acceptedTermsVersion").value(1));
        http.perform(post("/v1/templates").with(as(id)).contentType(MediaType.APPLICATION_JSON)
                .content("""
                    {"name":"Party","questions":["Rate my—face"]}
                    """)).andExpect(status().is(422)).andExpect(jsonPath("$.code").value("TEXT_FLAGGED"));
        http.perform(get("/")).andExpect(status().isOk())
                .andExpect(content().string(containsString("Rate things with friends")))
                .andExpect(content().string(containsString("Operated by how u liking?")));
        http.perform(get("/child-safety")).andExpect(status().isOk())
                .andExpect(content().string(containsString("child sexual abuse and exploitation")))
                .andExpect(content().string(containsString("href=\"/support\"")));
        http.perform(get("/terms")).andExpect(status().isOk())
                .andExpect(content().string(containsString("Version 1")));
        http.perform(get("/delete-account")).andExpect(status().isOk())
                .andExpect(content().string(containsString("mailto:support@howuliking.test?subject=")));
        http.perform(get("/.well-known/assetlinks.json")).andExpect(status().isOk())
                .andExpect(jsonPath("$[0].target.package_name").value("com.howuliking.app.dev"))
                .andExpect(jsonPath("$[0].target.sha256_cert_fingerprints[0]").value("AB:".repeat(31) + "AB"));
    }

    @Test
    void photoUploadsAreRateLimitedPerAccountBeforeDecoding() throws Exception {
        UUID account = profile("limiteduploads");
        UUID other = profile("anotherupload");
        byte[] photo = jpeg(96, 96);
        http.perform(reserveUpload(account, UUID.randomUUID(), "ROUND", photo, photo,
                queuedRound("no-audience", List.of(), List.of())))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("RECIPIENT_REQUIRED"));
        for (int attempt = 0; attempt < 9; attempt++) {
            http.perform(reserveUpload(account, UUID.randomUUID(), "AVATAR", photo, null))
                    .andExpect(status().isAccepted());
        }
        var lastKey = UUID.randomUUID();
        var start = new CountDownLatch(1);
        try (var executor = Executors.newVirtualThreadPerTaskExecutor()) {
            var retries = new java.util.ArrayList<Future<String>>();
            for (int attempt = 0; attempt < 4; attempt++) {
                retries.add(executor.submit(() -> {
                    start.await();
                    return field(http.perform(reserveUpload(account, lastKey, "AVATAR", photo, null))
                            .andExpect(status().isAccepted()).andReturn(), "id");
                }));
            }
            start.countDown();
            String reserved = retries.getFirst().get(10, TimeUnit.SECONDS);
            for (var retry : retries) assertThat(retry.get(10, TimeUnit.SECONDS)).isEqualTo(reserved);
        }
        http.perform(reserveUpload(account, UUID.randomUUID(), "AVATAR", new byte[]{0}, null))
                .andExpect(status().isTooManyRequests())
                .andExpect(result -> assertThat(Long.parseLong(result.getResponse().getHeader("Retry-After")))
                        .isBetween(1L, 60L))
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON))
                .andExpect(jsonPath("$.code").value("MEDIA_UPLOAD_RATE_LIMIT"));
        for (int attempt = 0; attempt < 9; attempt++) {
            http.perform(reserveUpload(other, UUID.randomUUID(), "AVATAR", photo, null))
                    .andExpect(status().isAccepted());
        }
        var competingStart = new CountDownLatch(1);
        try (var executor = Executors.newVirtualThreadPerTaskExecutor()) {
            var attempts = new java.util.ArrayList<Future<Integer>>();
            for (int attempt = 0; attempt < 2; attempt++) {
                attempts.add(executor.submit(() -> {
                    competingStart.await();
                    return http.perform(reserveUpload(other, UUID.randomUUID(), "AVATAR", photo, null))
                            .andReturn().getResponse().getStatus();
                }));
            }
            competingStart.countDown();
            assertThat(List.of(attempts.getFirst().get(10, TimeUnit.SECONDS),
                    attempts.getLast().get(10, TimeUnit.SECONDS))).containsExactlyInAnyOrder(202, 429);
        }
    }

    @Test
    void invalidPreparedVariantsAreRejected() throws Exception {
        UUID owner = profile("invalidmedia");
        byte[] valid = jpeg(96, 96);
        byte[] exif = {(byte) 0xff, (byte) 0xe1, 0, 8, 'E', 'x', 'i', 'f', 0, 0};
        var withMetadata = new ByteArrayOutputStream();
        withMetadata.write(valid, 0, 2);
        withMetadata.write(exif);
        withMetadata.write(valid, 2, valid.length - 2);

        for (byte[] invalid : List.of(jpeg(257, 257), jpeg(79, 79), jpeg(96, 128),
                Arrays.copyOf(valid, valid.length - 2), withMetadata.toByteArray())) {
            assertThat(transferAndAwait(owner, UUID.randomUUID(), "AVATAR", invalid, null).getErrorCode())
                    .isEqualTo("INVALID_PHOTO");
        }
        assertThat(transferAndAwait(owner, UUID.randomUUID(), "ROUND", jpeg(1441, 80), valid).getErrorCode())
                .isEqualTo("INVALID_PHOTO");
        assertThat(transferAndAwait(owner, UUID.randomUUID(), "ROUND", valid, jpeg(161, 161)).getErrorCode())
                .isEqualTo("INVALID_PHOTO");
        assertThat(transferAndAwait(owner, UUID.randomUUID(), "ROUND", valid, jpeg(120, 160)).getErrorCode())
                .isEqualTo("INVALID_PHOTO");
        http.perform(reserveUpload(owner, UUID.randomUUID(), "ROUND", new byte[600 * 1024 + 1], valid))
                .andExpect(status().is(413)).andExpect(jsonPath("$.code").value("IMAGE_TOO_LARGE"));
        http.perform(reserveUpload(owner, UUID.randomUUID(), "ROUND", valid, new byte[32 * 1024 + 1]))
                .andExpect(status().is(413)).andExpect(jsonPath("$.code").value("IMAGE_TOO_LARGE"));
        http.perform(reserveUpload(owner, UUID.randomUUID(), "ROUND", valid, null))
                .andExpect(status().isBadRequest());
    }

    @Test
    void restoringImageEnforcementChecksBothStoredObservationsBeforeAssetReuse() throws Exception {
        UUID host = profile("reuse_host"), guest = profile("reuse_guest"), asset = UUID.randomUUID();
        jdbc.sql("insert into friendships(user_id,friend_id) values (:h,:g)").param("h",host).param("g",guest).update();
        jdbc.sql("insert into media_assets(id,owner_id,kind,ready) values (:id,:h,'ROUND',true)")
                .param("id",asset).param("h",host).update();
        var body = json.writeValueAsString(Map.of("title","Test","questions",List.of("Which?"),"assetId",asset,
                "recipients",Map.of("friendIds", List.of(guest), "groupIds", List.of())));
        record PreviousObservation(String main, String thumbnail, String error) {}
        for (var previous : List.of(
                new PreviousObservation("allow", "flag", "PHOTO_FLAGGED"),
                new PreviousObservation("flag", "same", "PHOTO_FLAGGED"),
                new PreviousObservation("flag", "derived", "PHOTO_FLAGGED"),
                new PreviousObservation("allow", "derived", "PHOTO_REUPLOAD_REQUIRED"),
                new PreviousObservation("allow", "unavailable", "PHOTO_REUPLOAD_REQUIRED"),
                new PreviousObservation("pending", "same", "PHOTO_REUPLOAD_REQUIRED"),
                new PreviousObservation("allow", "allow", ""),
                new PreviousObservation("allow", "same", ""))) {
            var main = Map.of("openModerate", Map.of("outcome", previous.main()), "singGuard","gore");
            var thumbnail = switch (previous.thumbnail()) {
                case "same" -> Map.of("sameAs", "main");
                case "derived" -> Map.of("derivedFrom", "main");
                default -> Map.of("openModerate", Map.of("outcome", previous.thumbnail()));
            };
            var result = Map.of("version",1,"mode","observe","variants",Map.of("main",main,"thumbnail",thumbnail));
            jdbc.sql("update media_assets set moderation_result=cast(:r as jsonb) where id=:id")
                    .param("r",json.writeValueAsString(result)).param("id",asset).update();
            var response = http.perform(post("/v1/rounds").with(as(host)).header("Idempotency-Key", UUID.randomUUID())
                    .contentType(MediaType.APPLICATION_JSON).content(body));
            if (previous.error().isEmpty()) response.andExpect(status().isOk());
            else response.andExpect(status().is(422)).andExpect(jsonPath("$.code").value(previous.error()));
        }
    }

    @Test
    void pngLabeledAsJpegCannotPublishInEitherRoundPhotoSlot() throws Exception {
        UUID host = profile("formatreviewhost");
        UUID guest = profile("formatreviewguest");
        jdbc.sql("insert into friendships(user_id, friend_id) values (:host, :guest)")
                .param("host", host).param("guest", guest).update();
        var png = new ByteArrayOutputStream();
        ImageIO.write(new BufferedImage(96, 96, BufferedImage.TYPE_INT_RGB), "png", png);
        byte[] nonJpeg = png.toByteArray();
        byte[] jpeg = jpeg(96, 96);

        for (boolean invalidThumbnail : List.of(false, true)) {
            UUID uploadKey = UUID.randomUUID();
            String publishKey = uploadKey.toString();
            byte[] detail = invalidThumbnail ? jpeg : nonJpeg;
            byte[] thumbnail = invalidThumbnail ? nonJpeg : jpeg;
            var round = queuedRound(publishKey, List.of(guest), List.of());
            var reservation = parseUpload(http.perform(reserveUpload(host, uploadKey, "ROUND", detail, thumbnail, round))
                    .andExpect(status().isAccepted()).andReturn());
            assertThat(reservation.getTransfers()).hasSize(2).allSatisfy(target ->
                    assertThat(target.getHeaders()).containsEntry("content-type", "image/jpeg"));
            transfer(reservation, detail, thumbnail);

            var result = awaitUpload(host, reservation.getId());
            assertThat(result.getStatus()).isEqualTo(MediaUploadStatus.StatusEnum.FAILED);
            assertThat(result.getErrorCode()).isEqualTo("INVALID_PHOTO");
            assertThat(result.getRoundId()).isNull();
            assertThat(result.getAssetId()).isNull();
            http.perform(get("/v1/rounds/published").with(as(host)).header("Idempotency-Key", publishKey))
                    .andExpect(status().isNotFound());
        }
        verify(moderation, never()).observe(any(Path.class));
    }

    @Test
    void aPartialUploadCanResumeAndOnlyTheScreenedCopiesAreExposed() throws Exception {
        UUID owner = profile("retryphotopair");
        UUID key = UUID.randomUUID();
        byte[] detail = jpeg(1440, 80);
        byte[] thumbnail = jpeg(160, 160);
        var request = reserveUpload(owner, key, "ROUND", detail, thumbnail);
        var job = parseUpload(http.perform(request).andExpect(status().isAccepted()).andReturn());
        transfer(job, detail, null);
        http.perform(get("/v1/media/{id}", job.getId()).with(as(owner))).andExpect(status().isNotFound());
        http.perform(reserveUpload(owner, key, "ROUND", jpeg(201, 120), thumbnail))
                .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("IDEMPOTENCY_MISMATCH"));
        http.perform(reserveUpload(owner, key, "ROUND", detail, jpeg(100, 100))).andExpect(status().isConflict());

        var resumed = parseUpload(http.perform(request).andExpect(status().isAccepted())
                .andExpect(jsonPath("$.transfers.length()").value(1))
                .andExpect(jsonPath("$.transfers[0].variant").value("THUMBNAIL")).andReturn());
        transfer(resumed, detail, thumbnail);
        UUID asset = awaitUpload(owner, job.getId()).getAssetId();
        assertThat(asset).isNotNull();
        http.perform(request).andExpect(status().isAccepted()).andExpect(jsonPath("$.assetId").value(asset.toString()));
        http.perform(get("/v1/media/{id}", asset).with(as(owner))).andExpect(content().bytes(detail));
        http.perform(get("/v1/media/{id}", asset).with(as(owner)).param("variant", "THUMBNAIL"))
                .andExpect(content().bytes(thumbnail));
    }

    @Test
    void directAndQueuedRoundsRequireATitlePhotoAndAtLeastOneQuestion() throws Exception {
        UUID host = profile("requiredfields");
        UUID key = UUID.randomUUID();
        UUID friend = profile("requiredguest");
        jdbc.sql("insert into friendships(user_id, friend_id) values (:host, :friend)")
                .param("host", host).param("friend", friend).update();
        var recipients = Map.of("friendIds", List.of(friend), "groupIds", List.of());
        byte[] photo = jpeg(96, 96);
        var asset = transferAndAwait(host, UUID.randomUUID(), "ROUND", photo, photo).getAssetId();
        var direct = new HashMap<String, Object>(Map.of("title", "Dinner", "assetId", asset,
                "questions", List.of("Taste"), "recipients", recipients));
        for (var invalid : List.<Map<String, Object>>of(Map.of("title", ""), Map.of("title", "  "),
                Map.of("title", "\u00a0"), Map.of("questions", List.of()), Map.of("questions", List.of("Taste", " ")),
                Map.of("questions", Arrays.asList("Taste", null)))) {
            var body = new HashMap<>(direct);
            body.putAll(invalid);
            http.perform(post("/v1/rounds").with(as(host)).header("Idempotency-Key", key)
                    .contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(body)))
                    .andExpect(status().isBadRequest());
            body.remove("assetId");
            body.put("publishKey", key.toString());
            http.perform(reserveUpload(host, key, "ROUND", photo, photo, body)).andExpect(status().isBadRequest());
        }
        direct.remove("assetId");
        http.perform(post("/v1/rounds").with(as(host)).header("Idempotency-Key", key)
                .contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(direct)))
                .andExpect(status().isBadRequest());
        assertThat(jdbc.sql("select count(*) from media_uploads where owner_id=:host and upload_key=:key")
                .param("host", host).param("key", key).query(Integer.class).single()).isZero();
        assertThat(jdbc.sql("select count(*) from rounds where owner_id=:host")
                .param("host", host).query(Integer.class).single()).isZero();
    }

    @Test
    void aPartiallyTransferredRoundPublishesOnceWithTheAudienceSelectedAtSend() throws Exception {
        UUID host = profile("queuedhost");
        UUID original = profile("queuedoriginal");
        UUID added = profile("queuedlate");
        jdbc.sql("insert into friendships(user_id, friend_id) values (:host, :original), (:host, :added)")
                .param("host", host).param("original", original).param("added", added).update();
        String group = field(http.perform(post("/v1/groups").with(as(host))
                .contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(Map.of("name", "Karaoke", "memberIds", List.of(original)))))
                .andExpect(status().isOk()).andReturn(), "id");
        UUID key = UUID.randomUUID();
        byte[] detail = jpeg(200, 120);
        byte[] thumbnail = jpeg(96, 96);
        var closesAt = OffsetDateTime.now(ZoneOffset.UTC).plusDays(3).withNano(0);
        var round = new HashMap<>(queuedRound("queued-round", List.of(), List.of(group)));
        round.put("closesAt", closesAt.toString());
        MediaUploadStatus job = parseUpload(http.perform(reserveUpload(host, key, "ROUND", detail, thumbnail, round))
                .andExpect(status().isAccepted()).andReturn());
        transfer(job, detail, null);
        http.perform(get("/v1/rounds/published").with(as(host)).header("Idempotency-Key", "queued-round"))
                .andExpect(status().isNotFound());
        http.perform(put("/v1/groups/{id}", group).with(as(host)).contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(Map.of("name", "Karaoke", "memberIds", List.of(added)))))
                .andExpect(status().isOk());
        transfer(job, null, thumbnail);

        var result = awaitUpload(host, job.getId());
        assertThat(result.getStatus()).isEqualTo(MediaUploadStatus.StatusEnum.SUCCEEDED);
        UUID id = result.getRoundId();
        assertThat(id).isNotNull();
        http.perform(get("/v1/rounds/published").with(as(host)).header("Idempotency-Key", "queued-round"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.id").value(id.toString()));
        var invited = http.perform(get("/v1/rounds/{id}", id).with(as(original))).andExpect(status().isOk()).andReturn();
        assertThat(OffsetDateTime.parse(field(invited, "closesAt")).toInstant()).isEqualTo(closesAt.toInstant());
        http.perform(get("/v1/rounds/{id}", id).with(as(added))).andExpect(status().isNotFound());
        http.perform(reserveUpload(host, key, "ROUND", detail, thumbnail, round)).andExpect(status().isAccepted())
                .andExpect(jsonPath("$.roundId").value(id.toString())).andExpect(jsonPath("$.transfers").isEmpty());
        assertThat(jdbc.sql("select user_id from activity_items where kind = 'ROUND_INVITE' and entity_id = :round")
                .param("round", id).query(UUID.class).list()).containsExactly(original);
        assertThat(jdbc.sql("select user_id from activity_items where kind = 'ROUND_SENT' and entity_id = :round")
                .param("round", id).query(UUID.class).list()).containsExactly(host);

    }

    @Test
    void expiredRoundDeadlinesRequireEditingAndCustomPublicationReplaysTheSameDeadline() throws Exception {
        UUID host = profile("deadlinehost");
        UUID voter = profile("deadlinevoter");
        jdbc.sql("insert into friendships(user_id, friend_id) values (:host, :voter)")
                .param("host", host).param("voter", voter).update();
        byte[] detail = jpeg(200, 120);
        byte[] thumbnail = jpeg(96, 96);
        UUID upload = UUID.randomUUID();
        var intention = new HashMap<>(queuedRound("deadline-queued", List.of(voter), List.of()));
        intention.put("closesAt", "2000-01-01T12:00:00Z");
        http.perform(reserveUpload(host, upload, "ROUND", detail, thumbnail, intention))
                .andExpect(status().isUnprocessableContent()).andExpect(jsonPath("$.code").value("ROUND_DEADLINE_PASSED"));

        var deadline = OffsetDateTime.now(ZoneOffset.UTC).plusDays(1).withNano(0);
        intention.put("closesAt", deadline.toString());
        var pending = parseUpload(http.perform(reserveUpload(host, upload, "ROUND", detail, thumbnail, intention))
                .andExpect(status().isAccepted()).andReturn());
        jdbc.sql("""
                update media_uploads set payload = jsonb_set(payload, '{input,round,closesAt}', to_jsonb(cast(:deadline as text)))
                where id = :id
                """).param("id", pending.getId()).param("deadline", "2000-01-01T12:00:00Z").update();
        transfer(pending, detail, thumbnail);
        var expired = awaitUpload(host, pending.getId());
        assertThat(expired.getErrorCode()).isEqualTo("ROUND_DEADLINE_PASSED");
        assertThat(expired.getRoundId()).isNull();

        UUID asset = transferAndAwait(host, UUID.randomUUID(), "ROUND", detail, thumbnail).getAssetId();
        var draft = new HashMap<>(intention);
        draft.remove("publishKey");
        draft.put("assetId", asset);
        draft.put("closesAt", "2000-01-01T12:00:00Z");
        var send = post("/v1/rounds").with(as(host)).header("Idempotency-Key", "deadline-direct")
                .contentType(MediaType.APPLICATION_JSON);
        http.perform(send.content(json.writeValueAsString(draft))).andExpect(status().isUnprocessableContent())
                .andExpect(jsonPath("$.code").value("ROUND_DEADLINE_PASSED"));
        draft.put("closesAt", deadline.toString());
        var original = http.perform(send.content(json.writeValueAsString(draft))).andExpect(status().isOk()).andReturn();
        assertThat(OffsetDateTime.parse(field(original, "closesAt")).toInstant()).isEqualTo(deadline.toInstant());
        draft.put("closesAt", deadline.withOffsetSameInstant(ZoneOffset.ofHours(2)).toString());
        http.perform(send.content(json.writeValueAsString(draft))).andExpect(status().isOk())
                .andExpect(jsonPath("$.id").value(field(original, "id")));
        draft.put("closesAt", deadline.plusMinutes(1).toString());
        http.perform(send.content(json.writeValueAsString(draft))).andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("IDEMPOTENCY_MISMATCH"));

        UUID roundId = UUID.fromString(field(original, "id"));
        jdbc.sql("update rounds set closes_at = now() - interval '1 minute' where id = :id").param("id", roundId).update();
        http.perform(get("/v1/rounds/{id}", roundId).with(as(voter))).andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("CLOSED"));
        var rounds = context.getBean(app.howuliking.rounds.RoundService.class);
        rounds.closeExpired();
        rounds.closeExpired();
        assertThat(jdbc.sql("""
                select count(*) from activity_items where user_id = :host and entity_id = :id and kind = 'ROUND_CLOSED'
                """).param("host", host).param("id", roundId).query(Integer.class).single()).isEqualTo(1);
    }

    @Test
    void votingTimersStartAtPublicationAndKeepTheirDeadlineOnRetry() throws Exception {
        UUID host = profile("timerhost");
        UUID voter = profile("timervoter");
        jdbc.sql("insert into friendships(user_id, friend_id) values (:host, :voter)")
                .param("host", host).param("voter", voter).update();
        byte[] detail = jpeg(200, 120);
        byte[] thumbnail = jpeg(96, 96);
        UUID upload = UUID.randomUUID();
        var intention = new HashMap<>(queuedRound("timer-queued", List.of(voter), List.of()));
        intention.put("votingDurationMinutes", 1);
        intention.put("closesAt", OffsetDateTime.now(ZoneOffset.UTC).plusDays(1).toString());
        http.perform(reserveUpload(host, upload, "ROUND", detail, thumbnail, intention))
                .andExpect(status().isUnprocessableContent()).andExpect(jsonPath("$.code").value("ROUND_DEADLINE_INVALID"));
        intention.remove("closesAt");
        var pending = parseUpload(http.perform(reserveUpload(host, upload, "ROUND", detail, thumbnail, intention))
                .andExpect(status().isAccepted()).andReturn());
        jdbc.sql("update media_uploads set reserved_at = clock_timestamp() - interval '2 minutes' where id = :id")
                .param("id", pending.getId()).update();
        transfer(pending, detail, thumbnail);
        var published = awaitUpload(host, pending.getId());
        assertThat(published.getRoundId()).isNotNull();
        assertVotingWindow(published.getRoundId(), 1);
        http.perform(reserveUpload(host, upload, "ROUND", detail, thumbnail, intention)).andExpect(status().isAccepted())
                .andExpect(jsonPath("$.roundId").value(published.getRoundId().toString()));
        intention.put("votingDurationMinutes", 2);
        http.perform(reserveUpload(host, upload, "ROUND", detail, thumbnail, intention)).andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("IDEMPOTENCY_MISMATCH"));

        UUID asset = transferAndAwait(host, UUID.randomUUID(), "ROUND", detail, thumbnail).getAssetId();
        var direct = new HashMap<>(intention);
        direct.remove("publishKey");
        direct.put("assetId", asset);
        direct.put("votingDurationMinutes", 90);
        var send = post("/v1/rounds").with(as(host)).header("Idempotency-Key", "timer-direct")
                .contentType(MediaType.APPLICATION_JSON);
        var original = http.perform(send.content(json.writeValueAsString(direct))).andExpect(status().isOk()).andReturn();
        assertVotingWindow(UUID.fromString(field(original, "id")), 90);
        http.perform(send.content(json.writeValueAsString(direct))).andExpect(status().isOk())
                .andExpect(jsonPath("$.closesAt").value(field(original, "closesAt")));
        direct.put("votingDurationMinutes", 91);
        http.perform(send.content(json.writeValueAsString(direct))).andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("IDEMPOTENCY_MISMATCH"));
    }

    private void assertVotingWindow(UUID roundId, int minutes) {
        assertThat(jdbc.sql("select extract(epoch from (closes_at - created_at)) from rounds where id = :id")
                .param("id", roundId).query(BigDecimal.class).single()).isEqualByComparingTo(BigDecimal.valueOf(minutes * 60L));
    }

    @Test
    void confirmedAudienceChangeRejectsReservationAndDirectPublicationWithoutInvites() throws Exception {
        UUID host = profile("reviewhost");
        UUID eligible = profile("revieweligible");
        UUID removed = profile("reviewremoved");
        jdbc.sql("insert into friendships(user_id, friend_id) values (:host, :eligible), (:host, :removed)")
                .param("host", host).param("eligible", eligible).param("removed", removed).update();
        var selection = Map.of("friendIds", List.of(eligible, removed, eligible), "groupIds", List.of());
        http.perform(post("/v1/rounds/audience").with(as(host)).contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(selection)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.newCount").value(2));
        byte[] detail = jpeg(200, 120);
        byte[] thumbnail = jpeg(96, 96);
        UUID asset = transferAndAwait(host, UUID.randomUUID(), "ROUND", detail, thumbnail).getAssetId();
        var direct = new HashMap<String, Object>(Map.of("title", "Karaoke", "questions", List.of("Performance"),
                "assetId", asset, "audienceConfirmed", true, "recipients", selection));
        var queued = new HashMap<>(queuedRound("review-queued", List.of(eligible, removed, eligible), List.of()));
        queued.put("audienceConfirmed", true);
        jdbc.sql("delete from friendships where user_id=:host and friend_id=:friend")
                .param("host", host).param("friend", removed).update();

        http.perform(reserveUpload(host, UUID.randomUUID(), "ROUND", detail, thumbnail, queued))
                .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("AUDIENCE_CHANGED"));
        http.perform(post("/v1/rounds").with(as(host)).header("Idempotency-Key", "review-direct")
                .contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(direct)))
                .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("AUDIENCE_CHANGED"));
        http.perform(get("/v1/activity").with(as(eligible))).andExpect(status().isOk()).andExpect(jsonPath("$").isEmpty());
        http.perform(get("/v1/rounds/published").with(as(host)).header("Idempotency-Key", "review-direct"))
                .andExpect(status().isNotFound());

        direct.put("recipients", Map.of("friendIds", List.of(eligible), "groupIds", List.of()));
        var confirmed = json.writeValueAsString(direct);
        var sent = http.perform(post("/v1/rounds").with(as(host)).header("Idempotency-Key", "review-direct")
                .contentType(MediaType.APPLICATION_JSON).content(confirmed)).andExpect(status().isOk()).andReturn();
        String id = field(sent, "id");
        http.perform(get("/v1/rounds/{id}", id).with(as(removed))).andExpect(status().isNotFound());
        jdbc.sql("delete from friendships where user_id=:host and friend_id=:friend")
                .param("host", host).param("friend", eligible).update();
        http.perform(post("/v1/rounds").with(as(host)).header("Idempotency-Key", "review-direct")
                .contentType(MediaType.APPLICATION_JSON).content(confirmed))
                .andExpect(status().isOk()).andExpect(jsonPath("$.id").value(id));
        assertThat(jdbc.sql("select user_id from activity_items where kind='ROUND_INVITE' and entity_id=:round")
                .param("round", UUID.fromString(id)).query(UUID.class).list()).containsExactly(eligible);
    }

    @Test
    void losingOneConfirmedFriendAfterReservationStopsPublicationAndKeepsTheOriginalAttempt() throws Exception {
        UUID host = profile("partialreviewhost");
        UUID eligible = profile("partialrevieweligible");
        UUID removed = profile("partialreviewremoved");
        jdbc.sql("insert into friendships(user_id, friend_id) values (:host, :eligible), (:host, :removed)")
                .param("host", host).param("eligible", eligible).param("removed", removed).update();
        byte[] detail = jpeg(200, 120);
        byte[] thumbnail = jpeg(96, 96);
        UUID key = UUID.randomUUID();
        var round = new HashMap<>(queuedRound("partial-review", List.of(eligible, removed), List.of()));
        round.put("audienceConfirmed", true);
        var job = parseUpload(http.perform(reserveUpload(host, key, "ROUND", detail, thumbnail, round))
                .andExpect(status().isAccepted()).andReturn());
        transfer(job, detail, null);
        jdbc.sql("delete from friendships where user_id=:host and friend_id=:friend")
                .param("host", host).param("friend", removed).update();
        http.perform(reserveUpload(host, key, "ROUND", detail, thumbnail, round))
                .andExpect(status().isAccepted()).andExpect(jsonPath("$.id").value(job.getId().toString()));
        transfer(job, null, thumbnail);

        var failure = awaitUpload(host, job.getId());
        assertThat(failure.getStatus()).isEqualTo(MediaUploadStatus.StatusEnum.FAILED);
        assertThat(failure.getErrorCode()).isEqualTo("AUDIENCE_CHANGED");
        assertThat(failure.getAssetId()).isNull();
        http.perform(get("/v1/media/uploads/{id}", job.getId()).with(as(eligible))).andExpect(status().isNotFound());
        http.perform(get("/v1/rounds/published").with(as(host)).header("Idempotency-Key", "partial-review"))
                .andExpect(status().isNotFound());
        http.perform(get("/v1/activity").with(as(eligible))).andExpect(status().isOk()).andExpect(jsonPath("$").isEmpty());
        http.perform(reserveUpload(host, key, "ROUND", detail, thumbnail, round)).andExpect(status().isAccepted())
                .andExpect(jsonPath("$.errorCode").value("AUDIENCE_CHANGED"));
    }

    @Test
    void losingAllEligibleRecipientsRollsBackPublicationAfterTheObjectWrites() throws Exception {
        UUID host = profile("queuedrollbackhost");
        UUID voter = profile("queuedrollbackvoter");
        jdbc.sql("insert into friendships(user_id, friend_id) values (:host, :voter)")
                .param("host", host).param("voter", voter).update();
        byte[] detail = jpeg(200, 120);
        byte[] thumbnail = jpeg(96, 96);
        var job = parseUpload(http.perform(reserveUpload(host, UUID.randomUUID(), "ROUND", detail, thumbnail,
                queuedRound("queued-rollback", List.of(voter), List.of())))
                .andExpect(status().isAccepted()).andReturn());
        jdbc.sql("delete from friendships where user_id = :host and friend_id = :voter")
                .param("host", host).param("voter", voter).update();
        transfer(job, detail, thumbnail);

        var failure = awaitUpload(host, job.getId());
        assertThat(failure.getStatus()).isEqualTo(MediaUploadStatus.StatusEnum.FAILED);
        assertThat(failure.getErrorCode()).isEqualTo("AUDIENCE_CHANGED");
        assertThat(failure.getAssetId()).isNull();
        http.perform(get("/v1/rounds/published").with(as(host)).header("Idempotency-Key", "queued-rollback"))
                .andExpect(status().isNotFound());
        http.perform(get("/v1/activity").with(as(voter))).andExpect(status().isOk()).andExpect(jsonPath("$").isEmpty());
        assertThat(jdbc.sql("select id from media_assets where owner_id = :id")
                .param("id", host).query(UUID.class).list()).isEmpty();
        var attempts = storage.listObjectsV2(request -> request.bucket(PHOTO_BUCKET).prefix("approved/")).contents();
        assertThat(jdbc.sql("select id from media_upload_attempts").query(UUID.class).list())
                .anySatisfy(id -> assertThat(attempts).extracting(object -> object.key())
                        .contains("approved/" + id + ".jpg", "approved/" + id + "-thumbnail.jpg"));
    }

    @Test
    void anExpiredWorkerCannotPublishOverItsReplacement() throws Exception {
        UUID host = profile("queuedleasehost");
        UUID voter = profile("queuedleasevoter");
        jdbc.sql("insert into friendships(user_id, friend_id) values (:host, :voter)")
                .param("host", host).param("voter", voter).update();
        var blocked = new CountDownLatch(1);
        var release = new CountDownLatch(1);
        var entered = new java.util.concurrent.atomic.AtomicBoolean();
        when(moderation.observe(any(Path.class))).thenAnswer(invocation -> {
            if (entered.compareAndSet(false, true)) {
                blocked.countDown();
                assertThat(release.await(12, TimeUnit.SECONDS)).isTrue();
            }
            return checkedObservation(true);
        });
        byte[] detail = jpeg(200, 120);
        byte[] thumbnail = jpeg(96, 96);
        var job = parseUpload(http.perform(reserveUpload(host, UUID.randomUUID(), "ROUND", detail, thumbnail,
                queuedRound("queued-lease", List.of(voter), List.of())))
                .andExpect(status().isAccepted()).andReturn());
        try {
            transfer(job, detail, thumbnail);
            assertThat(blocked.await(5, TimeUnit.SECONDS)).isTrue();
            UUID expired = jdbc.sql("""
                    update media_uploads set next_attempt_at = now() where id = :id returning claim_id
                    """).param("id", job.getId()).query(UUID.class).single();
            var result = awaitUpload(host, job.getId());
            assertThat(result.getStatus()).isEqualTo(MediaUploadStatus.StatusEnum.SUCCEEDED);
            assertThat(result.getAssetId()).isNotNull().isNotEqualTo(expired);
            assertThat(jdbc.sql("select count(*) from rounds where owner_id = :id")
                    .param("id", host).query(Long.class).single()).isEqualTo(1);
        } finally {
            release.countDown();
        }
    }

    @Test
    void cancellingOrDeletingTheAccountWhileModerationRunsPreventsPublication() throws Exception {
        UUID cancelOwner = profile("queuedcancelowner");
        UUID deleteOwner = profile("queueddeleteowner");
        UUID voter = profile("queuedcancelvoter");
        jdbc.sql("insert into friendships(user_id, friend_id) values (:cancel, :voter), (:delete, :voter)")
                .param("cancel", cancelOwner).param("delete", deleteOwner).param("voter", voter).update();
        byte[] detail = jpeg(200, 120);
        byte[] thumbnail = jpeg(96, 96);
        var atProvider = new CountDownLatch(2);
        var done = new CountDownLatch(4);
        var release = new CountDownLatch(1);
        when(moderation.observe(any(Path.class))).thenAnswer(invocation -> {
            atProvider.countDown();
            assertThat(release.await(10, TimeUnit.SECONDS)).isTrue();
            done.countDown();
            return checkedObservation(true);
        });
        var toCancel = parseUpload(http.perform(reserveUpload(cancelOwner, UUID.randomUUID(), "ROUND", detail,
                thumbnail, queuedRound("queued-cancel", List.of(voter), List.of())))
                .andExpect(status().isAccepted()).andReturn());
        var toDelete = parseUpload(http.perform(reserveUpload(deleteOwner, UUID.randomUUID(), "ROUND", detail,
                thumbnail, queuedRound("queued-delete", List.of(voter), List.of())))
                .andExpect(status().isAccepted()).andReturn());
        try {
            transfer(toCancel, detail, thumbnail);
            transfer(toDelete, detail, thumbnail);
            assertThat(atProvider.await(6, TimeUnit.SECONDS)).isTrue();
            http.perform(delete("/v1/media/uploads/{id}", toCancel.getId()).with(as(cancelOwner)))
                    .andExpect(status().isNoContent());
            http.perform(delete("/v1/me").with(jwt().jwt(token -> token.subject(deleteOwner.toString()).claim("sid", deleteOwner.toString())
                    .claim("email_code_at", List.of(Instant.now().toString()))))).andExpect(status().isNoContent());
        } finally {
            release.countDown();
        }
        assertThat(done.await(5, TimeUnit.SECONDS)).isTrue();
        assertThat(awaitUpload(cancelOwner, toCancel.getId()).getStatus()).isEqualTo(MediaUploadStatus.StatusEnum.CANCELLED);
        assertThat(jdbc.sql("select status from media_uploads where id = :id")
                .param("id", toDelete.getId()).query(String.class).single()).isEqualTo("CANCELLED");
        assertThat(jdbc.sql("select count(*) from rounds where owner_id in (:cancel, :delete)")
                .param("cancel", cancelOwner).param("delete", deleteOwner).query(Long.class).single()).isZero();
        http.perform(get("/v1/activity").with(as(voter))).andExpect(status().isOk()).andExpect(jsonPath("$").isEmpty());
    }

    @Test
    void eightStalledPhotoJobsLeaveConnectionsForActivity() throws Exception {
        List<UUID> owners = new ArrayList<>();
        for (int i = 0; i < 8; i++) owners.add(profile("slowupload" + i));
        byte[] photo = jpeg(96, 96);
        var atProvider = new CountDownLatch(8);
        var releaseProvider = new CountDownLatch(1);
        when(moderation.observe(any(Path.class))).thenAnswer(invocation -> {
            assertThat(TransactionSynchronizationManager.isActualTransactionActive()).isFalse();
            atProvider.countDown();
            if (!releaseProvider.await(15, TimeUnit.SECONDS)) throw SdkClientException.create("Fixture timed out");
            return checkedObservation(true);
        });

        List<UUID> jobs = new ArrayList<>();
        try (var requests = Executors.newVirtualThreadPerTaskExecutor()) {
            try {
                for (UUID owner : owners) {
                    var job = parseUpload(http.perform(reserveUpload(owner, UUID.randomUUID(), "AVATAR", photo, null))
                            .andExpect(status().isAccepted()).andReturn());
                    jobs.add(job.getId());
                    transfer(job, photo, null);
                }
                assertThat(atProvider.await(10, TimeUnit.SECONDS)).isTrue();
                requests.submit(() -> http.perform(get("/v1/activity").with(as(owners.getFirst())))
                        .andExpect(status().isOk()).andReturn()).get(2, TimeUnit.SECONDS);
                assertThat(jdbc.sql("select count(*) from pg_stat_activity where state = 'idle in transaction'")
                        .query(Long.class).single()).isZero();
            } finally {
                releaseProvider.countDown();
            }
            for (int index = 0; index < jobs.size(); index++) {
                assertThat(awaitUpload(owners.get(index), jobs.get(index)).getAssetId()).isNotNull();
            }
        }
    }

    @Test
    void partialPhotoPurgeLeavesTheAssetUnavailableAndRetriesCleanup() throws Exception {
        UUID owner = profile("partialpurge");
        UUID friend = profile("purgefriend");
        jdbc.sql("insert into friendships(user_id, friend_id) values (:owner, :friend), (:friend, :owner)")
                .param("owner", owner).param("friend", friend).update();
        UUID key = UUID.randomUUID();
        byte[] detail = jpeg(200, 120);
        byte[] thumbnail = jpeg(96, 96);
        String oldId = transferAndAwait(owner, key, "ROUND", detail, thumbnail).getAssetId().toString();
        jdbc.sql("update media_assets set created_at = now() - interval '2 days' where id = :id")
                .param("id", UUID.fromString(oldId)).update();
        String oldThumbnailKey = "approved/" + oldId + "-thumbnail.jpg";
        DeleteObjectRequest deleteThumbnail = DeleteObjectRequest.builder()
                .bucket(PHOTO_BUCKET).key(oldThumbnailKey).build();
        doThrow(SdkClientException.create("Simulated thumbnail deletion failure")).when(storage).deleteObject(deleteThumbnail);

        media.removeUnusedPhotos();
        reset(storage);
        assertThat(jdbc.sql("""
                select not ready and upload_key is null and purge_after > now() from media_assets where id = :id
                """).param("id", UUID.fromString(oldId)).query(Boolean.class).single()).isTrue();
        assertThat(storage.headObject(request -> request.bucket(PHOTO_BUCKET).key(oldThumbnailKey)).contentLength())
                .isEqualTo(thumbnail.length);
        http.perform(get("/v1/media/{id}", oldId).with(as(owner))).andExpect(status().isNotFound());
        http.perform(get("/v1/media/{id}", oldId).with(as(owner)).param("variant", "THUMBNAIL"))
                .andExpect(status().isNotFound());
        String draft = json.writeValueAsString(Map.of("title", "Photo purge fixture", "assetId", oldId,
                "questions", List.of("Song choice"), "recipients", Map.of("friendIds", List.of(friend), "groupIds", List.of())));
        http.perform(post("/v1/rounds").with(as(owner)).header("Idempotency-Key", "purge-fixture")
                .contentType(MediaType.APPLICATION_JSON).content(draft))
                .andExpect(status().isNotFound()).andExpect(jsonPath("$.code").value("PHOTO_NOT_FOUND"));

        String newId = transferAndAwait(owner, UUID.randomUUID(), "ROUND", detail, thumbnail).getAssetId().toString();
        assertThat(newId).isNotEqualTo(oldId);
        jdbc.sql("update media_assets set purge_after = now() where id = :id")
                .param("id", UUID.fromString(oldId)).update();
        media.removeUnusedPhotos();
        assertThat(jdbc.sql("select id from media_assets where id = :id").param("id", UUID.fromString(oldId))
                .query(UUID.class).optional()).isEmpty();
        assertThatThrownBy(() -> storage.headObject(request -> request.bucket(PHOTO_BUCKET).key(oldThumbnailKey)))
                .isInstanceOfSatisfying(S3Exception.class, failure -> assertThat(failure.statusCode()).isEqualTo(404));
        http.perform(get("/v1/media/{id}", newId).with(as(owner))).andExpect(content().bytes(detail));
        http.perform(get("/v1/media/{id}", newId).with(as(owner)).param("variant", "THUMBNAIL"))
                .andExpect(content().bytes(thumbnail));
    }

    @Test
    void flaggedThumbnailPreventsBothObjectsFromBeingWritten() throws Exception {
        UUID owner = profile("flaggedthumbnail");
        UUID key = UUID.randomUUID();
        byte[] detail = jpeg(200, 120);
        byte[] thumbnail = jpeg(96, 96);
        when(moderation.observe(any(Path.class)))
                .thenAnswer(invocation -> checkedObservation(
                        !Arrays.equals(readStaged(invocation.getArgument(0)), thumbnail)));
        var job = transferAndAwait(owner, key, "ROUND", detail, thumbnail);
        assertThat(job.getErrorCode()).isEqualTo("PHOTO_FLAGGED");
        assertThat(job.getAssetId()).isNull();
        assertThat(jdbc.sql("select count(*) from media_assets where owner_id = :id").param("id", owner)
                .query(Long.class).single()).isZero();
    }

    @Test
    void onlyCurrentPreparedAvatarIsVisibleToAcceptedFriends() throws Exception {
        UUID owner = profile("avatarowner");
        UUID friend = profile("avatarfriend");
        UUID outsider = profile("avataroutsider");
        jdbc.sql("insert into friendships(user_id, friend_id) values (:owner, :friend), (:friend, :owner)")
                .param("owner", owner).param("friend", friend).update();
        UUID legacy = UUID.randomUUID();
        byte[] image = jpeg(96, 96);
        jdbc.sql("insert into media_assets(id, owner_id) values (:id, :owner)")
                .param("id", legacy).param("owner", owner).update();
        jdbc.sql("update accounts set avatar_id = :avatar where id = :owner")
                .param("avatar", legacy).param("owner", owner).update();
        storage.putObject(request -> request.bucket(PHOTO_BUCKET).key(legacy + ".jpg"), RequestBody.fromBytes(image));

        http.perform(get("/v1/me").with(as(owner))).andExpect(jsonPath("$.avatarId").value(legacy.toString()));
        http.perform(get("/v1/media/{id}", legacy).with(as(owner))).andExpect(content().bytes(image));
        http.perform(get("/v1/media/{id}", legacy).with(as(friend))).andExpect(status().isNotFound());
        http.perform(get("/v1/friends").with(as(friend))).andExpect(jsonPath("$[0].avatarId").doesNotExist());

        String avatar = transferAndAwait(owner, UUID.randomUUID(), "AVATAR", image, null).getAssetId().toString();
        http.perform(get("/v1/media/{id}", avatar).with(as(owner))).andExpect(status().isNotFound());
        String avatarPatch = json.writeValueAsString(Map.of(
                "username", "avatarowner", "displayName", "Avatar Owner", "avatarId", avatar));
        http.perform(patch("/v1/me").with(as(outsider)).contentType(MediaType.APPLICATION_JSON).content(avatarPatch))
                .andExpect(status().isNotFound());
        http.perform(patch("/v1/me").with(as(owner)).contentType(MediaType.APPLICATION_JSON).content(avatarPatch))
                .andExpect(status().isOk()).andExpect(jsonPath("$.avatarId").value(avatar));
        String nameOnlyPatch = """
                {"username":"avatarowner","displayName":"Updated Name"}
                """;
        http.perform(patch("/v1/me").with(as(owner)).contentType(MediaType.APPLICATION_JSON).content(nameOnlyPatch))
                .andExpect(status().isOk()).andExpect(jsonPath("$.avatarId").value(avatar))
                .andExpect(jsonPath("$.displayName").value("Updated Name"));
        http.perform(get("/v1/friends").with(as(friend))).andExpect(jsonPath("$[0].avatarId").value(avatar));
        http.perform(get("/v1/media/{id}", avatar).with(as(owner))).andExpect(content().bytes(image));
        http.perform(get("/v1/media/{id}", avatar).with(as(friend))).andExpect(content().bytes(image));
        http.perform(get("/v1/media/{id}", avatar).with(as(outsider))).andExpect(status().isNotFound());
        http.perform(get("/v1/media/{id}", avatar).with(as(friend)).param("variant", "THUMBNAIL"))
                .andExpect(status().isNotFound());

        http.perform(delete("/v1/friends/{id}", owner).with(as(friend))).andExpect(status().isNoContent());
        http.perform(get("/v1/media/{id}", avatar).with(as(friend))).andExpect(status().isNotFound());
        http.perform(patch("/v1/me").with(as(owner)).contentType(MediaType.APPLICATION_JSON)
                .content("""
                        {"username":"avatarowner","displayName":"Avatar Owner","avatarId":null}
                        """)).andExpect(status().isOk()).andExpect(jsonPath("$.avatarId").doesNotExist());
        http.perform(patch("/v1/me").with(as(owner)).contentType(MediaType.APPLICATION_JSON).content(nameOnlyPatch))
                .andExpect(status().isOk()).andExpect(jsonPath("$.avatarId").doesNotExist());
        http.perform(get("/v1/media/{id}", avatar).with(as(owner))).andExpect(status().isNotFound());
    }

    @Test
    @ExtendWith(OutputCaptureExtension.class)
    void aFailedAccountDeletionIsRetriedWithoutBlockingTheNextAccount(CapturedOutput output) throws Exception {
        UUID failing = profile("failedcleanup");
        UUID next = profile("nextcleanup");
        UUID asset = UUID.randomUUID();
        String key = asset + ".jpg";
        storage.putObject(request -> request.bucket(PHOTO_BUCKET).key(key), RequestBody.fromBytes(new byte[]{1, 2, 3}));
        DeleteObjectRequest blocked = DeleteObjectRequest.builder().bucket(PHOTO_BUCKET).key(key).build();
        doThrow(SdkClientException.create("Simulated storage interruption")).when(storage).deleteObject(blocked);
        jdbc.sql("insert into media_assets(id, owner_id) values (:id, :owner)")
                .param("id", asset).param("owner", failing).update();
        enqueueDeletion(failing, "2000-01-01T00:00:00Z");
        enqueueDeletion(next, "2000-01-02T00:00:00Z");

        deletions.finishDeletion();
        assertThat(deletionState(failing, "completed_at is null and next_attempt_at > now()")).isTrue();
        assertThat(deletionState(next, "completed_at is not null")).isTrue();
        String cleanupLogs = String.join("\n", output.getAll().lines()
                .filter(line -> line.contains("Account deletion cleanup")).toList());
        assertThat(cleanupLogs).containsPattern("cleanup started \\(attemptId=([a-f0-9-]{36})\\)[^\\n]*\\n[^\\n]*cleanup failed \\(attemptId=\\1,")
                .contains("cleanup completed (attemptId=")
                .doesNotContain(failing.toString(), next.toString(), key, "Simulated storage interruption");

        assertThat(storage.headObject(request -> request.bucket(PHOTO_BUCKET).key(key)).contentLength()).isEqualTo(3L);
        reset(storage);
        jdbc.sql("update account_deletions set next_attempt_at = created_at where account_id = :id")
                .param("id", failing).update();
        deletions.finishDeletion();
        assertThat(deletionState(failing, "completed_at is not null")).isTrue();
        assertThatThrownBy(() -> storage.headObject(request -> request.bucket(PHOTO_BUCKET).key(key)))
                .isInstanceOfSatisfying(S3Exception.class, failure -> assertThat(failure.statusCode()).isEqualTo(404));
    }

    private void enqueueDeletion(UUID id, String date) {
        jdbc.sql("update accounts set deleted_at = now() where id = :id").param("id", id).update();
        jdbc.sql("insert into account_deletions(account_id, created_at, next_attempt_at) values (:id, :due, :due)")
                .param("id", id).param("due", Instant.parse(date).atOffset(ZoneOffset.UTC)).update();
    }

    @Test
    void deletionWorkersReleaseTheClaimWhileStorageIsBlocked() throws Exception {
        UUID first = profile("cleanupclaimed");
        UUID second = profile("cleanupunclaimed");
        UUID asset = UUID.randomUUID();
        jdbc.sql("insert into media_assets(id, owner_id) values (:id, :owner)")
                .param("id", asset).param("owner", first).update();
        enqueueDeletion(first, "1980-01-01T00:00:00Z");
        enqueueDeletion(second, "1980-01-02T00:00:00Z");
        DeleteObjectRequest blocked = DeleteObjectRequest.builder().bucket(PHOTO_BUCKET).key(asset + ".jpg").build();
        var entered = new CountDownLatch(1);
        var release = new CountDownLatch(1);
        doAnswer(invocation -> {
            entered.countDown();
            assertThat(release.await(10, TimeUnit.SECONDS)).isTrue();
            return invocation.callRealMethod();
        }).when(storage).deleteObject(blocked);

        try (var executor = Executors.newVirtualThreadPerTaskExecutor()) {
            Future<?> worker = executor.submit(deletions::finishDeletion);
            try {
                assertThat(entered.await(10, TimeUnit.SECONDS)).isTrue();
                assertThat(jdbc.sql("select cleanup_claim from account_deletions where account_id = :id for update nowait")
                        .param("id", first).query(UUID.class).single()).isNotNull();
                executor.submit(deletions::finishDeletion).get(10, TimeUnit.SECONDS);
                assertThat(deletionState(first, "completed_at is null")).isTrue();
                assertThat(deletionState(second, "completed_at is not null")).isTrue();
            } finally {
                release.countDown();
            }
            worker.get(10, TimeUnit.SECONDS);
        }
        assertThat(deletionState(first, "completed_at is not null")).isTrue();
    }

    @Test
    void cleanupLeavesTheRestOfABacklogForTheNextSweep() {
        String pending = """
                select count(*) from account_deletions d join accounts a on a.id = d.account_id
                where a.auth_subject like 'batch-fixture-%' and d.completed_at is null
                """;
        jdbc.sql("""
                with batch as (
                    insert into accounts(id, auth_subject, deleted_at)
                    select gen_random_uuid(), 'batch-fixture-' || n, now() from generate_series(1, 12) n returning id
                )
                insert into account_deletions(account_id, next_attempt_at) select id, '1990-01-01' from batch
                """).update();
        deletions.finishDeletion();
        assertThat(jdbc.sql(pending).query(Long.class).single()).isEqualTo(2);
        deletions.finishDeletion();
        assertThat(jdbc.sql(pending).query(Long.class).single()).isZero();
    }

    private boolean deletionState(UUID id, String predicate) {
        return jdbc.sql("select " + predicate + " from account_deletions where account_id = :id")
                .param("id", id).query(Boolean.class).single();
    }

    @Test
    void revokingOneSessionImmediatelyDeniesItsTokensOnly() throws Exception {
        UUID account = profile("sessionfixture");
        UUID revoked = UUID.randomUUID();
        var first = asSession(account, revoked);
        var second = asSession(account, UUID.randomUUID());
        http.perform(get("/v1/me").with(first)).andExpect(status().isOk());
        for (int attempt = 0; attempt < 2; attempt++) {
            http.perform(delete("/v1/me/session").with(first)).andExpect(status().isNoContent());
        }
        http.perform(get("/v1/me").with(asSession(account, revoked))).andExpect(status().isForbidden());
        http.perform(delete("/v1/me").with(first)).andExpect(status().isForbidden());
        http.perform(get("/v1/me").with(second)).andExpect(status().isOk());
        http.perform(delete("/v1/me/session").with(as(account))).andExpect(status().isConflict());
    }

    @Test
    void accountRequestsUseTheSubjectAcrossEmailChanges() throws Exception {
        UUID account = profile("emailversion");
        var newAddress = jwt().jwt(token -> token.subject(account.toString()).claim("sid", account.toString()).claim("email", "new@example.test"));
        http.perform(get("/v1/me").with(newAddress)).andExpect(status().isOk())
                .andExpect(jsonPath("$.id").value(account.toString()));
        http.perform(get("/v1/me").with(as(account))).andExpect(status().isOk())
                .andExpect(jsonPath("$.id").value(account.toString()));
        assertThat(jdbc.sql("select email is null from accounts where id = :id")
                .param("id", account).query(Boolean.class).single()).isTrue();
    }

    @Test
    void hostedRoundCursorKeepsItsBoundaryWhenAnotherRoundAppearsAtTheTop() throws Exception {
        UUID host = profile("cursorhost");
        seedHostedRounds(host, 101);
        var first = http.perform(get("/v1/me/rounds").with(as(host)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items.length()").value(100)).andReturn();
        String cursor = field(first, "nextCursor");
        assertThat(cursor).startsWith("DATE~");
        seedHostedRounds(host, 1);
        http.perform(get("/v1/me/rounds").with(as(host)).param("sort", "DATE").param("cursor", cursor))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items.length()").value(1))
                .andExpect(jsonPath("$.items[0].title").value("Fixture 101"))
                .andExpect(jsonPath("$.nextCursor").doesNotExist());
        http.perform(get("/v1/me/rounds").with(as(host)).param("sort", "AVERAGE").param("cursor", cursor))
                .andExpect(status().isBadRequest());
    }

    private List<UUID> seedFriends(UUID owner, int count) {
        return jdbc.sql("""
                with created as (
                    insert into accounts(id, auth_subject, username, display_name)
                    select id, id::text, left(cast(:owner as text),8) || '_fixture' || n, 'Same name' from
                        (select n, gen_random_uuid() id from generate_series(1, :count) n) seed
                    returning id
                )
                insert into friendships(user_id, friend_id) select :owner, id from created returning friend_id
                """).param("owner", owner).param("count", count).query(UUID.class).list();
    }

    @Test
    void directorySearchFindsUnloadedRowsAndGroupEditsPreserveUnloadedMembers() throws Exception {
        UUID owner = profile("directoryowner");
        UUID other = profile("directoryother");
        var friends = seedFriends(owner, 10000);
        var first = http.perform(get("/v1/friends/page").with(as(owner))).andExpect(status().isOk())
                .andExpect(jsonPath("$.items.length()").value(20)).andReturn();
        var second = http.perform(get("/v1/friends/page").with(as(owner)).param("cursor", field(first, "nextCursor")))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items.length()").value(20)).andReturn();
        var ids = new java.util.HashSet<String>();
        for (var result : List.of(first, second))
            json.readTree(result.getResponse().getContentAsString()).get("items").forEach(row -> ids.add(row.get("id").asString()));
        assertThat(ids).hasSize(40);
        var match = http.perform(get("/v1/friends/page").with(as(owner)).param("q", "FIXTURE10000"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items.length()").value(1)).andReturn();
        var member = UUID.fromString(json.readTree(match.getResponse().getContentAsString()).at("/items/0/id").asString());
        jdbc.sql("update accounts set display_name='Zulu group member' where id=:id").param("id", member).update();
        http.perform(get("/v1/friends/page").with(as(other)).param("q", "fixture10000"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items").isEmpty());
        http.perform(get("/v1/friends/page").with(as(owner)).param("cursor", "bad"))
                .andExpect(status().isBadRequest());
        http.perform(get("/v1/friends/page").with(as(owner)).param("cursor", "AA." + owner))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("INVALID_CURSOR"));
        UUID group = jdbc.sql("insert into friend_groups(owner_id,name) values (:owner,'Work') returning id")
                .param("owner", owner).query(UUID.class).single();
        jdbc.sql("insert into friend_group_members(group_id,user_id) values(:group,:member)")
                .param("group", group).param("member", member).update();
        UUID addition = friends.stream().filter(id -> !id.equals(member)).findFirst().orElseThrow();
        http.perform(patch("/v1/groups/{id}/members", group).with(as(owner)).contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(Map.of("name", "Work", "add", List.of(addition), "remove", List.of()))))
                .andExpect(status().isNoContent());
        http.perform(get("/v1/groups/page").with(as(owner)).param("q", "wor"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items[0].memberCount").value(2));
        http.perform(get("/v1/friends/page").with(as(owner)).param("groupId", group.toString()).param("q", "fixture10000"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items[0].groupMember").value(true));
        var roster = get("/v1/friends/page").param("groupId", group.toString()).param("membersOnly", "true");
        http.perform(roster.with(as(owner))).andExpect(status().isOk()).andExpect(jsonPath("$.items.length()").value(2))
                .andExpect(jsonPath("$.items[1].id").value(member.toString())).andExpect(jsonPath("$.nextCursor").doesNotExist());
        jdbc.sql("insert into friendships(user_id,friend_id) values (:owner,:member)")
                .param("owner", other).param("member", member).update();
        http.perform(get("/v1/friends/page").with(as(other)).param("groupId", group.toString()).param("membersOnly", "true"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items").isEmpty());
        var moreMembers = friends.stream().filter(id -> !id.equals(member) && !id.equals(addition)).limit(20).toList();
        http.perform(patch("/v1/groups/{id}/members", group).with(as(owner)).contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(Map.of("name", "Work", "add", moreMembers, "remove", List.of()))))
                .andExpect(status().isNoContent());
        var firstMembers = http.perform(get("/v1/friends/page").with(as(owner)).param("groupId", group.toString())
                .param("membersOnly", "true")).andExpect(status().isOk()).andExpect(jsonPath("$.items.length()").value(20)).andReturn();
        http.perform(get("/v1/friends/page").with(as(owner)).param("groupId", group.toString())
                .param("membersOnly", "true").param("cursor", field(firstMembers, "nextCursor")))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items.length()").value(2))
                .andExpect(jsonPath("$.items[1].id").value(member.toString())).andExpect(jsonPath("$.nextCursor").doesNotExist());
        for (String path : List.of("/v1/blocks/page", "/v1/friend-requests/page"))
            http.perform(get(path).with(as(owner))).andExpect(status().isOk()).andExpect(jsonPath("$.items").isEmpty());

        jdbc.sql("""
                with created as (insert into templates(owner_id,name) values(:owner,'Fixture') returning id)
                insert into template_questions(template_id, position, prompt) select id,0,'Favourite instrument?' from created
                """).param("owner", owner).update();
        http.perform(get("/v1/templates/page").with(as(owner)).param("q", "INSTRUMENT"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items[0].name").value("Fixture"));
        http.perform(get("/v1/templates/page").with(as(other)).param("q", "instrument"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items").isEmpty());
        seedHostedRounds(owner, 101);
        http.perform(get("/v1/me/rounds").with(as(owner)).param("q", "Fixture 101"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items.length()").value(1));
        jdbc.sql("""
                insert into round_recipients(round_id, user_id)
                select id, :viewer from rounds where owner_id = :owner
                """).param("viewer", other).param("owner", owner).update();
        jdbc.sql("""
                insert into activity_items(user_id, kind, entity_id, created_at)
                select :viewer, 'ROUND_INVITE', id, created_at from rounds where owner_id = :owner
                """).param("viewer", other).param("owner", owner).update();
        var page = http.perform(get("/v1/activity/feed").with(as(other))
                .param("view", "NOTIFICATIONS").param("q", "round invite"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items.length()").value(50)).andReturn();
        http.perform(get("/v1/activity/feed").with(as(other)).param("view", "NOTIFICATIONS")
                        .param("q", "ROUND INVITE").param("cursor", field(page, "nextCursor")))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items[0].label").value("Fixture 51"));
        for (String view : List.of("NOTIFICATIONS", "ACTIVE_VOTING")) {
            http.perform(get("/v1/activity/feed").with(as(other)).param("view", view).param("q", "fixture 101"))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.items[0].label").value("Fixture 101"));
        }
        http.perform(get("/v1/activity/feed").with(as(other)).param("view", "SUBMITTED_VOTES").param("q", "Fixture 101"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items").isEmpty());
        http.perform(get("/v1/activity/feed").with(as(owner)).param("view", "NOTIFICATIONS").param("q", "Fixture 101"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items").isEmpty());
    }

    @Test
    void requestsAndBlocksPageThroughTiedTimesAndSearchOnlyVisiblePeople() throws Exception {
        UUID viewer = profile("requestpager");
        UUID other = profile("blockpager");
        var peers = seedFriends(other, 21);
        jdbc.sql("""
                insert into friend_requests(sender_id,recipient_id,created_at)
                select case when n % 2 = 0 then :viewer else id end, case when n % 2 = 0 then id else :viewer end, now()
                from (select id, row_number() over(order by id) n from accounts where id in (:ids)) peers
                """).param("viewer", viewer).param("ids", peers).update();
        jdbc.sql("insert into blocks(blocker_id,blocked_id) select :other,id from accounts where id in (:ids)")
                .param("other", other).param("ids", peers).update();
        for (var directory : Map.of("/v1/friend-requests/page", viewer, "/v1/blocks/page", other).entrySet()) {
            String path = directory.getKey();
            UUID owner = directory.getValue();
            var first = http.perform(get(path).with(as(owner)).param("q", "SAME NAME"))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.items.length()").value(20)).andReturn();
            var last = http.perform(get(path).with(as(owner)).param("q", "same name").param("cursor", field(first, "nextCursor")))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.items.length()").value(1))
                    .andExpect(jsonPath("$.nextCursor").doesNotExist()).andReturn();
            var lastId = json.readTree(last.getResponse().getContentAsString()).at("/items/0/id").asString();
            json.readTree(first.getResponse().getContentAsString()).get("items")
                    .forEach(row -> assertThat(row.get("id").asString()).isNotEqualTo(lastId));
            http.perform(get(path).with(as(owner)).param("q", "fixture21"))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.items.length()").value(1));
            http.perform(get(path).with(as(owner.equals(viewer) ? other : viewer)).param("q", "fixture21"))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.items").isEmpty());
            if (owner.equals(viewer)) {
                http.perform(get(path).with(as(viewer)).param("requestId", lastId))
                        .andExpect(status().isOk()).andExpect(jsonPath("$.items.length()").value(1))
                        .andExpect(jsonPath("$.items[0].id").value(lastId));
                http.perform(get(path).with(as(other)).param("requestId", lastId))
                        .andExpect(status().isOk()).andExpect(jsonPath("$.items").isEmpty());
                var row = json.readTree(last.getResponse().getContentAsString()).at("/items/0");
                String decision = row.at("/recipient/id").asString().equals(viewer.toString()) ? "DECLINE" : "CANCEL";
                http.perform(post("/v1/friend-requests/{id}/decision", lastId).with(as(viewer))
                        .contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(Map.of("decision", decision))))
                        .andExpect(status().isOk());
                http.perform(get(path).with(as(viewer)).param("requestId", lastId))
                        .andExpect(status().isOk()).andExpect(jsonPath("$.items").isEmpty());
            }
        }
        http.perform(get("/v1/friends/page").with(as(other)).param("q", "fixture21"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items").isEmpty());
    }

    @Test
    void competingFinalInvitesRespectCapacityAndWithdrawnRecipientsStayWithdrawn() throws Exception {
        UUID host = profile("capacityhost");
        var friends = seedFriends(host, 101);
        seedHostedRounds(host, 1);
        UUID round = jdbc.sql("select id from rounds where owner_id=:host").param("host",host).query(UUID.class).single();
        var selected = Map.of("friendIds", friends, "groupIds", List.of());
        var selection = json.writeValueAsString(selected);
        UUID mediaKey = UUID.randomUUID();
        http.perform(reserveUpload(host, mediaKey, "ROUND", jpeg(100, 100), jpeg(80, 80),
                queuedRound("large-round", friends, List.of())))
                .andExpect(status().is(422)).andExpect(jsonPath("$.code").value("AUDIENCE_LIMIT"));
        http.perform(post("/v1/rounds").with(as(host)).header("Idempotency-Key", "large-direct")
                .contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(Map.of(
                        "title", "Fixture", "assetId", UUID.randomUUID(), "questions", List.of("Rating"), "recipients", selected))))
                .andExpect(status().is(422)).andExpect(jsonPath("$.code").value("AUDIENCE_LIMIT"));
        http.perform(post("/v1/rounds/audience").with(as(host)).contentType(MediaType.APPLICATION_JSON).content(selection))
                .andExpect(status().isOk()).andExpect(jsonPath("$.newCount").value(101)).andExpect(jsonPath("$.recipients").isEmpty());
        http.perform(post("/v1/rounds/{id}/invites", round).with(as(host)).header("Idempotency-Key","over")
                .contentType(MediaType.APPLICATION_JSON).content(selection))
                .andExpect(status().is(422)).andExpect(jsonPath("$.code").value("AUDIENCE_LIMIT"));
        assertThat(jdbc.sql("select count(*) from round_invite_sends where round_id=:r")
                .param("r",round).query(Integer.class).single()).isZero();
        http.perform(post("/v1/rounds/audience").with(as(host)).contentType(MediaType.APPLICATION_JSON)
                .content("{\"friendIds\":[null],\"groupIds\":[]}")).andExpect(status().isBadRequest());
        var first = json.writeValueAsString(Map.of("friendIds",friends.subList(0,99), "groupIds",List.of()));
        http.perform(post("/v1/rounds/{id}/invites", round).with(as(host)).header("Idempotency-Key","first")
                .contentType(MediaType.APPLICATION_JSON).content(first)).andExpect(jsonPath("$.addedCount").value(99));
        try (var executor = Executors.newVirtualThreadPerTaskExecutor()) {
            var gate = new java.util.concurrent.CountDownLatch(1);
            var sends = new java.util.ArrayList<Future<Integer>>();
            for (var person : friends.subList(99,101)) {
                sends.add(executor.submit(() -> {
                    gate.await();
                    return http.perform(post("/v1/rounds/{id}/invites",round).with(as(host))
                            .header("Idempotency-Key",person).contentType(MediaType.APPLICATION_JSON)
                            .content(json.writeValueAsString(Map.of("friendIds",List.of(person),"groupIds",List.of()))))
                            .andReturn().getResponse().getStatus();
                }));
            }
            gate.countDown();
            assertThat(List.of(sends.get(0).get(), sends.get(1).get())).containsExactlyInAnyOrder(200,422);
        }
        UUID withdrawn = friends.get(0);
        acceptTerms(withdrawn);
        http.perform(post("/v1/rounds/{id}/decline",round).with(as(withdrawn))).andExpect(status().isNoContent());
        http.perform(post("/v1/rounds/audience").with(as(host)).param("roundId",round.toString())
                .contentType(MediaType.APPLICATION_JSON).content(selection)).andExpect(status().isOk())
                .andExpect(jsonPath("$.newCount").value(1)).andExpect(jsonPath("$.remaining").value(1));
        http.perform(post("/v1/rounds/{id}/invites", round).with(as(host)).header("Idempotency-Key","replacement")
                .contentType(MediaType.APPLICATION_JSON).content(selection)).andExpect(status().isTooManyRequests())
                .andExpect(jsonPath("$.code").value("ROUND_INVITE_RATE_LIMIT"))
                .andExpect(header().exists("Retry-After"));
        // The 100 committed invites exhaust the daily account budget. Replays cost zero.
        http.perform(post("/v1/rounds/{id}/invites", round).with(as(host)).header("Idempotency-Key","first")
                .contentType(MediaType.APPLICATION_JSON).content(first)).andExpect(jsonPath("$.addedCount").value(99));
        jdbc.sql("update account_action_budgets set window_started_at = now() - interval '2 days' where account_id=:host")
                .param("host", host).update();
        http.perform(post("/v1/rounds/{id}/invites", round).with(as(host)).header("Idempotency-Key","replacement")
                .contentType(MediaType.APPLICATION_JSON).content(selection)).andExpect(jsonPath("$.addedCount").value(1));
        http.perform(post("/v1/rounds/{id}/invites", round).with(as(host)).header("Idempotency-Key","first")
                .contentType(MediaType.APPLICATION_JSON).content(first)).andExpect(jsonPath("$.addedCount").value(99));
    }

    private void seedHostedRounds(UUID host, int count) {
        jdbc.sql("""
                with created as (
                    insert into rounds (owner_id, asset_id, title, created_at, closes_at)
                    select :host, gen_random_uuid(), 'Fixture ' || n, now() - n * interval '1 second', now() + interval '1 day'
                    from generate_series(1, :count) n returning id
                )
                insert into round_summaries (round_id, invited_count, voted_count, score_count, score_total, question_totals)
                select id, 0, 0, 0, 0, '{}' from created
                """).param("host", host).param("count", count).update();
    }

    private UUID seedSubmittedInvite(UUID host, UUID voter, String title) {
        UUID round = jdbc.sql("""
                insert into rounds(owner_id, title, closes_at, status)
                values (:host, :title, now() - interval '1 day', 'CLOSED') returning id
                """).param("host", host).param("title", title).query(UUID.class).single();
        jdbc.sql("insert into round_recipients(round_id, user_id) values (:round, :voter)")
                .param("round", round).param("voter", voter).update();
        jdbc.sql("insert into activity_items(user_id, kind, entity_id) values (:voter, 'ROUND_INVITE', :round)")
                .param("voter", voter).param("round", round).update();
        jdbc.sql("insert into ballots(round_id, voter_id) values (:round, :voter)")
                .param("round", round).param("voter", voter).update();
        return round;
    }

    @Test
    void activityFeedDistinguishesAnEmptyAccountFromAMissingAccount() throws Exception {
        UUID empty = profile("activityempty");
        UUID missing = UUID.randomUUID();
        for (String view : List.of("NOTIFICATIONS", "SUBMITTED_VOTES")) {
            http.perform(get("/v1/activity/feed").param("view", view).with(as(empty)))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.items").isEmpty());
            http.perform(get("/v1/activity/feed").param("view", view).with(as(missing)))
                    .andExpect(status().isNotFound()).andExpect(jsonPath("$.code").value("PROFILE_REQUIRED"));
        }
        http.perform(get("/v1/activity/feed").param("view", "NOTIFICATIONS").param("cursor", "invalid").with(as(missing)))
                .andExpect(status().isNotFound()).andExpect(jsonPath("$.code").value("PROFILE_REQUIRED"));
    }

    @Test
    void activityCursorPagesTiedDatesAndRechecksVisibilityBeforeReturningNotModified() throws Exception {
        UUID host = profile("activitycursorhost");
        UUID viewer = profile("activitycursorviewer");
        seedHostedRounds(host, 52);
        jdbc.sql("""
                insert into round_recipients(round_id, user_id)
                select id, :viewer from rounds where owner_id = :host
                """).param("viewer", viewer).param("host", host).update();
        jdbc.sql("""
                insert into activity_items(id, user_id, kind, entity_id, created_at)
                select (left(replace(cast(:viewer as text), '-', ''), 20) || lpad(split_part(title, ' ', 2), 12, '0'))::uuid,
                    :viewer, 'ROUND_INVITE', id, statement_timestamp()
                from rounds where owner_id = :host
                """).param("viewer", viewer).param("host", host).update();

        String feed = "/v1/activity/feed";
        var first = http.perform(get(feed).with(as(viewer)).param("view", "NOTIFICATIONS").param("q", "fixture"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items.length()").value(50))
                .andExpect(jsonPath("$.items[0].label").value("Fixture 52"))
                .andExpect(jsonPath("$.items[49].label").value("Fixture 3")).andReturn();
        String cursor = field(first, "nextCursor");
        var second = http.perform(get(feed).with(as(viewer)).param("view", "NOTIFICATIONS")
                        .param("q", " fixture ").param("cursor", cursor))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items.length()").value(2))
                .andExpect(jsonPath("$.items[0].label").value("Fixture 2"))
                .andExpect(jsonPath("$.items[1].label").value("Fixture 1"))
                .andExpect(jsonPath("$.nextCursor").doesNotExist()).andReturn();
        String tag = second.getResponse().getHeader("ETag");
        assertThat(tag).isNotBlank();
        http.perform(get(feed).with(as(viewer)).param("view", "NOTIFICATIONS")
                        .param("q", "fixture").param("cursor", cursor).header("If-None-Match", tag))
                .andExpect(status().isNotModified());

        jdbc.sql("insert into blocks(blocker_id, blocked_id) values (:viewer, :host)")
                .param("viewer", viewer).param("host", host).update();
        http.perform(get(feed).with(as(viewer)).param("view", "NOTIFICATIONS")
                        .param("q", "fixture").param("cursor", cursor).header("If-None-Match", tag))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items").isEmpty());
        http.perform(get(feed).with(as(UUID.randomUUID())).param("view", "NOTIFICATIONS").param("cursor", cursor))
                .andExpect(status().isNotFound()).andExpect(jsonPath("$.code").value("PROFILE_REQUIRED"));
    }

    @Test
    void submittedVotesFeedPagesBySubmissionTimeAndKeepsSharedVisibility() throws Exception {
        UUID host = profile("submittedfeedhost");
        UUID voter = profile("submittedfeedvoter");
        UUID blockedHost = profile("submittedfeedblocked");
        UUID suspendedHost = profile("submittedfeedsuspended");

        seedHostedRounds(host, 53);
        jdbc.sql("update rounds set status='CLOSED' where owner_id=:host").param("host", host).update();
        jdbc.sql("""
                insert into round_recipients(round_id, user_id)
                select id, :voter from rounds where owner_id=:host
                """).param("voter", voter).param("host", host).update();
        jdbc.sql("""
                insert into activity_items(id, user_id, kind, entity_id, created_at)
                select lpad(split_part(title, ' ', 2), 32, '0')::uuid, :voter, 'ROUND_INVITE', id, created_at
                from rounds where owner_id=:host
                """).param("voter", voter).param("host", host).update();
        // Submission order reverses activity creation order, with a timestamp tie at the page boundary.
        jdbc.sql("""
                insert into ballots(round_id, voter_id, submitted_at)
                select id, :voter, now() - (54 - greatest(split_part(title, ' ', 2)::integer, 4)) * interval '1 minute'
                from rounds where owner_id=:host
                """).param("voter", voter).param("host", host).update();

        seedSubmittedInvite(blockedHost, voter, "Blocked submitted fixture");
        jdbc.sql("insert into blocks(blocker_id, blocked_id) values (:voter, :host)")
                .param("voter", voter).param("host", blockedHost).update();
        UUID unsubmittedRound = seedSubmittedInvite(host, voter, "Unsubmitted fixture");
        jdbc.sql("delete from ballots where round_id=:round and voter_id=:voter")
                .param("round", unsubmittedRound).param("voter", voter).update();
        UUID deletedRound = seedSubmittedInvite(host, voter, "Deleted submitted fixture");
        jdbc.sql("update rounds set status='DELETED' where id=:round").param("round", deletedRound).update();
        seedSubmittedInvite(suspendedHost, voter, "Suspended submitted fixture");
        jdbc.sql("update accounts set suspended_at=now() where id=:host").param("host", suspendedHost).update();

        var request = get("/v1/activity/feed").with(as(voter)).param("view", "SUBMITTED_VOTES");
        var first = http.perform(request).andExpect(status().isOk())
                .andExpect(jsonPath("$.items.length()").value(50))
                .andExpect(jsonPath("$.items[0].label").value("Fixture 53"))
                .andExpect(jsonPath("$.items[0].pending").value(false)).andReturn();
        String firstCursor = field(first, "nextCursor");
        var second = http.perform(get("/v1/activity/feed").with(as(voter)).param("view", "SUBMITTED_VOTES")
                        .param("cursor", firstCursor))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items.length()").value(3))
                .andExpect(jsonPath("$.items[0].label").value("Fixture 3"))
                .andExpect(jsonPath("$.nextCursor").doesNotExist()).andReturn();
        var firstIds = new HashSet<String>();
        json.readTree(first.getResponse().getContentAsString()).get("items")
                .forEach(item -> firstIds.add(item.get("id").asString()));
        var secondIds = new HashSet<String>();
        json.readTree(second.getResponse().getContentAsString()).get("items")
                .forEach(item -> secondIds.add(item.get("id").asString()));
        assertThat(firstIds).hasSize(50).doesNotContainAnyElementsOf(secondIds);
        assertThat(secondIds).hasSize(3);

        http.perform(get("/v1/activity/feed").with(as(voter)).param("view", "SUBMITTED_VOTES")
                        .param("q", "fIXTURE 53"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items.length()").value(1))
                .andExpect(jsonPath("$.items[0].label").value("Fixture 53"));
        http.perform(get("/v1/activity/feed").with(as(voter)).param("view", "SUBMITTED_VOTES").param("q", "%"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items").isEmpty());
        http.perform(get("/v1/activity/feed").with(as(voter)).param("view", "SUBMITTED_VOTES")
                        .header("If-None-Match", first.getResponse().getHeader("ETag")))
                .andExpect(status().isNotModified());
        for (String hiddenTitle : List.of("Blocked submitted fixture", "Unsubmitted fixture",
                "Deleted submitted fixture", "Suspended submitted fixture")) {
            http.perform(get("/v1/activity/feed").with(as(voter)).param("view", "SUBMITTED_VOTES")
                            .param("q", hiddenTitle))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.items").isEmpty());
        }
    }

    @Test
    void groupsPreserveMemberOrderAndFilterIneligibleMembers() throws Exception {
        UUID owner = profile("groupowner");
        UUID first = profile("groupfirst");
        UUID second = profile("groupsecond");
        UUID outsider = profile("groupoutsider");
        jdbc.sql("""
                insert into friendships(user_id, friend_id)
                values (:owner, :first), (:first, :owner), (:owner, :second), (:second, :owner)
                """).param("owner", owner).param("first", first).param("second", second).update();

        http.perform(post("/v1/groups").with(as(owner)).contentType(MediaType.APPLICATION_JSON)
                .content("""
                        {"name":"Friends","memberIds":[null]}
                        """))
                .andExpect(status().isBadRequest());

        var created = http.perform(post("/v1/groups").with(as(owner)).contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(Map.of("name", "Friends",
                        "memberIds", List.of(second, outsider, first, second)))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.memberIds", contains(second.toString(), first.toString()))).andReturn();
        String group = field(created, "id");
        http.perform(get("/v1/groups").with(as(owner))).andExpect(status().isOk())
                .andExpect(jsonPath("$[0].memberIds", contains(second.toString(), first.toString())));
        http.perform(get("/v1/groups/{id}", group).with(as(outsider))).andExpect(status().isForbidden());

        http.perform(put("/v1/groups/{id}", group).with(as(owner)).contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(Map.of("name", "Friends", "memberIds", List.of(first, second)))))
                .andExpect(status().isOk()).andExpect(jsonPath("$.memberIds", contains(first.toString(), second.toString())));
        http.perform(put("/v1/groups/{id}", group).with(as(owner)).contentType(MediaType.APPLICATION_JSON)
                .content("""
                        {"name":"Friends","memberIds":[]}
                        """))
                .andExpect(status().isOk()).andExpect(jsonPath("$.memberIds").isEmpty());
        http.perform(get("/v1/groups/{id}", group).with(as(owner))).andExpect(status().isOk())
                .andExpect(jsonPath("$.memberIds").isEmpty());
    }

    @Test
    void privateRoundDeduplicatesRecipientsAndVotesAndRemovesDeletedVoter() throws Exception {
        UUID host = profile("hostsings");
        UUID voter = profile("friendvotes");
        UUID stranger = profile("otherfriend");
        String request = field(http.perform(post("/v1/friend-requests").with(as(host))
                .contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(Map.of("recipientId", voter))))
                .andExpect(status().isOk()).andReturn(), "id");
        http.perform(post("/v1/friend-requests/{id}/decision", request).with(as(host))
                .contentType(MediaType.APPLICATION_JSON).content("""
                        {"decision":"ACCEPT"}
                        """)).andExpect(status().isForbidden());
        http.perform(post("/v1/friend-requests/{id}/decision", request).with(as(voter))
                .contentType(MediaType.APPLICATION_JSON).content("""
                        {"decision":"ACCEPT"}
                        """)).andExpect(status().isOk());

        String groupInput = json.writeValueAsString(Map.of("name", "Karaoke", "memberIds", List.of(voter)));
        String group = field(http.perform(post("/v1/groups").with(as(host)).header("Idempotency-Key", "group-once")
                .contentType(MediaType.APPLICATION_JSON)
                .content(groupInput))
                .andExpect(status().isOk()).andReturn(), "id");
        http.perform(post("/v1/groups").with(as(host)).header("Idempotency-Key", "group-once")
                .contentType(MediaType.APPLICATION_JSON).content(groupInput))
                .andExpect(status().isOk()).andExpect(jsonPath("$.id").value(group));
        http.perform(post("/v1/groups").with(as(host)).header("Idempotency-Key", "group-once")
                .contentType(MediaType.APPLICATION_JSON).content(groupInput.replace("Karaoke", "Changed")))
                .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("IDEMPOTENCY_MISMATCH"));

        byte[] detail = jpeg(200, 120);
        byte[] thumbnail = jpeg(96, 96);
        UUID uploadKey = UUID.randomUUID();
        String photo = transferAndAwait(host, uploadKey, "ROUND", detail, thumbnail).getAssetId().toString();
        http.perform(reserveUpload(host, uploadKey, "ROUND", detail, thumbnail))
                .andExpect(status().isAccepted()).andExpect(jsonPath("$.assetId").value(photo));
        assertThat(transferAndAwait(stranger, uploadKey, "ROUND", detail, thumbnail).getAssetId().toString())
                .isNotEqualTo(photo);
        var draft = json.writeValueAsString(Map.of("title", "Karaoke comeback", "assetId", photo,
                "questions", List.of("Song choice", "Stage presence"),
                "recipients", Map.of("friendIds", List.of(voter), "groupIds", List.of(group))));
        var published = http.perform(post("/v1/rounds").with(as(host)).header("Idempotency-Key", "karaoke-once")
                .contentType(MediaType.APPLICATION_JSON).content(draft))
                .andExpect(status().isOk()).andReturn();
        String round = field(published, "id");
        assertThat(OffsetDateTime.parse(field(published, "closesAt")).toInstant())
                .isEqualTo(OffsetDateTime.parse(field(published, "openedAt")).toInstant().plusSeconds(14 * 24 * 3600));
        http.perform(post("/v1/rounds").with(as(host)).header("Idempotency-Key", "karaoke-once")
                .contentType(MediaType.APPLICATION_JSON).content(draft))
                .andExpect(status().isOk()).andExpect(jsonPath("$.id").value(round));
        http.perform(post("/v1/rounds").with(as(host)).header("Idempotency-Key", "karaoke-once")
                .contentType(MediaType.APPLICATION_JSON).content(draft.replace("Karaoke comeback", "Edited photo title")))
                .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("IDEMPOTENCY_MISMATCH"));
        http.perform(get("/v1/rounds/published").with(as(host)).header("Idempotency-Key", "karaoke-once"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.id").value(round));
        http.perform(get("/v1/rounds/published").with(as(voter)).header("Idempotency-Key", "karaoke-once"))
                .andExpect(status().isNotFound());

        http.perform(get("/v1/activity").with(as(host))).andExpect(status().isOk())
                .andExpect(jsonPath("$[?(@.kind == 'ROUND_SENT')]").isEmpty());
        http.perform(get("/v1/activity").with(as(host)).param("includeRoundDelivery", "true"))
                .andExpect(status().isOk()).andExpect(jsonPath("$[?(@.kind == 'ROUND_SENT')].entityId").value(contains(round)));
        http.perform(get("/v1/activity").with(as(voter)).param("includeRoundDelivery", "true"))
                .andExpect(status().isOk()).andExpect(jsonPath("$[?(@.kind == 'ROUND_SENT')]").isEmpty());

        http.perform(get("/r/{id}", round)).andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(content().string(containsString("Install the app")))
                .andExpect(content().string(containsString("https://install.example.test")))
                .andExpect(content().string(not(containsString("Karaoke comeback"))));
        http.perform(get("/.well-known/apple-app-site-association")).andExpect(status().isOk())
                .andExpect(jsonPath("$.applinks.details[0].components[1]['/']").value("/r/*"));
        http.perform(get("/v1/rounds/{id}", round)).andExpect(status().isUnauthorized())
                .andExpect(header().exists("WWW-Authenticate"))
                .andExpect(jsonPath("$.code").value("AUTH_REQUIRED"))
                .andExpect(jsonPath("$.requestId").isNotEmpty());
        http.perform(get("/v1/rounds/{id}", round).with(as(stranger))).andExpect(status().isNotFound());
        http.perform(get("/v1/media/{id}", photo).with(as(stranger))).andExpect(status().isNotFound());
        http.perform(get("/v1/media/{id}", photo).with(as(stranger)).param("variant", "THUMBNAIL"))
                .andExpect(status().isNotFound());
        http.perform(get("/v1/media/{id}", photo).with(as(voter))).andExpect(status().isOk())
                .andExpect(content().contentType(MediaType.IMAGE_JPEG))
                .andExpect(content().bytes(detail));
        http.perform(get("/v1/media/{id}", photo).with(as(voter)).param("variant", "THUMBNAIL"))
                .andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", "no-store, private"))
                .andExpect(content().bytes(thumbnail));
        http.perform(get("/v1/activity").with(as(voter))).andExpect(status().isOk())
                .andExpect(jsonPath("$[?(@.kind == 'ROUND_INVITE')].entityId").value(contains(round)))
                .andExpect(jsonPath("$[?(@.kind == 'ROUND_INVITE')].label").value(contains("Karaoke comeback")))
                .andExpect(jsonPath("$[?(@.kind == 'ROUND_INVITE')].pending").value(contains(true)));
        http.perform(get("/v1/activity").with(as(stranger))).andExpect(status().isOk())
                .andExpect(jsonPath("$[?(@.entityId == '" + round + "')]").isEmpty());
        jdbc.sql("""
                with history as (
                    insert into friend_requests (sender_id, recipient_id, status)
                    select :sender, :owner, 'DECLINED' from generate_series(1, 101) returning id
                )
                insert into activity_items (user_id, kind, entity_id)
                select :owner, 'FRIEND_REQUEST', id from history
                """).param("sender", stranger).param("owner", voter).update();
        http.perform(get("/v1/activity").with(as(voter)))
                .andExpect(status().isOk()).andExpect(jsonPath("$[?(@.entityId == '" + round + "')]").isEmpty());
        var pending = http.perform(get("/v1/activity/feed").param("view", "ACTIVE_VOTING").with(as(voter)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items[0].entityId").value(round))
                .andExpect(jsonPath("$.items[0].roundAssetId").value(photo))
                .andExpect(jsonPath("$.items[0].roundHostName").isNotEmpty())
                .andExpect(jsonPath("$.items[0].roundQuestionCount").value(2))
                .andExpect(jsonPath("$.items[0].roundClosesAt").value(field(published, "closesAt")))
                .andExpect(jsonPath("$.items[0].submittedAt").doesNotExist()).andReturn();
        http.perform(get("/v1/activity/feed").param("view", "SUBMITTED_VOTES").with(as(voter)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items").isEmpty());
        http.perform(get("/v1/activity/feed").param("view", "ACTIVE_VOTING").with(as(voter))
                .header("If-None-Match", pending.getResponse().getHeader("ETag"))).andExpect(status().isNotModified());
        var history = http.perform(get("/v1/activity/feed").param("view", "HISTORY").with(as(voter)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items.length()").value(50)).andReturn();
        http.perform(get("/v1/activity/feed").param("view", "HISTORY").param("cursor", field(history, "nextCursor"))
                .with(as(voter))).andExpect(status().isOk()).andExpect(jsonPath("$.items.length()").value(50))
                .andExpect(jsonPath("$.items[?(@.id == '" + json.readTree(history.getResponse().getContentAsString())
                        .get("items").get(49).get("id").asString() + "')]").isEmpty());
        jdbc.sql("""
                delete from activity_items where user_id = :owner and kind = 'FRIEND_REQUEST'
                    and entity_id in (select id from friend_requests where sender_id = :sender and recipient_id = :owner)
                """).param("sender", stranger).param("owner", voter).update();
        http.perform(get("/v1/rounds/{id}/results", round).with(as(voter))).andExpect(status().is4xxClientError());
        assertThat(jdbc.sql("select count(*) from push_deliveries").query(Long.class).single()).isZero();


        http.perform(put("/v1/rounds/{id}/ballot", round).with(as(voter))
                .contentType(MediaType.APPLICATION_JSON).content("""
                        {"scores":[null,null]}
                        """))
                .andExpect(status().isBadRequest());
        http.perform(get("/v1/rounds/{id}", round).param("includeInitialResults", "true").with(as(voter)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.initialResults").doesNotHaveJsonPath());
        http.perform(get("/v1/rounds/{id}", round).param("includeInitialResults", "true").with(as(stranger)))
                .andExpect(status().isNotFound());
        var questions = json.readTree(published.getResponse().getContentAsString()).get("questions");
        var first = Map.of("questionId", questions.get(0).get("id").asString(), "score", 0);
        var second = Map.of("questionId", questions.get(1).get("id").asString(), "score", 5);
        var unknown = Map.of("questionId", UUID.randomUUID().toString(), "score", 2);
        for (var invalid : List.of(List.of(first), List.of(first, first), List.of(first, unknown))) {
            http.perform(put("/v1/rounds/{id}/ballot", round).with(as(voter))
                    .contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(Map.of("scores", invalid))))
                    .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("INCOMPLETE_BALLOT"));
        }
        for (Number invalid : List.of(-1, 6, 2.5)) {
            var invalidScore = Map.of("questionId", questions.get(0).get("id").asString(), "score", invalid);
            http.perform(put("/v1/rounds/{id}/ballot", round).with(as(voter)).contentType(MediaType.APPLICATION_JSON)
                    .content(json.writeValueAsString(Map.of("scores", List.of(invalidScore, second)))))
                    .andExpect(status().isBadRequest());
        }
        var ballot = json.writeValueAsString(Map.of("scores", List.of(second, first)));
        var receiptTimes = new ArrayList<OffsetDateTime>();
        for (int attempt = 0; attempt < 2; attempt++) {
            var receipt = http.perform(put("/v1/rounds/{id}/ballot", round).with(as(voter))
                    .contentType(MediaType.APPLICATION_JSON).content(ballot)).andExpect(status().isOk())
                    .andExpect(jsonPath("$.summary").exists()).andExpect(jsonPath("$.summary.invitedCount").value(1))
                    .andExpect(jsonPath("$.summary.votedCount").value(attempt))
                    .andExpect(jsonPath("$.summary.average").doesNotExist())
                    .andExpect(jsonPath("$.summary.questions").isEmpty()).andReturn();
            receiptTimes.add(OffsetDateTime.parse(field(receipt, "submittedAt")));
            roundSummaries.refreshPending();
        }
        var differentBallot = json.writeValueAsString(Map.of("scores", List.of(
                Map.of("questionId", questions.get(0).get("id").asString(), "score", 3),
                Map.of("questionId", questions.get(1).get("id").asString(), "score", 5))));
        http.perform(put("/v1/rounds/{id}/ballot", round).with(as(voter))
                .contentType(MediaType.APPLICATION_JSON).content(differentBallot)).andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("BALLOT_ALREADY_SUBMITTED"));
        http.perform(get("/v1/activity/feed").param("view", "ACTIVE_VOTING").with(as(voter)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items").isEmpty());
        var submitted = http.perform(get("/v1/activity/feed").param("view", "SUBMITTED_VOTES").with(as(voter)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items.length()").value(1))
                .andExpect(jsonPath("$.items[0].entityId").value(round))
                .andExpect(jsonPath("$.items[0].pending").value(false)).andReturn();
        var storedSubmission = jdbc.sql("select submitted_at from ballots where round_id = :round and voter_id = :voter")
                .param("round", UUID.fromString(round)).param("voter", voter).query(OffsetDateTime.class).single();
        assertThat(receiptTimes).extracting(OffsetDateTime::toInstant).containsExactly(
                storedSubmission.toInstant(), storedSubmission.toInstant());
        assertThat(OffsetDateTime.parse(json.readTree(submitted.getResponse().getContentAsString())
                .at("/items/0/submittedAt").asString()).toInstant()).isEqualTo(storedSubmission.toInstant());
        http.perform(get("/v1/activity/feed").param("view", "NOTIFICATIONS").with(as(voter)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items[?(@.kind == 'ROUND_INVITE')].entityId").value(contains(round)));
        for (String view : List.of("NOTIFICATIONS", "SUBMITTED_VOTES")) {
            http.perform(get("/v1/activity/feed").param("view", view).with(as(stranger)))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.items[?(@.entityId == '" + round + "')]").isEmpty());
        }
        var legacyResults = http.perform(get("/v1/rounds/{id}/results", round).with(as(voter))).andExpect(status().isOk())
                .andExpect(jsonPath("$.ownBallot.scores[0].score").value(0))
                .andExpect(jsonPath("$.ownBallot.summary.votedCount").value(1))
                .andExpect(jsonPath("$.ownBallotDetails").doesNotExist())
                .andExpect(jsonPath("$.summary.votedCount").value(1))
                .andExpect(jsonPath("$.summary.average").doesNotExist())
                .andExpect(jsonPath("$.summary.questions").isEmpty())
                .andExpect(jsonPath("$.ballots[0]").doesNotExist()).andReturn();
        var compactResults = http.perform(get("/v1/rounds/{id}/results", round).with(as(voter))
                        .param("compactOwnBallot", "true").header("If-None-Match", legacyResults.getResponse().getHeader("ETag")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.ownBallot").doesNotExist())
                .andExpect(jsonPath("$.ownBallotDetails.scores[0].score").value(0))
                .andExpect(jsonPath("$.ownBallotDetails.scores[1].score").value(5))
                .andExpect(jsonPath("$.ownBallotDetails.summary").doesNotExist())
                .andExpect(jsonPath("$.summary.average").doesNotExist())
                .andExpect(jsonPath("$.summary.questions").isEmpty()).andReturn();
        assertThat(OffsetDateTime.parse(json.readTree(compactResults.getResponse().getContentAsString())
                .at("/ownBallotDetails/submittedAt").asString()).toInstant()).isEqualTo(storedSubmission.toInstant());
        var bundled = http.perform(get("/v1/rounds/{id}", round).param("includeInitialResults", "true").with(as(voter)))
                .andExpect(status().isOk()).andReturn();
        assertThat(json.readTree(bundled.getResponse().getContentAsString()).get("initialResults"))
                .isEqualTo(json.readTree(compactResults.getResponse().getContentAsString()));
        http.perform(get("/v1/rounds/{id}", round).with(as(voter)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.initialResults").doesNotHaveJsonPath());
        http.perform(get("/v1/rounds/{id}", round).param("includeInitialResults", "true").with(as(host)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.initialResults.summary.average").value(2.5))
                .andExpect(jsonPath("$.initialResults.ballots").isEmpty());
        String compactTag = compactResults.getResponse().getHeader("ETag");
        http.perform(get("/v1/rounds/{id}/results", round).with(as(voter)).param("compactOwnBallot", "true")
                        .header("If-None-Match", compactTag))
                .andExpect(status().isNotModified());
        UUID roundId = UUID.fromString(round);
        jdbc.sql("delete from round_summaries where round_id = :round").param("round", roundId).update();
        http.perform(get("/v1/rounds/{id}/results", round).with(as(voter)).param("compactOwnBallot", "true")
                        .header("If-None-Match", compactTag))
                .andExpect(status().isNotModified());
        roundSummaries.refresh(roundId);
        http.perform(get("/v1/activity").with(as(voter))).andExpect(status().isOk())
                .andExpect(jsonPath("$[?(@.kind == 'ROUND_INVITE')].pending").value(contains(false)));
        var result = http.perform(get("/v1/rounds/{id}/results", round).with(as(host))).andExpect(status().isOk())
                .andExpect(jsonPath("$.summary.average").value(2.5))
                .andExpect(jsonPath("$.summary.questions.length()").value(2))
                .andExpect(jsonPath("$.ballots[0].voter.id").value(voter.toString()))
                .andExpect(jsonPath("$.ballots[0].voter.displayName").value("friendvotes"))
                .andExpect(jsonPath("$.ballots[0].scores[0].questionId").value(first.get("questionId")))
                .andExpect(jsonPath("$.ballots[0].scores[0].score").value(0))
                .andExpect(jsonPath("$.ballots[0].scores[1].questionId").value(second.get("questionId")))
                .andExpect(jsonPath("$.ballots[0].scores[1].score").value(5)).andReturn();
        assertThat(OffsetDateTime.parse(json.readTree(result.getResponse().getContentAsString())
                .at("/ballots/0/submittedAt").asString()).toInstant()).isEqualTo(storedSubmission.toInstant());
        var compact = http.perform(get("/v1/rounds/{id}/results", round).with(as(host)).param("includeBallots", "false"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.summary.average").value(2.5))
                .andExpect(jsonPath("$.ballots[0]").doesNotExist()).andReturn();
        http.perform(get("/v1/rounds/{id}/results", round).with(as(host)).param("includeBallots", "false")
                        .header("If-None-Match", compact.getResponse().getHeader("ETag")))
                .andExpect(status().isNotModified());
        String etag = result.getResponse().getHeader("ETag");
        assertThat(etag).isNotBlank();
        http.perform(get("/v1/rounds/{id}/results", round).with(as(host)).header("If-None-Match", etag))
                .andExpect(status().isNotModified());
        var openRounds = get("/v1/me/rounds").param("openOnly", "true").with(as(host));
        var feed = http.perform(openRounds)
                .andExpect(status().isOk()).andExpect(jsonPath("$.items[0].id").value(round)).andReturn();
        String feedTag = feed.getResponse().getHeader("ETag");
        assertThat(feedTag).isNotBlank();
        http.perform(openRounds.header("If-None-Match", feedTag)).andExpect(status().isNotModified());
        http.perform(get("/v1/me/rounds").param("openOnly", "true").with(as(voter)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items").isEmpty());
        http.perform(post("/v1/rounds/{id}/close", round).with(as(host))).andExpect(status().isNoContent());
        http.perform(openRounds)
                .andExpect(status().isOk()).andExpect(jsonPath("$.items").isEmpty());
        http.perform(get("/v1/me/rounds").with(as(host)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items[0].status").value("CLOSED"));
        var closedResults = http.perform(get("/v1/rounds/{id}/results", round).with(as(voter)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.status").value("CLOSED"))
                .andExpect(jsonPath("$.summary.votedCount").value(1))
                .andExpect(jsonPath("$.summary.average").doesNotExist())
                .andExpect(jsonPath("$.summary.questions").isEmpty())
                .andExpect(jsonPath("$.ownBallot.scores[1].score").value(5)).andReturn();
        http.perform(put("/v1/rounds/{id}/hidden", round).with(as(host))
                .contentType(MediaType.APPLICATION_JSON).content("""
                        {"hidden":true}
                        """)).andExpect(status().isNoContent());
        http.perform(get("/v1/me/rounds").with(as(host))).andExpect(status().isOk()).andExpect(jsonPath("$.items").isEmpty());
        http.perform(get("/v1/me/rounds").param("includeHidden", "true").with(as(host))).andExpect(status().isOk())
                .andExpect(jsonPath("$.items[0].id").value(round));
        int year = Year.now(ZoneOffset.UTC).getValue();
        http.perform(get("/v1/me/rounds").param("includeHidden", "true").param("year", Integer.toString(year))
                .with(as(host))).andExpect(status().isOk()).andExpect(jsonPath("$.items[0].id").value(round));
        http.perform(get("/v1/me/rounds").param("includeHidden", "true").param("year", Integer.toString(year - 1))
                .with(as(host))).andExpect(status().isOk()).andExpect(jsonPath("$.items").isEmpty());
        http.perform(put("/v1/blocks/{id}", voter).with(as(host))).andExpect(status().isNoContent());
        http.perform(get("/v1/rounds/{id}/results", round).with(as(voter))
                        .header("If-None-Match", closedResults.getResponse().getHeader("ETag")))
                .andExpect(status().isNotFound());
        http.perform(get("/v1/media/{id}", photo).with(as(voter))).andExpect(status().isNotFound());
        http.perform(get("/v1/media/{id}", photo).with(as(voter)).param("variant", "THUMBNAIL"))
                .andExpect(status().isNotFound());
        http.perform(get("/v1/rounds/{id}/results", round).with(as(host)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.summary.votedCount").value(0))
                .andExpect(jsonPath("$.ballots").isEmpty());
        http.perform(delete("/v1/blocks/{id}", voter).with(as(host))).andExpect(status().isNoContent());
        http.perform(get("/v1/activity").with(as(voter))).andExpect(status().isOk())
                .andExpect(jsonPath("$[?(@.entityId == '" + round + "')]").isEmpty());
        http.perform(get("/v1/rounds/{id}", round).with(as(voter))).andExpect(status().isNotFound());
        http.perform(delete("/v1/me").with(as(voter))).andExpect(status().isForbidden());
        http.perform(delete("/v1/me").with(jwt().jwt(token -> token.subject(voter.toString()).claim("sid", voter.toString()).claim("email_code_at",
                List.of(Instant.now().toString())))))
                .andExpect(status().isNoContent());
        http.perform(get("/v1/rounds/{id}/results", round).with(as(host)).header("If-None-Match", etag))
                .andExpect(status().isOk()).andExpect(jsonPath("$.summary.votedCount").value(0))
                .andExpect(jsonPath("$.summary.average").doesNotExist());
        http.perform(get("/v1/me").with(as(voter))).andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("ACCESS_DENIED"))
                .andExpect(jsonPath("$.requestId").isNotEmpty());
    }

    @Test
    void productBriefBallotsIncludeZeroAndRevealTheAverageAtThreeOfFive() throws Exception {
        UUID host = profile("briefpizzahost");
        var voters = List.of(profile("briefalba"), profile("briefbea"), profile("briefcora"),
                profile("briefdia"), profile("briefeva"));
        jdbc.sql("insert into friendships(user_id, friend_id) select :host, id from accounts where id in (:voters)")
                .param("host", host).param("voters", voters).update();
        UUID photo = UUID.randomUUID();
        jdbc.sql("insert into media_assets(id, owner_id) values (:asset, :owner)")
                .param("asset", photo).param("owner", host).update();
        var prompts = List.of("Flavor", "Crust", "Would order again");
        var draft = json.writeValueAsString(Map.of("title", "Homemade pizza", "assetId", photo, "questions", prompts,
                "recipients", Map.of("friendIds", voters, "groupIds", List.of())));
        var published = http.perform(post("/v1/rounds").with(as(host)).header("Idempotency-Key", "brief-pizza-round")
                        .contentType(MediaType.APPLICATION_JSON).content(draft))
                .andExpect(status().isOk()).andExpect(jsonPath("$.questions[*].label")
                        .value(contains("Flavor", "Crust", "Would order again"))).andReturn();
        String round = field(published, "id");
        var questions = json.readTree(published.getResponse().getContentAsString()).get("questions");
        var ballotPath = "/v1/rounds/{id}/ballot";
        var resultsPath = "/v1/rounds/{id}/results";
        var ratings = List.of(List.of(0, 5, 5), List.of(5, 4, 5), List.of(5, 4, 5));
        var submissions = new ArrayList<String>();
        var receipts = new ArrayList<MvcResult>();
        for (int voter = 0; voter < ratings.size(); voter++) {
            var scores = new ArrayList<Map<String, Object>>();
            for (int question = 0; question < prompts.size(); question++) {
                scores.add(Map.of("questionId", questions.get(question).get("id").asString(), "score", ratings.get(voter).get(question)));
            }
            String body = json.writeValueAsString(Map.of("scores", scores));
            submissions.add(body);
            receipts.add(http.perform(put(ballotPath, round).with(as(voters.get(voter)))
                            .contentType(MediaType.APPLICATION_JSON).content(body))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.summary.votedCount").value(voter)).andReturn());
            roundSummaries.refreshPending();
            if (voter < 2) {
                http.perform(get(resultsPath, round).param("compactOwnBallot", "true").with(as(voters.getFirst())))
                        .andExpect(status().isOk()).andExpect(jsonPath("$.summary.votedCount").value(voter + 1))
                        .andExpect(jsonPath("$.summary.average").doesNotExist()).andExpect(jsonPath("$.summary.questions").isEmpty())
                        .andExpect(jsonPath("$.ownBallotDetails.scores[*].score").value(contains(0, 5, 5)))
                        .andExpect(jsonPath("$.ballots").isEmpty());
            }
        }
        http.perform(put(ballotPath, round).with(as(voters.getFirst())).contentType(MediaType.APPLICATION_JSON)
                        .content(submissions.getFirst()))
                .andExpect(status().isOk()).andExpect(jsonPath("$.submittedAt").value(field(receipts.getFirst(), "submittedAt")))
                .andExpect(jsonPath("$.summary.votedCount").value(3)).andExpect(jsonPath("$.summary.average").value(4.2));

        http.perform(get(resultsPath, round).param("compactOwnBallot", "true").with(as(voters.getFirst())))
                .andExpect(status().isOk()).andExpect(jsonPath("$.role").value("VOTER"))
                .andExpect(jsonPath("$.summary.invitedCount").value(5)).andExpect(jsonPath("$.summary.votedCount").value(3))
                .andExpect(jsonPath("$.summary.average").value(4.2))
                .andExpect(jsonPath("$.ownBallotDetails.scores[*].score").value(contains(0, 5, 5)))
                .andExpect(jsonPath("$.ballots").isEmpty());
        http.perform(get(resultsPath, round).with(as(host))).andExpect(status().isOk())
                .andExpect(jsonPath("$.role").value("HOST"))
                .andExpect(jsonPath("$.summary.invitedCount").value(5)).andExpect(jsonPath("$.summary.votedCount").value(3))
                .andExpect(jsonPath("$.summary.average").value(4.2))
                .andExpect(jsonPath("$.summary.questions[*].average").value(contains(3.3, 4.3, 5.0)))
                .andExpect(jsonPath("$.ballots[*].voter.displayName")
                        .value(containsInAnyOrder("briefalba", "briefbea", "briefcora")));
        http.perform(get("/v1/me/rounds").with(as(host))).andExpect(status().isOk())
                .andExpect(jsonPath("$.items[0].id").value(round)).andExpect(jsonPath("$.items[0].invitedCount").value(5))
                .andExpect(jsonPath("$.items[0].votedCount").value(3)).andExpect(jsonPath("$.items[0].average").value(4.2));
        for (UUID unsubmitted : voters.subList(3, voters.size())) {
            http.perform(get("/v1/rounds/{id}", round).with(as(unsubmitted))).andExpect(status().isOk())
                    .andExpect(jsonPath("$.role").value("VOTER")).andExpect(jsonPath("$.voted").value(false));
            http.perform(get(resultsPath, round).with(as(unsubmitted))).andExpect(status().isForbidden())
                    .andExpect(jsonPath("$.code").value("VOTE_REQUIRED"));
        }
    }

    @Test
    void refreshesDifferentRoundTalliesInTheSameBatch() throws Exception {
        UUID host = profile("batchrefreshhost");
        UUID voter = profile("batchrefreshvoter");
        var rounds = List.of(UUID.randomUUID(), UUID.randomUUID(), UUID.randomUUID());
        UUID rated = rounds.getFirst();
        UUID unanswered = rounds.get(1);
        jdbc.sql("""
                insert into rounds(id, owner_id, title, closes_at)
                values (:rated, :host, 'Rated round', now() + interval '1 day'),
                       (:unanswered, :host, 'Unanswered round', now() + interval '1 day'),
                       (:empty, :host, 'Empty round', now() + interval '1 day')
                """).param("rated", rated).param("unanswered", unanswered).param("empty", rounds.getLast())
                .param("host", host).update();
        jdbc.sql("""
                insert into round_questions(round_id, position, prompt)
                values (:rated, 0, 'First question'), (:rated, 1, 'Second question'),
                       (:unanswered, 0, 'Unanswered question')
                """).param("rated", rated).param("unanswered", unanswered).update();
        jdbc.sql("insert into round_recipients(round_id, user_id) values (:round, :voter)")
                .param("round", rated).param("voter", voter).update();
        jdbc.sql("""
                with ballot as (
                    insert into ballots(round_id, voter_id) values (:round, :voter) returning id
                )
                insert into ballot_scores(round_id, ballot_id, question_id, score)
                select q.round_id, b.id, q.id, 5 * q.position
                from round_questions q cross join ballot b where q.round_id = :round
                """).param("round", rated).param("voter", voter).update();
        jdbc.sql("insert into round_summary_work(round_id) select id from rounds where id in (:rounds)")
                .param("rounds", rounds).update();

        roundSummaries.refreshPending();

        assertThat(jdbc.sql("""
                select count(*) from round_summaries s
                cross join lateral compute_round_summary(s.round_id) canonical
                where s.round_id in (:rounds)
                    and (s.invited_count, s.voted_count, s.score_count, s.score_total, s.question_totals)
                    is not distinct from (canonical.invited_count, canonical.voted_count, canonical.score_count,
                        canonical.score_total, canonical.question_totals)
                """).param("rounds", rounds).query(Integer.class).single()).isEqualTo(3);
        assertThat(jdbc.sql("select count(*) from round_summary_work where round_id in (:rounds)")
                .param("rounds", rounds).query(Integer.class).single()).isZero();
    }

    @Test
    void ballotsShareTheRoundLockAndProjectDurableSummaries() throws Exception {
        UUID host = profile("sharedroundhost");
        var voters = List.of(profile("concurrentalba"), profile("concurrentbea"), profile("concurrentcora"),
                profile("concurrentdia"), profile("concurrenteva"));
        jdbc.sql("insert into friendships(user_id, friend_id) select :host, id from accounts where id in (:voters)")
                .param("host", host).param("voters", voters).update();
        UUID photo = UUID.randomUUID();
        jdbc.sql("insert into media_assets(id, owner_id) values (:asset, :owner)")
                .param("asset", photo).param("owner", host).update();
        var draft = json.writeValueAsString(Map.of("title", "Concurrent votes", "assetId", photo,
                "questions", List.of("How was it?"), "recipients", Map.of("friendIds", voters, "groupIds", List.of())));
        var published = http.perform(post("/v1/rounds").with(as(host)).header("Idempotency-Key", "shared-lock-round")
                        .contentType(MediaType.APPLICATION_JSON).content(draft))
                .andExpect(status().isOk()).andReturn();
        UUID round = UUID.fromString(field(published, "id"));
        var question = json.readTree(published.getResponse().getContentAsString()).at("/questions/0/id").asString();
        var ballotPath = "/v1/rounds/{id}/ballot";
        var body = json.writeValueAsString(Map.of("scores", List.of(Map.of("questionId", question, "score", 0))));
        var different = json.writeValueAsString(Map.of("scores", List.of(Map.of("questionId", question, "score", 5))));

        try (var executor = Executors.newVirtualThreadPerTaskExecutor();
                var holder = context.getBean(javax.sql.DataSource.class).getConnection()) {
            holder.setAutoCommit(false);
            try (var lock = holder.prepareStatement("select id from rounds where id=? for share")) {
                lock.setObject(1, round);
                lock.executeQuery().close();
                try {
                    var start = new CountDownLatch(1);
                    var submissions = new ArrayList<Future<MvcResult>>();
                    for (UUID voter : List.of(voters.get(0), voters.get(0), voters.get(1), voters.get(2))) {
                        submissions.add(executor.submit(() -> {
                            start.await();
                            return http.perform(put(ballotPath, round).with(as(voter))
                                            .contentType(MediaType.APPLICATION_JSON).content(body))
                                    .andExpect(status().isOk()).andExpect(jsonPath("$.scores[0].score").value(0)).andReturn();
                        }));
                    }
                    start.countDown();
                    for (var submission : submissions) submission.get(5, TimeUnit.SECONDS);
                    assertThat(field(submissions.get(0).get(), "submittedAt"))
                            .isEqualTo(field(submissions.get(1).get(), "submittedAt"));
                    roundSummaries.refreshPending();
                    assertThat(jdbc.sql("select count(*) from round_summary_work where round_id=:round")
                            .param("round", round).query(Integer.class).single()).isEqualTo(3);
                } finally {
                    holder.rollback();
                }
            }

            http.perform(put(ballotPath, round).with(as(voters.getFirst()))
                            .contentType(MediaType.APPLICATION_JSON).content(different))
                    .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("BALLOT_ALREADY_SUBMITTED"));
            context.getBean(TransactionTemplate.class).executeWithoutResult(status -> {
                roundSummaries.refreshPending();
                status.setRollbackOnly();
            });
            assertThat(jdbc.sql("select count(*) from round_summary_work where round_id=:round")
                    .param("round", round).query(Integer.class).single()).isEqualTo(3);
            http.perform(get("/v1/rounds/{id}/results", round).with(as(host)))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.summary.votedCount").value(0));
            roundSummaries.refreshPending();
            http.perform(get("/v1/rounds/{id}/results", round).with(as(host)))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.summary.votedCount").value(3));

            jdbc.sql("delete from round_summaries where round_id=:round").param("round", round).update();
            http.perform(put(ballotPath, round).with(as(voters.get(3)))
                            .contentType(MediaType.APPLICATION_JSON).content(body))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.summary.votedCount").value(4));

            try (var close = holder.prepareStatement("update rounds set status='CLOSED' where id=?")) {
                close.setObject(1, round);
                close.executeUpdate();
                var vote = executor.submit(() -> http.perform(put(ballotPath, round).with(as(voters.getLast()))
                                .contentType(MediaType.APPLICATION_JSON).content(body))
                        .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("VOTING_ENDED")));
                try (var waiting = holder.createStatement()) {
                    long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(5);
                    boolean blocked = false;
                    while (!blocked && System.nanoTime() < deadline) {
                        try (var rows = waiting.executeQuery("""
                                select exists(select from pg_stat_activity where pg_backend_pid()=any(pg_blocking_pids(pid)))
                                """)) {
                            rows.next();
                            blocked = rows.getBoolean(1);
                        }
                        if (!blocked) Thread.sleep(20);
                    }
                    assertThat(blocked).isTrue();
                } finally {
                    holder.commit();
                }
                vote.get(5, TimeUnit.SECONDS);
            }
        }

        assertThat(jdbc.sql("select count(*) from ballots where round_id=:round")
                .param("round", round).query(Integer.class).single()).isEqualTo(4);
        http.perform(put("/v1/blocks/{id}", voters.get(3)).with(as(host))).andExpect(status().isNoContent());
        http.perform(get("/v1/rounds/{id}/results", round).with(as(voters.get(3))))
                .andExpect(status().isNotFound());
        http.perform(get("/v1/rounds/{id}/results", round).with(as(host)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.summary.votedCount").value(3));
        roundSummaries.refreshPending();
        assertThat(jdbc.sql("select count(*) from round_summary_work where round_id=:round")
                .param("round", round).query(Integer.class).single()).isZero();
        assertThat(jdbc.sql("select voted_count from round_summaries where round_id=:round")
                .param("round", round).query(Integer.class).single()).isEqualTo(3);
        assertThat(jdbc.sql("select count(*) from ballots where round_id=:round")
                .param("round", round).query(Integer.class).single()).isEqualTo(3);
        assertThat(jdbc.sql("select kind from activity_items where entity_id=:round and user_id=:host")
                .param("round", round).param("host", host).query(String.class).list()).contains("FIRST_BALLOT")
                .doesNotContain("ALL_VOTES_IN");
    }

    @Test
    @ExtendWith(OutputCaptureExtension.class)
    void requestCompletionLogsOnlyTheMappedRouteAndCorrelatesWithTheResponse(CapturedOutput output) throws Exception {
        UUID reader = profile("requestlogs");
        String token = "private-fixture-segment";
        var denied = http.perform(post("/v1/friend-links/{token}/accept", token).with(as(reader))
                .param("search", "private-fixture-search").header("X-Request-ID", "private-fixture-header"))
                .andExpect(status().isNotFound()).andReturn();
        String id = denied.getResponse().getHeader("X-Request-ID");
        String requestLogs = String.join("\n", output.getAll().lines().filter(line -> line.contains("API request completed")).toList());
        assertThat(requestLogs).containsPattern("requestId=" + id + ".*method=POST, route=/v1/friend-links/\\{token\\}/accept, status=404, durationMs=\\d+")
                .doesNotContain(reader.toString(), token, "private-fixture-search", "private-fixture-header");
    }

    @Test
    void roundInviteSendsCountNewRecipientsAndReplayAfterClosing() throws Exception {
        UUID host = profile("invitesendhost");
        UUID invited = profile("invitesendoriginal");
        UUID added = profile("invitesendnew");
        UUID ineligible = profile("invitesendother");
        jdbc.sql("insert into friendships(user_id, friend_id) values (:host, :invited), (:host, :added)")
                .param("host", host).param("invited", invited).param("added", added).update();
        UUID photo = UUID.randomUUID();
        jdbc.sql("insert into media_assets(id, owner_id) values (:asset, :owner)")
                .param("asset", photo).param("owner", host).update();
        String draft = json.writeValueAsString(Map.of("title", "More invitations", "assetId", photo,
                "questions", List.of("How did it go?"), "recipients", Map.of("friendIds", List.of(invited), "groupIds", List.of())));
        var published = http.perform(post("/v1/rounds").with(as(host)).header("Idempotency-Key", "publish-for-invites")
                .contentType(MediaType.APPLICATION_JSON).content(draft)).andExpect(status().isOk()).andReturn();
        UUID round = UUID.fromString(field(published, "id"));
        String selection = json.writeValueAsString(Map.of("friendIds", List.of(invited, added, added, ineligible),
                "groupIds", List.of()));

        http.perform(post("/v1/rounds/{id}/invites", round).with(as(host)).header("Idempotency-Key", "invite-new")
                .contentType(MediaType.APPLICATION_JSON).content(selection))
                .andExpect(status().isOk()).andExpect(jsonPath("$.addedCount").value(1));
        String reordered = json.writeValueAsString(Map.of("friendIds", List.of(ineligible, added, invited), "groupIds", List.of()));
        http.perform(post("/v1/rounds/{id}/invites", round).with(as(host)).header("Idempotency-Key", "invite-new")
                .contentType(MediaType.APPLICATION_JSON).content(reordered))
                .andExpect(status().isOk()).andExpect(jsonPath("$.addedCount").value(1));
        String changed = json.writeValueAsString(Map.of("friendIds", List.of(invited, added), "groupIds", List.of()));
        http.perform(post("/v1/rounds/{id}/invites", round).with(as(host)).header("Idempotency-Key", "invite-new")
                .contentType(MediaType.APPLICATION_JSON).content(changed))
                .andExpect(status().isConflict());
        http.perform(post("/v1/rounds/{id}/invites", round).with(as(host)).header("Idempotency-Key", "invite-again")
                .contentType(MediaType.APPLICATION_JSON).content(selection))
                .andExpect(status().isOk()).andExpect(jsonPath("$.addedCount").value(0));
        http.perform(post("/v1/rounds/{id}/invites", round).with(as(invited)).header("Idempotency-Key", "invite-new")
                .contentType(MediaType.APPLICATION_JSON).content(selection))
                .andExpect(status().isNotFound()).andExpect(jsonPath("$.code").value("ROUND_UNAVAILABLE"));

        jdbc.sql("insert into round_invite_sends (round_id, send_key) values (:round, 'legacy-send')")
                .param("round", round).update();
        http.perform(post("/v1/rounds/{id}/close", round).with(as(host))).andExpect(status().isNoContent());
        http.perform(post("/v1/rounds/{id}/invites", round).with(as(host)).header("Idempotency-Key", "invite-new")
                .contentType(MediaType.APPLICATION_JSON).content(selection))
                .andExpect(status().isOk()).andExpect(jsonPath("$.addedCount").value(1));
        http.perform(post("/v1/rounds/{id}/invites", round).with(as(host)).header("Idempotency-Key", "legacy-send")
                .contentType(MediaType.APPLICATION_JSON).content(selection))
                .andExpect(status().isOk()).andExpect(jsonPath("$.addedCount").value(0));
        http.perform(post("/v1/rounds/{id}/invites", round).with(as(host)).header("Idempotency-Key", "invite-closed")
                .contentType(MediaType.APPLICATION_JSON).content(selection))
                .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("VOTING_ENDED"));
        http.perform(get("/v1/rounds/{id}/results", round).with(as(host))).andExpect(status().isOk())
                .andExpect(jsonPath("$.summary.invitedCount").value(2));
        assertThat(jdbc.sql("select user_id from activity_items where kind = 'ROUND_INVITE' and entity_id = :round")
                .param("round", round).query(UUID.class).list()).containsExactlyInAnyOrder(invited, added);
    }

    @Test
    void decliningAnInvitationRevokesRoundMediaResultsAndActivityAccess() throws Exception {
        UUID host = profile("declinehost");
        UUID recipient = profile("declinesround");
        jdbc.sql("insert into friendships(user_id, friend_id) values (:host, :recipient), (:recipient, :host)")
                .param("host", host).param("recipient", recipient).update();
        UUID photo = UUID.randomUUID();
        jdbc.sql("insert into media_assets(id, owner_id) values (:asset, :owner)")
                .param("asset", photo).param("owner", host).update();
        storage.putObject(request -> request.bucket(PHOTO_BUCKET).key(photo + ".jpg"), RequestBody.fromBytes(new byte[]{1}));
        String draft = json.writeValueAsString(Map.of("title", "Private title", "assetId", photo,
                "questions", List.of("Private question"), "recipients", Map.of("friendIds", List.of(recipient), "groupIds", List.of())));
        var published = http.perform(post("/v1/rounds").with(as(host)).header("Idempotency-Key", "decline-round")
                .contentType(MediaType.APPLICATION_JSON).content(draft)).andExpect(status().isOk()).andReturn();
        String round = field(published, "id");

        http.perform(get("/v1/rounds/{id}", round).with(as(recipient))).andExpect(status().isOk())
                .andExpect(jsonPath("$.title").value("Private title"));
        http.perform(get("/v1/media/{id}", photo).with(as(recipient))).andExpect(status().isOk());
        http.perform(get("/v1/media/{id}", photo).with(as(recipient)).param("variant", "THUMBNAIL"))
                .andExpect(status().isOk()).andExpect(content().bytes(new byte[]{1}));
        http.perform(get("/v1/activity/feed").with(as(recipient)).param("view", "PENDING"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items[0].entityId").value(round));
        var buffered = new CountDownLatch(1);
        var resume = new CountDownLatch(1);
        doAnswer(invocation -> {
            var bytes = invocation.callRealMethod();
            buffered.countDown();
            assertThat(resume.await(5, TimeUnit.SECONDS)).isTrue();
            return bytes;
        }).when(storage).getObjectAsBytes(org.mockito.ArgumentMatchers.<Consumer<GetObjectRequest.Builder>>any());
        try (var executor = Executors.newVirtualThreadPerTaskExecutor()) {
            var pendingPhoto = executor.submit(() -> http.perform(get("/v1/media/{id}", photo).with(as(recipient)))
                    .andExpect(status().isNotFound()).andExpect(jsonPath("$.code").value("PHOTO_NOT_FOUND")));
            try {
                assertThat(buffered.await(5, TimeUnit.SECONDS)).isTrue();
                for (int attempt = 0; attempt < 2; attempt++) {
                    http.perform(post("/v1/rounds/{id}/decline", round).with(as(recipient))).andExpect(status().isNoContent());
                }
            } finally {
                resume.countDown();
            }
            pendingPhoto.get(5, TimeUnit.SECONDS);
        }
        var denied = http.perform(get("/v1/rounds/{id}", round).with(as(recipient))).andExpect(status().isNotFound())
                .andExpect(jsonPath("$.code").value("ROUND_UNAVAILABLE")).andReturn();
        assertThat(denied.getResponse().getContentAsString()).doesNotContain(
                "Private title", "Private question", host.toString(), photo.toString(), "declinehost");
        http.perform(get("/v1/media/{id}", photo).with(as(recipient))).andExpect(status().isNotFound());
        http.perform(get("/v1/media/{id}", photo).with(as(recipient)).param("variant", "THUMBNAIL"))
                .andExpect(status().isNotFound());
        http.perform(get("/v1/rounds/{id}/results", round).with(as(recipient))).andExpect(status().isNotFound())
                .andExpect(jsonPath("$.code").value("ROUND_UNAVAILABLE"));
        http.perform(get("/v1/activity").with(as(recipient))).andExpect(status().isOk())
                .andExpect(jsonPath("$").isEmpty());
        for (String view : List.of("HISTORY", "ACTIVE_VOTING", "NOTIFICATIONS", "SUBMITTED_VOTES")) {
            http.perform(get("/v1/activity/feed").with(as(recipient)).param("view", view))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.items").isEmpty());
        }
        http.perform(get("/v1/rounds/{id}/results", round).with(as(host))).andExpect(status().isOk())
                .andExpect(jsonPath("$.summary.invitedCount").value(1)).andExpect(jsonPath("$.summary.votedCount").value(0));
    }

    @Test
    void templateCreationAndEditingRejectVisuallyBlankText() throws Exception {
        UUID owner = profile("templateblank");
        var valid = Map.of("name", "My template", "questions", List.of("First question"));
        String id = field(http.perform(post("/v1/templates").with(as(owner)).contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(valid))).andExpect(status().isOk()).andReturn(), "id");

        String blank = "\u00A0\uFEFF";
        http.perform(post("/v1/templates").with(as(owner)).contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(Map.of("name", blank, "questions", List.of("First question")))))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("TEMPLATE_NAME_REQUIRED"));
        http.perform(put("/v1/templates/{id}", id).with(as(owner)).contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(Map.of("name", "My template", "questions", List.of(blank)))))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("INVALID_TEMPLATE_QUESTION"));
        http.perform(get("/v1/templates/{id}", id).with(as(owner))).andExpect(status().isOk())
                .andExpect(jsonPath("$.questions").value(contains("First question")));
    }

    @Test
    void templateCreationReplaysTheSameOwnerAndKey() throws Exception {
        UUID owner = UUID.randomUUID();
        acceptTerms(owner);
        String input = "{\"name\":\"My template\",\"questions\":[\"First?\",\"Second?\"]}";
        String key = UUID.randomUUID().toString();
        var create = post("/v1/templates").with(as(owner)).header("Idempotency-Key", key)
                .contentType(MediaType.APPLICATION_JSON).content(input);
        String id = field(http.perform(create).andExpect(status().isOk()).andReturn(), "id");
        http.perform(create).andExpect(status().isOk()).andExpect(jsonPath("$.id").value(id));
        http.perform(post("/v1/templates").with(as(owner)).header("Idempotency-Key", key)
                .contentType(MediaType.APPLICATION_JSON).content(input.replace("First?", "Changed?")))
                .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("IDEMPOTENCY_MISMATCH"));
    }

    @Test
    void publicTemplateKeepsOrderedCopiesAfterUnpublishing() throws Exception {
        UUID author = profile("templateauthor");
        UUID friend = profile("templatecopy");
        jdbc.sql("insert into template_tags(id,label,group_name) values('legacy-song','Song','Activity')").update();
        String template = field(http.perform(post("/v1/templates").with(as(author))
                .contentType(MediaType.APPLICATION_JSON).content("""
                        {"name":"Karaoke & friends","tagIds":["legacy-song"],"questions":["Second song","First song"]}
                        """)).andExpect(status().isOk()).andReturn(), "id");
        var published = http.perform(post("/v1/templates/{id}/publish", template).with(as(author)))
                .andExpect(status().isOk()).andReturn();
        String share = field(published, "shareId");
        http.perform(get("/t/{shareId}", share)).andExpect(status().isOk())
                .andExpect(content().string(org.hamcrest.Matchers.not(containsString("Karaoke &amp; friends"))))
                .andExpect(content().string(containsString("howuliking-local:///t/" + share)));
        http.perform(get("/v1/public/templates/{shareId}", share)).andExpect(status().isUnauthorized());
        http.perform(get("/v1/public/templates/{shareId}", share).with(as(friend))).andExpect(status().isOk())
                .andExpect(jsonPath("$.questions").value(contains("Second song", "First song")));
        var report = json.writeValueAsString(Map.of("targetType", "TEMPLATE", "targetId", share, "reason", "Report test"));
        http.perform(post("/v1/reports").with(as(friend)).contentType(MediaType.APPLICATION_JSON).content(report))
                .andExpect(status().isNoContent());
        assertThat(jdbc.sql("select target_id from reports where reporter_id = :reporter")
                .param("reporter", friend).query(UUID.class).single()).isEqualTo(UUID.fromString(template));
        jdbc.sql("update template_tags set active=false where id='legacy-song'").update();
        String copy = field(http.perform(post("/v1/public/templates/{shareId}/copy", share).with(as(friend))
                .header("Idempotency-Key", "copy-link"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.tagIds").value(contains("legacy-song"))).andReturn(), "id");
        var secondPhone = post("/v1/public/templates/{shareId}/copy", share).with(as(friend))
                .header("Idempotency-Key", "second-phone");
        http.perform(secondPhone).andExpect(status().isOk()).andExpect(jsonPath("$.id").value(copy));
        http.perform(post("/v1/templates").with(as(friend)).header("Idempotency-Key", "second-phone")
                .contentType(MediaType.APPLICATION_JSON).content("""
                        {"name":"Different write","questions":["Sound"]}
                        """)).andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("IDEMPOTENCY_MISMATCH"));
        http.perform(put("/v1/templates/{id}", template).with(as(author)).param("expectedRevision", field(published, "editRevision"))
                .contentType(MediaType.APPLICATION_JSON).content("""
                        {"name":"Updated","questions":["New question"]}
                        """)).andExpect(status().isOk());
        http.perform(post("/v1/public/templates/{shareId}/copy", share).with(as(friend))
                .header("Idempotency-Key", "copy-link")).andExpect(status().isOk())
                .andExpect(jsonPath("$.id").value(copy))
                .andExpect(jsonPath("$.questions").value(contains("Second song", "First song")));
        http.perform(delete("/v1/templates/{id}/publish", template).with(as(author))).andExpect(status().isOk());
        http.perform(secondPhone).andExpect(status().isOk()).andExpect(jsonPath("$.id").value(copy));
        http.perform(get("/v1/public/templates/{shareId}", share).with(as(friend))).andExpect(status().isNotFound());
        http.perform(post("/v1/public/templates/{shareId}/copy", share).with(as(friend))
                .header("Idempotency-Key", "copy-link")).andExpect(status().isOk())
                .andExpect(jsonPath("$.id").value(copy))
                .andExpect(jsonPath("$.questions").value(contains("Second song", "First song")));
        http.perform(post("/v1/public/templates/{shareId}/copy", share).with(as(friend))
                .header("Idempotency-Key", "fresh-copy")).andExpect(status().isNotFound());
        http.perform(post("/v1/reports").with(as(friend)).contentType(MediaType.APPLICATION_JSON).content(report))
                .andExpect(status().isNotFound());

        http.perform(get("/t/{shareId}", share)).andExpect(status().isOk());
        http.perform(get("/v1/templates/{id}", copy).with(as(friend))).andExpect(status().isOk())
                .andExpect(jsonPath("$.questions").value(contains("Second song", "First song")));
    }

    @Test
    void anotherSaverCanCommitWhileTheEditionHasASharedLock() throws Exception {
        UUID author = profile("saveauthor");
        UUID reader = profile("savereader");
        var edition = http.perform(post("/v1/templates").with(as(author)).contentType(MediaType.APPLICATION_JSON)
                .content("""
                        {"name":"Shared","questions":["Sound"],"visibility":"LINK"}
                        """)).andExpect(status().isOk()).andReturn();
        try (var executor = Executors.newVirtualThreadPerTaskExecutor();
                var holder = context.getBean(javax.sql.DataSource.class).getConnection()) {
            holder.setAutoCommit(false);
            try (var lock = holder.prepareStatement("select id from templates where id=? for share")) {
                lock.setObject(1, UUID.fromString(field(edition, "id")));
                lock.executeQuery().close();
                var save = executor.submit(() -> http.perform(put("/v1/public/templates/{id}/save", field(edition, "shareId")).with(as(reader)))
                        .andExpect(status().isNoContent()));
                save.get(5, TimeUnit.SECONDS);
            } finally {
                holder.rollback();
            }
        }
    }

    @Test
    void copyingDuringAnEditReadsOneCommittedEdition() throws Exception {
        UUID author = profile("templateeditor");
        UUID reader = profile("templatereader");
        String id = field(http.perform(post("/v1/templates").with(as(author)).contentType(MediaType.APPLICATION_JSON)
                .content("""
                        {"name":"Old title","questions":["Old question"],"visibility":"LINK"}
                        """)).andExpect(status().isOk()).andReturn(), "id");
        String token = field(http.perform(get("/v1/templates/{id}", id).with(as(author)))
                .andExpect(status().isOk()).andReturn(), "shareId");
        try (var executor = Executors.newVirtualThreadPerTaskExecutor();
                var editor = context.getBean(javax.sql.DataSource.class).getConnection()) {
            editor.setAutoCommit(false);
            try (var edit = editor.prepareStatement("update templates set name='New title' where id=?");
                    var prompt = editor.prepareStatement("update template_questions set prompt='New question' where template_id=?")) {
                edit.setObject(1, UUID.fromString(id));
                edit.executeUpdate();
                prompt.setObject(1, UUID.fromString(id));
                prompt.executeUpdate();
            }
            var copy = executor.submit(() -> http.perform(post("/v1/public/templates/{shareId}/copy", token).with(as(reader)))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.name").value("New title"))
                    .andExpect(jsonPath("$.questions").value(contains("New question"))));
            try {
                try (var waiting = editor.createStatement()) {
                    long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(5);
                    boolean blocked = false;
                    while (!blocked && System.nanoTime() < deadline) {
                        try (var rs = waiting.executeQuery("""
                                select exists(select from pg_stat_activity where pg_backend_pid()=any(pg_blocking_pids(pid)))
                                """)) {
                            rs.next();
                            blocked = rs.getBoolean(1);
                        }
                        if (!blocked) Thread.sleep(20);
                    }
                    assertThat(blocked).isTrue();
                }
            } finally {
                editor.commit();
            }
            copy.get(5, TimeUnit.SECONDS);
        }
    }

    @Test
    void friendLinkIsSingleUseAndUnavailableAfterBlock() throws Exception {
        UUID host = profile("linkcreator");
        UUID friend = profile("linkfriend");
        UUID other = profile("linkother");
        var created = http.perform(post("/v1/friend-links").with(as(host)))
                .andExpect(status().isOk()).andReturn();
        String token = field(created, "url").split("/f/")[1];

        http.perform(get("/f/{token}", token)).andExpect(status().isOk())
                .andExpect(header().string("Referrer-Policy", "no-referrer"))
                .andExpect(content().string(containsString("Install the app")))
                .andExpect(content().string(not(containsString("linkcreator"))));
        http.perform(get("/v1/friend-links/{token}", token).with(as(friend)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.username").value("linkcreator"));
        for (int retry = 0; retry < 2; retry++) {
            http.perform(post("/v1/friend-links/{token}/accept", token).with(as(friend)))
                    .andExpect(status().isOk());
        }
        assertThat(jdbc.sql("select collection_enabled from friend_links where accepted_by=:friend")
                .param("friend", friend).query(Boolean.class).single()).isFalse();
        http.perform(get("/v1/friend-links/{token}", token).with(as(other)))
                .andExpect(status().isNotFound()).andExpect(jsonPath("$.instance").value("/v1/friend-links"));
        http.perform(put("/v1/blocks/{id}", friend).with(as(host))).andExpect(status().isNoContent());
        http.perform(post("/v1/friend-links/{token}/accept", token).with(as(friend)))
                .andExpect(status().isNotFound());
    }

    @Test
    void acceptedFriendLinkIsUnavailableAfterEitherFriendRemovesTheFriendship() throws Exception {
        UUID host = profile("formerlinkhost");
        UUID friend = profile("formerlinkfriend");
        for (UUID remover : List.of(host, friend)) {
            var created = http.perform(post("/v1/friend-links").with(as(host)))
                    .andExpect(status().isOk()).andReturn();
            String token = field(created, "url").split("/f/")[1];
            http.perform(post("/v1/friend-links/{token}/accept", token).with(as(friend)))
                    .andExpect(status().isOk());
            UUID removed = remover.equals(host) ? friend : host;
            http.perform(delete("/v1/friends/{id}", removed).with(as(remover))).andExpect(status().isNoContent());
            http.perform(get("/v1/friend-links/{token}", token).with(as(friend))).andExpect(status().isNotFound());
            http.perform(post("/v1/friend-links/{token}/accept", token).with(as(friend))).andExpect(status().isNotFound());
            http.perform(get("/v1/friends").with(as(friend))).andExpect(jsonPath("$").isEmpty());
        }
    }

    @Test
    void friendRequestsSupportCancelDeclineBlockRemoveReportAndUnblock() throws Exception {
        UUID sender = profile("friendactionsender");
        UUID recipient = profile("friendactionrecipient");
        UUID cancelRecipient = profile("friendactioncancel");
        UUID reportTarget = profile("friendactionreport");

        String declined = field(http.perform(post("/v1/friend-requests").with(as(sender))
                .contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(Map.of("recipientId", recipient))))
                .andExpect(status().isOk()).andReturn(), "id");
        http.perform(post("/v1/friend-requests/{id}/decision", declined).with(as(recipient))
                .contentType(MediaType.APPLICATION_JSON).content("{\"decision\":\"DECLINE\"}"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.state").value("DECLINED"));
        http.perform(get("/v1/friends").with(as(sender))).andExpect(status().isOk())
                .andExpect(jsonPath("$").isEmpty());

        String blocked = field(http.perform(post("/v1/friend-requests").with(as(sender))
                .contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(Map.of("recipientId", recipient))))
                .andExpect(status().isOk()).andReturn(), "id");
        http.perform(post("/v1/friend-requests/{id}/decision", blocked).with(as(recipient))
                .contentType(MediaType.APPLICATION_JSON).content("{\"decision\":\"DECLINE_AND_BLOCK\"}"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.state").value("DECLINED"));
        http.perform(get("/v1/blocks").with(as(recipient))).andExpect(status().isOk())
                .andExpect(jsonPath("$[0].id").value(sender.toString()));
        http.perform(get("/v1/people/lookup").param("username", "friendactionsender").with(as(recipient)))
                .andExpect(status().isNotFound());
        http.perform(post("/v1/friend-requests").with(as(sender)).contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(Map.of("recipientId", recipient))))
                .andExpect(status().isNotFound());
        http.perform(delete("/v1/blocks/{id}", sender).with(as(recipient))).andExpect(status().isNoContent());

        String cancelled = field(http.perform(post("/v1/friend-requests").with(as(sender))
                .contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(Map.of("recipientId", cancelRecipient))))
                .andExpect(status().isOk()).andReturn(), "id");
        http.perform(post("/v1/friend-requests/{id}/decision", cancelled).with(as(sender))
                .contentType(MediaType.APPLICATION_JSON).content("{\"decision\":\"CANCEL\"}"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.state").value("CANCELLED"));
        http.perform(get("/v1/friend-requests").with(as(cancelRecipient))).andExpect(status().isOk())
                .andExpect(jsonPath("$").isEmpty());

        http.perform(get("/v1/people/lookup").param("username", "friendactionreport").with(as(sender)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.relationship").value("NONE"))
                .andExpect(jsonPath("$.pendingRequestId").doesNotExist());
        String accepted = field(http.perform(post("/v1/friend-requests").with(as(sender))
                .contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(Map.of("recipientId", reportTarget))))
                .andExpect(status().isOk()).andReturn(), "id");
        http.perform(get("/v1/people/lookup").param("username", "friendactionreport").with(as(sender)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.relationship").value("OUTGOING"))
                .andExpect(jsonPath("$.pendingRequestId").value(accepted));
        http.perform(get("/v1/people/lookup").param("username", "friendactionsender").with(as(reportTarget)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.relationship").value("INCOMING"))
                .andExpect(jsonPath("$.pendingRequestId").value(accepted));
        http.perform(post("/v1/friend-requests/{id}/decision", accepted).with(as(reportTarget))
                .contentType(MediaType.APPLICATION_JSON).content("{\"decision\":\"ACCEPT\"}"))
                .andExpect(status().isOk());
        http.perform(get("/v1/people/lookup").param("username", "friendactionreport").with(as(sender)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.relationship").value("FRIENDS"))
                .andExpect(jsonPath("$.pendingRequestId").doesNotExist());
        http.perform(get("/v1/friends").with(as(sender))).andExpect(status().isOk())
                .andExpect(jsonPath("$[0].id").value(reportTarget.toString()));
        http.perform(delete("/v1/friends/{id}", reportTarget).with(as(sender)))
                .andExpect(status().isNoContent());
        http.perform(get("/v1/friends").with(as(sender))).andExpect(status().isOk())
                .andExpect(jsonPath("$").isEmpty());

        UUID reportKey = UUID.randomUUID();
        for (int attempt = 0; attempt < 2; attempt++) {
            http.perform(post("/v1/reports").with(as(sender)).header("Idempotency-Key", reportKey)
                    .contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(Map.of(
                            "targetType", "ACCOUNT", "targetId", reportTarget, "reason", "synthetic local report"))))
                    .andExpect(status().isNoContent());
        }
        http.perform(post("/v1/reports").with(as(sender)).header("Idempotency-Key", reportKey)
                .contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(Map.of(
                        "targetType", "ACCOUNT", "targetId", reportTarget, "reason", "a different report"))))
                .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("IDEMPOTENCY_MISMATCH"));
        assertThat(jdbc.sql("select count(*) from reports where reporter_id = :reporter and target_id = :target")
                .param("reporter", sender).param("target", reportTarget).query(Long.class).single()).isEqualTo(1L);
    }

    @Test
    void localPushIsNoopWhilePreferencesAndActivityWork() throws Exception {
        UUID voter = profile("localnotifications");
        UUID host = profile("notificationhost");
        UUID device = UUID.randomUUID();
        http.perform(put("/v1/devices/{id}", device).with(as(voter)).contentType(MediaType.APPLICATION_JSON)
                .content("""
                        {"fcmToken":"local-test-device"}
                        """)).andExpect(status().isNoContent());
        assertThat(jdbc.sql("select id from push_devices where id = :device")
                .param("device", device).query(UUID.class).optional()).isEmpty();

        var invalid = http.perform(put("/v1/devices/{id}", device).with(as(voter))
                .contentType(MediaType.APPLICATION_JSON).content("""
                        {"fcmToken":"has whitespace"}
                        """)).andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("INVALID_INPUT"))
                .andReturn();
        var requestId = invalid.getResponse().getHeader("X-Request-ID");
        assertThat(requestId).isNotNull().isEqualTo(field(invalid, "requestId"));
        assertThat(invalid.getResponse().getContentAsString()).doesNotContain("has whitespace");

        http.perform(get("/v1/notification-preferences").with(as(voter)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.friendActivity").value(true));
        http.perform(put("/v1/notification-preferences").with(as(voter)).contentType(MediaType.APPLICATION_JSON)
                .content("""
                        {"friendActivity":false,"roundInvites":true,"roundUpdates":false}
                        """)).andExpect(status().isOk());
        http.perform(get("/v1/notification-preferences").with(as(voter))).andExpect(status().isOk())
                .andExpect(jsonPath("$.friendActivity").value(false)).andExpect(jsonPath("$.roundUpdates").value(false));
        var request = json.writeValueAsString(Map.of("recipientId", voter));
        http.perform(post("/v1/friend-requests").with(as(host)).contentType(MediaType.APPLICATION_JSON).content(request))
                .andExpect(status().isOk());
        http.perform(get("/v1/activity").with(as(voter))).andExpect(status().isOk())
                .andExpect(jsonPath("$[?(@.kind == 'FRIEND_REQUEST')].pending").value(contains(true)));
        assertThat(jdbc.sql("select count(*) from push_deliveries").query(Long.class).single()).isZero();
    }

    @Test
    void databaseOutageUsesCorrelatedProblemWithoutInternalDetail() throws Exception {
        var failing = MockMvcBuilders.standaloneSetup(new FailingController())
                .setControllerAdvice(new ApiErrors()).addFilters(diagnostics).build();
        var result = failing.perform(get("/v1/test-unavailable")).andExpect(status().isServiceUnavailable())
                .andExpect(jsonPath("$.code").value("SERVER_ERROR")).andReturn();
        assertThat(result.getResponse().getHeader("X-Request-ID"))
                .isNotNull().isEqualTo(field(result, "requestId"));
        assertThat(result.getResponse().getContentAsString()).doesNotContain("internal database detail");
    }

    @RestController
    static class FailingController {
        @GetMapping("/v1/test-unavailable")
        void fail() {
            throw new CannotGetJdbcConnectionException("internal database detail");
        }
    }

    private MockHttpServletRequestBuilder reserveUpload(
            UUID owner, UUID key, String kind, byte[] detail, byte[] thumbnail) throws Exception {
        return reserveUpload(owner, key, kind, detail, thumbnail, null);
    }

    private static Map<String, Object> queuedRound(String key, List<UUID> friends, List<String> groups) {
        return Map.of("publishKey", key, "title", "Karaoke", "questions", List.of("Song choice", "Performance"),
                "recipients", Map.of("friendIds", friends, "groupIds", groups));
    }

    private MockHttpServletRequestBuilder reserveUpload(
            UUID owner, UUID key, String kind, byte[] detail, byte[] thumbnail, Map<String, Object> round) throws Exception {
        var body = new HashMap<String, Object>();
        body.put("kind", kind);
        body.put("detail", descriptor(detail));
        if (thumbnail != null) body.put("thumbnail", descriptor(thumbnail));
        if (round != null) body.put("round", round);
        return post("/v1/media/uploads").with(as(owner)).header("Idempotency-Key", key)
                .contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(body));
    }

    private static Map<String, Object> descriptor(byte[] data) throws Exception {
        return Map.of("byteLength", data.length, "sha256", Base64.getEncoder().encodeToString(
                MessageDigest.getInstance("SHA-256").digest(data)));
    }

    private MediaUploadStatus parseUpload(MvcResult response) throws Exception {
        return json.readValue(response.getResponse().getContentAsString(), MediaUploadStatus.class);
    }

    private void transfer(MediaUploadStatus job, byte[] detail, byte[] thumbnail) throws Exception {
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

    private MediaUploadStatus awaitUpload(UUID owner, UUID id) throws Exception {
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

    private MediaUploadStatus transferAndAwait(UUID owner, UUID key, String kind, byte[] detail, byte[] thumbnail)
            throws Exception {
        var job = parseUpload(http.perform(reserveUpload(owner, key, kind, detail, thumbnail))
                .andExpect(status().isAccepted()).andReturn());
        transfer(job, detail, thumbnail);
        return awaitUpload(owner, job.getId());
    }

    private static byte[] jpeg(int width, int height) throws Exception {
        var bytes = new ByteArrayOutputStream();
        ImageIO.write(new BufferedImage(width, height, BufferedImage.TYPE_INT_RGB), "jpeg", bytes);
        return bytes.toByteArray();
    }

    private static ImageObservation checkedObservation(boolean safe) {
        return new ImageObservation(safe, true, List.of());
    }

    private static byte[] readStaged(Path path) {
        try {
            return java.nio.file.Files.readAllBytes(path);
        } catch (java.io.IOException failure) {
            throw new AssertionError(failure);
        }
    }

    private UUID profile(String username) throws Exception {
        UUID id = UUID.randomUUID();
        acceptTerms(id);
        http.perform(patch("/v1/me").with(as(id)).contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(Map.of("displayName", username, "username", username))))
                .andExpect(status().isOk());
        return id;
    }

    private void acceptTerms(UUID id) throws Exception {
        http.perform(put("/v1/me/terms").with(as(id)).contentType(MediaType.APPLICATION_JSON)
                .content("""
                    {"version":1}
                    """)).andExpect(status().isNoContent());
    }

    private String field(MvcResult result, String key) throws Exception {
        return json.readTree(result.getResponse().getContentAsString()).get(key).asString();
    }

    private static RequestPostProcessor as(UUID id) {
        return jwt().jwt(token -> token.subject(id.toString()).claim("sid", id.toString()).claim("email", id + "@example.test"));
    }

    private static RequestPostProcessor asSession(UUID account, UUID session) {
        return jwt().jwt(token -> token.subject(account.toString()).claim("email", account + "@example.test")
                .claim("sid", session.toString()).claim("session_end", Instant.now().plusSeconds(3600).toString())
                .expiresAt(Instant.now().plusSeconds(900)));
    }
}
