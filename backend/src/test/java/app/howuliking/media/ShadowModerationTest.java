package app.howuliking.media;

import java.net.InetSocketAddress;
import java.nio.file.Path;
import java.nio.file.Files;
import java.security.MessageDigest;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicReference;

import app.howuliking.BetaTestImages;
import app.howuliking.generated.model.MediaUploadFile;
import app.howuliking.generated.model.MediaUploadInput;
import app.howuliking.generated.model.MediaUploadKind;
import app.howuliking.generated.model.QueuedRoundInput;
import com.sun.net.httpserver.HttpServer;
import io.micrometer.core.instrument.MeterRegistry;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.mock.env.MockEnvironment;
import org.springframework.scheduling.TaskScheduler;
import org.springframework.test.annotation.DirtiesContext;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.context.WebApplicationContext;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.postgresql.PostgreSQLContainer;
import tools.jackson.databind.ObjectMapper;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.doReturn;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.mockito.ArgumentMatchers.*;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;
import static org.springframework.security.test.web.servlet.setup.SecurityMockMvcConfigurers.springSecurity;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@Testcontainers
@ActiveProfiles("local")
@DirtiesContext(classMode = DirtiesContext.ClassMode.AFTER_CLASS)
@SpringBootTest(properties = {"rating.moderation-shadow.enabled=true", "logging.file.name=",
        "rating.moderator-ids=11111111-1111-1111-1111-111111111111"})
class ShadowModerationTest {
    private static final UUID MODERATOR = UUID.fromString("11111111-1111-1111-1111-111111111111");
    @Container static final PostgreSQLContainer postgres = BetaTestImages.postgres();
    static final AtomicReference<String> reply = new AtomicReference<>("allow");
    static final ObjectMapper json = new ObjectMapper();
    static HttpServer model;
    @Autowired JdbcClient jdbc;
    @Autowired MeterRegistry meters;
    @Autowired ShadowTextClient text;
    @Autowired TemplateShadowJob templates;
    @Autowired MediaUploadJob worker;
    @MockitoBean MediaStorageConfiguration.ObjectStore storage;
    @MockitoBean OpenModerateClient images;
    @MockitoBean TaskScheduler scheduler; // Drive worker ticks explicitly in the lease and retry tests.
    @Autowired WebApplicationContext context;
    @MockitoSpyBean ShadowModeration moderation;

    @DynamicPropertySource
    static void configure(DynamicPropertyRegistry properties) throws Exception {
        model = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        model.createContext("/api/chat", exchange -> {
            try (exchange) {
                var payload = json.readTree(exchange.getRequestBody());
                if ("unavailable".equals(reply.get())) {
                    exchange.sendResponseHeaders(503, -1);
                    return;
                }
                if (payload.has("images") || !payload.path("messages").isArray()) {
                    exchange.sendResponseHeaders(400, -1);
                    return;
                }
                byte[] bytes = json.writeValueAsBytes(Map.of("done", true, "message",
                        Map.of("content", json.writeValueAsString(Map.of("reason", reply.get())))));
                exchange.sendResponseHeaders(200, bytes.length);
                exchange.getResponseBody().write(bytes);
            }
        });
        model.start();
        properties.add("rating.moderation-shadow.text-url", () -> "http://127.0.0.1:" + model.getAddress().getPort());
        properties.add("spring.datasource.url", postgres::getJdbcUrl);
        properties.add("spring.datasource.username", postgres::getUsername);
        properties.add("spring.datasource.password", postgres::getPassword);
        properties.add("spring.flyway.url", postgres::getJdbcUrl);
        properties.add("spring.flyway.user", postgres::getUsername);
        properties.add("spring.flyway.password", postgres::getPassword);
    }

    @AfterAll static void stop() { if (model != null) model.stop(0); }

    @BeforeEach void setup() {
        jdbc.sql("truncate accounts cascade").update();
        reply.set("allow");
    }

    void account(UUID id, String username) {
        jdbc.sql("insert into accounts(id,auth_subject,username,display_name) values(:id,:subject,:name,:name)")
                .param("id", id).param("subject", id.toString()).param("name", username).update();
    }

    @Test void activeLeaseRecordsRedactedDecisionsAndAStaleAttemptCannotOverwriteThem() {
        UUID owner = UUID.randomUUID(), upload = UUID.randomUUID(), token = UUID.randomUUID();
        account(owner, "sample_owner");
        jdbc.sql("""
                insert into media_uploads(id,owner_id,upload_key,kind,fingerprint,status,claim_id,next_attempt_at)
                values(:id,:owner,gen_random_uuid(),'ROUND','fixture','PROCESSING',:token,now()+interval '2 minutes')
                """).param("id", upload).param("owner", owner).param("token", token).update();
        var claim = new MediaUploads.Claim(upload, owner, token, null, null, null, 0, null, null);
        var file = new MediaUploadFile(150, "fixture-same-digest");
        var input = new MediaUploadInput(MediaUploadKind.ROUND, file).thumbnail(file).round(
                new QueuedRoundInput().title("Private fixture text").questions(List.of("Who has the worst face?")));
        var payload = new MediaUploads.Payload(input, Set.of());
        var image = new ImageObservation(false, true, List.of("tobacco"),
                Map.of("tobacco", new ImageObservation.Score(0.82, 0.6)));
        doReturn(new ShadowModeration.Ocr("Fixture OCR material", "read")).when(moderation).readOcr(any());
        Path path = Path.of("fixture.jpg");
        moderation.observe(claim, payload, path, path, image, image);
        var result = jdbc.sql("select decision from photo_shadow_decisions").query(String.class);
        assertThat(result.single()).isEqualTo("would_allow");
        String checks = jdbc.sql("select checks::text from photo_shadow_decisions").query(String.class).single();
        assertThat(checks).contains("tobacco", "0.82", "identical_to_detail").doesNotContain("Fixture OCR", "fixture.jpg", "Private fixture");
        reply.set("coercion");
        var cleanImage = new ImageObservation(true, true, List.of());
        assertThat(moderation.evaluatePhoto(payload, path, path, cleanImage, cleanImage).reason()).isEqualTo("coercion");
        moderation.observe(claim, payload, path, path, image, image);
        assertThat(result.single()).isEqualTo("would_block");
        jdbc.sql("update media_uploads set next_attempt_at=now()-interval '1 second'").update();
        reply.set("allow");
        moderation.observe(claim, payload, path, path, image, image);
        assertThat(result.single()).isEqualTo("would_block");
        assertThat(meters.get("rating.moderation.shadow.observations").tags("surface", "photo", "outcome", "lease_lost")
                .counter().count()).isGreaterThanOrEqualTo(1);
        assertThat(meters.get("rating.moderation.shadow.duration").tag("stage", "ocr").timer().count()).isGreaterThanOrEqualTo(3);
        jdbc.sql("delete from media_uploads").update();
        assertThat(result.list()).isEmpty();
    }

    @Test void imageVetoPersistsItsReasonAndFinishesTheReceiptWithoutAnotherImageCall() throws Exception {
        UUID owner = UUID.randomUUID(), upload = UUID.randomUUID();
        account(owner, "rejected_fixture");
        Path fixtures = Path.of("..", "scripts", "fixtures");
        Path detail = fixtures.resolve("moderation-coercion-card.jpg");
        Path thumbnail = fixtures.resolve("review-karaoke-square.jpg");
        var input = new MediaUploadInput(MediaUploadKind.ROUND, descriptor(detail)).thumbnail(descriptor(thumbnail));
        when(storage.staged(eq(upload), anyBoolean())).thenReturn(true);
        doAnswer(call -> {
            Path source = call.getArgument(1, Boolean.class) ? thumbnail : detail;
            Files.copy(source, call.getArgument(3, Path.class));
            return Base64.getDecoder().decode(descriptor(source).getSha256());
        }).when(storage).readStaging(eq(upload), anyBoolean(), anyInt(), any(Path.class));
        when(images.observe(any(Path.class))).thenReturn(new ImageObservation(false, true, List.of("sexual_activity")));
        doReturn(new ShadowModeration.Ocr("", "empty")).when(moderation).readOcr(any());
        jdbc.sql("""
                insert into media_uploads(id,owner_id,upload_key,kind,fingerprint,payload)
                values(:id,:owner,gen_random_uuid(),'ROUND','fixture',cast(:payload as jsonb))
                """).param("id", upload).param("owner", owner)
                .param("payload", json.writeValueAsString(new MediaUploads.Payload(input, Set.of()))).update();
        worker.dispatch();
        var status = jdbc.sql("select status from media_uploads where id=:id").param("id", upload).query(String.class);
        for (int i=0; i<100 && !"FAILED".equals(status.single()); i++) Thread.sleep(50);
        assertThat(status.single()).isEqualTo("FAILED");
        assertThat(jdbc.sql("select error_code from media_uploads where id=:id").param("id", upload)
                .query(String.class).single()).isEqualTo("PHOTO_FLAGGED");
        assertThat(jdbc.sql("select decision || checks::text from photo_shadow_decisions where upload_id=:id")
                .param("id", upload).query(String.class).single()).contains("would_block", "sexual_activity", "image_unchecked");
        verify(images).observe(any(Path.class));
        assertThat(jdbc.sql("select count(*) from media_assets where owner_id=:id").param("id", owner).query(Integer.class).single()).isZero();
    }

    private static MediaUploadFile descriptor(Path photo) throws Exception {
        byte[] bytes = Files.readAllBytes(photo);
        return new MediaUploadFile(bytes.length, Base64.getEncoder().encodeToString(MessageDigest.getInstance("SHA-256").digest(bytes)));
    }

    @Test void unsupportedModelOutputAndExcessInputAreIncomplete() {
        reply.set("sensitive free text");
        assertThat(text.classify(Map.of("title", "example"))).isEqualTo(ShadowTextClient.Result.incomplete("model_invalid"));
        assertThat(text.classify(Map.of("title", "x".repeat(8000)))).isEqualTo(ShadowTextClient.Result.incomplete("input_limit"));
        var environment = new MockEnvironment();
        environment.setActiveProfiles("local");
        assertThatThrownBy(() -> new ShadowTextClient(json, environment, true, "http://192.168.1.1.example.org", "local", "ollama"))
                .isInstanceOf(IllegalArgumentException.class);
        environment.setActiveProfiles("prod", "workstation-synthetic");
        assertThatThrownBy(() -> new ShadowTextClient(json, environment, true, "http://127.0.0.1:11434", "local", "ollama"))
                .isInstanceOf(IllegalArgumentException.class);
    }

    @Test void sharedTemplateRevisionsAreScannedOnceAndPrivateDraftsAreSkipped() throws Exception {
        UUID owner = UUID.randomUUID();
        account(owner, "template_owner");
        jdbc.sql("""
                insert into templates(owner_id,name,visibility,public_token) values
                (:id,'Private fixture','PRIVATE',null),(:id,'Public fixture','PUBLIC',gen_random_uuid()::text)
                """).param("id", owner).update();
        for (int revision = 1; revision <= 2; revision++) {
            if (revision == 2) jdbc.sql("update templates set name='Public revision',updated_at=now() where visibility='PUBLIC'").update();
            templates.observeOne();
            for (int i=0; i<40 && jdbc.sql("select count(*) from template_shadow_decisions where decision='would_allow'")
                    .query(Integer.class).single() < revision; i++) Thread.sleep(50);
            assertThat(jdbc.sql("select count(*) from template_shadow_decisions where decision='would_allow'").query(Integer.class).single()).isEqualTo(revision);
        }
        templates.observeOne();
        assertThat(jdbc.sql("select count(*) from template_shadow_decisions").query(Integer.class).single()).isEqualTo(2);
        jdbc.sql("delete from templates where owner_id=:id").param("id", owner).update();
        assertThat(jdbc.sql("select count(*) from template_shadow_decisions").query(Integer.class).single()).isZero();
    }

    @Test void templateOutageBacksOffAndStopsAfterThreeCompletedAttempts() {
        UUID owner = UUID.randomUUID();
        account(owner, "outage_owner");
        reply.set("unavailable");
        jdbc.sql("insert into templates(owner_id,name,visibility,public_token) values(:id,'Example','PUBLIC',gen_random_uuid()::text)")
                .param("id", owner).update();
        for (int attempt = 1; attempt <= 3; attempt++) {
            templates.observeOne();
            var counts = jdbc.sql("select completed_attempts from template_shadow_decisions where reason='model_unavailable'").query(Integer.class);
            assertThat(counts.single()).isEqualTo(attempt);
            templates.observeOne();
            assertThat(counts.single()).isEqualTo(attempt);
            int scheduled = jdbc.sql("update template_shadow_decisions set retry_at=now() where retry_at > now()").update();
            assertThat(scheduled).isEqualTo(attempt < 3 ? 1 : 0);
        }
        assertThat(meters.get("rating.moderation.shadow.checks").tags("stage", "template_text", "outcome", "model_unavailable")
                .counter().count()).isGreaterThanOrEqualTo(3);
    }

    @Test void bothQueuesRequireTwoDifferentReportersForTheSameTarget() throws Exception {
        account(MODERATOR, "sample_moderator");
        UUID first = UUID.randomUUID(), second = UUID.randomUUID(), target = UUID.randomUUID();
        account(first, "first_reporter");
        account(second, "other_reporter");
        var insert = jdbc.sql("insert into reports(reporter_id,target_type,target_id,reason) values(:who,'ACCOUNT',:target,'Fixture')");
        insert.param("who", first).param("target", target).update();
        insert.param("who", first).param("target", target).update();
        insert.param("who", second).param("target", UUID.randomUUID()).update();
        var http = MockMvcBuilders.webAppContextSetup(context).apply(springSecurity()).build();
        var auth = jwt().jwt(t -> t.subject(MODERATOR.toString()).claim("aal","aal2").claim("sid",MODERATOR.toString())
                .claim("email","operator@example.test"));
        http.perform(get("/v1/moderation/reports/page").with(auth)).andExpect(status().isOk()).andExpect(jsonPath("$.items").isEmpty());
        http.perform(get("/v1/moderation/reports").with(auth)).andExpect(status().isOk()).andExpect(jsonPath("$").isEmpty());
        insert.param("who", second).param("target", target).update();
        http.perform(get("/v1/moderation/reports/page").with(auth)).andExpect(status().isOk()).andExpect(jsonPath("$.items.length()").value(3));
        jdbc.sql("update reports set created_at=now()-interval '91 days' where reporter_id=:id").param("id", second).update();
        http.perform(get("/v1/moderation/reports/page").with(auth)).andExpect(status().isOk()).andExpect(jsonPath("$.items").isEmpty());
    }
}
