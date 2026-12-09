package app.howuliking;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.doCallRealMethod;
import static org.mockito.Mockito.doThrow;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;
import static org.springframework.security.test.web.servlet.setup.SecurityMockMvcConfigurers.springSecurity;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.net.InetSocketAddress;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicReference;
import java.util.regex.Pattern;
import java.util.zip.ZipInputStream;

import com.sun.net.httpserver.HttpServer;
import javax.imageio.ImageIO;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.builder.SpringApplicationBuilder;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.web.server.servlet.context.ServletWebServerApplicationContext;
import org.springframework.context.ConfigurableApplicationContext;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.test.annotation.DirtiesContext;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.RequestPostProcessor;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.context.WebApplicationContext;
import org.springframework.web.context.request.RequestContextHolder;
import org.springframework.web.context.request.ServletRequestAttributes;
import org.testcontainers.containers.GenericContainer;
import org.testcontainers.containers.wait.strategy.Wait;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.postgresql.PostgreSQLContainer;
import software.amazon.awssdk.core.sync.RequestBody;
import software.amazon.awssdk.services.s3.S3Client;
import software.amazon.awssdk.core.exception.SdkClientException;
import software.amazon.awssdk.services.s3.model.DeleteObjectRequest;
import software.amazon.awssdk.services.s3.model.S3Exception;
import tools.jackson.databind.ObjectMapper;

@Testcontainers
@DirtiesContext(classMode = DirtiesContext.ClassMode.AFTER_CLASS)
@SpringBootTest(properties = {
        "rating.public-url=https://beta.example.test",
        "rating.moderator-ids=11111111-1111-1111-1111-111111111111",
        "rating.data-export-bucket=fixture-exports",
        "rating.data-export-from=privacy@example.test",
        "rating.data-export-build-poll-ms=3600000",
        "rating.data-export-poll-ms=3600000",
        "rating.privacy-jobs.enabled=false",
        "rating.round-summary-poll-ms=3600000",
        "logging.file.name="
})
@ActiveProfiles("local")
class DataExportFlowTest {
    private static final String PHOTOS = "fixture-photos";
    private static final String EXPORTS = "fixture-exports";
    private static final String MODERATION = "/v1/moderation/data-exports";
    private static final String EXPORT = "/v1/me/data-export";
    private static final String TOKEN_HEADER = "X-Data-Export-Token";
    private static final Map<UUID, VerifiedEmailFixture> CURRENT_EMAILS = new ConcurrentHashMap<>();
    private static final AtomicReference<Runnable> DURING_IDENTITY_LOOKUP = new AtomicReference<>();
    private static final Map<UUID, Integer> IDENTITY_DELETE_STATUS = new ConcurrentHashMap<>();
    private static HttpServer identityAdmin;
    private static final UUID REVIEWER = UUID.fromString("11111111-1111-1111-1111-111111111111");

    @Container static final PostgreSQLContainer postgres = BetaTestImages.postgres();
    @Container static final GenericContainer<?> objectStorage = new GenericContainer<>(BetaTestImages.S3MOCK)
            .withEnv("COM_ADOBE_TESTING_S3MOCK_STORE_INITIAL_BUCKETS", PHOTOS + "," + EXPORTS)
            .withExposedPorts(9090).waitingFor(Wait.forHttp("/" + PHOTOS));
    @Container static final GenericContainer<?> mailpit = new GenericContainer<>(
            "docker.io/axllent/mailpit:v1.34.0@sha256:23a2ef85bc50853ab3093645d1d64679afd8887e89da5e48a88940c172591a4e")
            .withExposedPorts(1025, 8025).waitingFor(Wait.forHttp("/api/v1/messages").forPort(8025));

    @DynamicPropertySource
    static void properties(DynamicPropertyRegistry properties) throws Exception {
        identityAdmin = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        identityAdmin.createContext("/admin/identities/", exchange -> {
            try (exchange) {
                if ("DELETE".equals(exchange.getRequestMethod())) {
                    UUID id = UUID.fromString(exchange.getRequestURI().getPath().substring("/admin/identities/".length()));
                    exchange.sendResponseHeaders(IDENTITY_DELETE_STATUS.getOrDefault(id, 204), -1);
                    return;
                }
                UUID id = UUID.fromString(exchange.getRequestURI().getPath().substring("/admin/identities/".length()));
                var current = CURRENT_EMAILS.getOrDefault(id, new VerifiedEmailFixture(email(id), true));
                var interleaving = DURING_IDENTITY_LOOKUP.getAndSet(null);
                if (interleaving != null) interleaving.run();
                byte[] body = new ObjectMapper().writeValueAsBytes(Map.of("id", id, "traits", Map.of("email", current.address()),
                        "verifiable_addresses", List.of(
                                Map.of("value", email(id), "via", "email", "verified", true),
                                Map.of("value", current.address(), "via", "email", "verified", current.verified()))));
                exchange.getResponseHeaders().set("Content-Type", "application/json");
                exchange.sendResponseHeaders(200, body.length);
                exchange.getResponseBody().write(body);
            }
        });
        identityAdmin.start();
        properties.add("rating.auth-admin-url", () -> "http://127.0.0.1:" + identityAdmin.getAddress().getPort());
        properties.add("spring.datasource.url", postgres::getJdbcUrl);
        properties.add("spring.datasource.username", postgres::getUsername);
        properties.add("spring.datasource.password", postgres::getPassword);
        properties.add("spring.flyway.url", postgres::getJdbcUrl);
        properties.add("spring.flyway.user", postgres::getUsername);
        properties.add("spring.flyway.password", postgres::getPassword);
        properties.add("rating.storage-endpoint", () -> "http://" + objectStorage.getHost() + ":" + objectStorage.getMappedPort(9090));
        properties.add("rating.storage-bucket", () -> PHOTOS);
        properties.add("spring.mail.host", mailpit::getHost);
        properties.add("spring.mail.port", () -> mailpit.getMappedPort(1025));
    }

    @AfterAll
    static void stopIdentityAdmin() {
        if (identityAdmin != null) identityAdmin.stop(0);
    }

    @Autowired WebApplicationContext context;
    @Autowired DataExportJobs jobs;
    @Autowired DataExports exports;
    @Autowired AccountErasureJobs deletions;
    @Autowired JdbcClient jdbc;
    @MockitoSpyBean S3Client s3;
    @Autowired ObjectMapper json;
    private MockMvc http;

    @BeforeEach
    void setup() throws Exception {
        CURRENT_EMAILS.clear();
        IDENTITY_DELETE_STATUS.clear();
        DURING_IDENTITY_LOOKUP.set(null);
        var deleteMail = HttpRequest.newBuilder(mailUrl("/api/v1/messages")).DELETE().build();
        var cleared = HttpClient.newHttpClient().send(deleteMail, HttpResponse.BodyHandlers.discarding());
        assertThat(cleared.statusCode()).isBetween(200, 299);
        http = MockMvcBuilders.webAppContextSetup(context).apply(springSecurity()).build();
        jdbc.sql("truncate table accounts cascade").update();
        releaseBuildSlot();
        account(REVIEWER, "reviewer");
    }

    @Test
    void ownerDownloadsReviewedArchiveAndDeletionRevokesAndRemovesIt() throws Exception {
        UUID owner = account(UUID.randomUUID(), "export_owner");
        UUID other = account(UUID.randomUUID(), "other_person");
        UUID photo = addPhoto(owner);
        UUID foreignPhoto = addPhoto(other);
        UUID hosted = round(owner, "Hosted <round>", photo);
        UUID voted = round(other, "A friend's round", foreignPhoto);
        UUID pending = round(other, "Unanswered invitation", foreignPhoto);
        invite(hosted, other);
        invite(voted, owner);
        invite(pending, owner);
        vote(hosted, other, "Other person's rating", 5);
        vote(voted, owner, "=1+2 <script>alert(1)</script>", 0);
        UUID favourite = jdbc.sql("insert into templates(owner_id,name) values (:owner,'Fixture template') returning id")
                .param("owner", other).query(UUID.class).single();
        jdbc.sql("insert into template_favourites(account_id,template_id) values (:owner,:template)")
                .param("owner", owner).param("template", favourite).update();

        http.perform(get(EXPORT)).andExpect(status().isUnauthorized());
        http.perform(post(EXPORT).with(actor(owner, false, false))).andExpect(status().isForbidden());
        UUID request = request(owner);
        assertThat(request(owner)).isEqualTo(request);
        jobs.buildNext();

        http.perform(get(MODERATION).with(actor(REVIEWER, false, false))).andExpect(status().isForbidden());
        http.perform(get(MODERATION).with(actor(other, false, true))).andExpect(status().isForbidden());
        http.perform(get(MODERATION).with(actor(REVIEWER, false, true)))
                .andExpect(status().isOk()).andExpect(jsonPath("$[0].id").value(request.toString()));
        http.perform(get(EXPORT + "/{id}/file", request).with(actor(owner, false, false))).andExpect(status().isNotFound());
        assertThat(mailCount()).isZero();

        byte[] reviewed = http.perform(get(MODERATION + "/{id}", request).with(actor(REVIEWER, false, true)))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsByteArray();
        Map<String, byte[]> archive = zip(reviewed);
        assertThat(archive.keySet()).containsExactly("index.html", "manifest.json", "personal-data.json",
                "votes.csv", "media/" + photo + ".jpg");
        var manifest = json.readTree(archive.get("manifest.json"));
        assertThat(manifest.get("files").size()).isEqualTo(4);
        assertThat(manifest.get("files").get(3).asText()).isEqualTo("media/" + photo + ".jpg");
        var data = json.readTree(archive.get("personal-data.json"));
        assertThat(data.get("Your votes").get(0).get("score").asInt()).isZero();
        assertThat(data.get("Your votes").size()).isEqualTo(1);
        assertThat(data.get("Account").get(0).get("email").asText()).isEqualTo(email(owner));
        var interaction = data.get("Template interactions").get(0);
        assertThat(interaction.get("template_id").asText()).isEqualTo(favourite.toString());
        assertThat(interaction.get("favourite").asBoolean()).isTrue();
        assertThat(interaction.get("saved").asBoolean()).isFalse();
        assertThat(text(archive, "index.html")).contains("<dt>score</dt><dd>0 out of 5", "No ballot submitted",
                "Hosted &lt;round&gt;", "media/" + photo + ".jpg", "Content-Security-Policy", favourite.toString())
                .doesNotContain("<script>", "other_person");
        assertThat(text(archive, "votes.csv")).contains("'=1+2", "\"0\",\"5\"");
        assertThat(text(archive, "personal-data.json")).doesNotContain(foreignPhoto.toString(), email(other));

        review(request, "APPROVE");
        review(request, "APPROVE");
        String currentEmail = "changed_export_owner@example.test";
        CURRENT_EMAILS.put(owner, new VerifiedEmailFixture(currentEmail, true));
        jobs.sendNextEmail();
        jobs.sendNextEmail();

        var message = readyMail(currentEmail);
        String token = emailedToken(request, message);
        http.perform(get(EXPORT).with(actor(owner, false, false))).andExpect(status().isOk())
                .andExpect(jsonPath("$.state").value("READY")).andExpect(jsonPath("$.expiresAt").isNotEmpty())
                .andExpect(content().string(org.hamcrest.Matchers.not(org.hamcrest.Matchers.containsString(token))));
        http.perform(get(EXPORT + "/{id}/file", request).with(actor(owner, false, false))).andExpect(status().isNotFound());
        http.perform(get(EXPORT + "/{id}/file", request).header(TOKEN_HEADER, "A".repeat(43))
                .with(actor(owner, false, false))).andExpect(status().isNotFound());
        http.perform(get(EXPORT + "/{id}/file", request).header(TOKEN_HEADER, token)).andExpect(status().isUnauthorized());
        http.perform(get(EXPORT + "/{id}/file", request).header(TOKEN_HEADER, token)
                .with(actor(other, false, false))).andExpect(status().isNotFound());
        byte[] downloaded = http.perform(get(EXPORT + "/{id}/file", request).header(TOKEN_HEADER, token)
                .with(actor(owner, false, false)))
                .andExpect(status().isOk()).andExpect(content().contentType("application/zip"))
                .andExpect(header().string("Cache-Control", "no-store, private"))
                .andExpect(header().string("X-Accel-Buffering", "no"))
                .andReturn().getResponse().getContentAsByteArray();
        assertThat(downloaded).isEqualTo(reviewed);
        http.perform(get("/v1/activity/feed").param("view", "NOTIFICATIONS").param("includeDataExports", "true")
                .with(actor(owner, false, false))).andExpect(status().isOk())
                .andExpect(jsonPath("$.items.length()").value(1)).andExpect(jsonPath("$.items[0].entityId").value(request.toString()))
                .andExpect(jsonPath("$.items[0].kind").value("DATA_EXPORT_READY"));
        http.perform(get("/v1/activity/feed").param("view", "NOTIFICATIONS").with(actor(owner, false, false)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items.length()").value(0));
        http.perform(get("/v1/activity/feed").param("view", "NOTIFICATIONS").param("includeDataExports", "true")
                .with(actor(other, false, false))).andExpect(status().isOk()).andExpect(jsonPath("$.items.length()").value(0));

        http.perform(get("/v1/activity/unread-count").with(actor(owner, false, false)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.unreadCount").value(0));
        http.perform(get("/v1/activity/unread-count").param("includeDataExports", "true").with(actor(owner, false, false)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.unreadCount").value(1));
        http.perform(post("/v1/activity/inbox/open").with(actor(owner, false, false)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items.length()").value(0));
        http.perform(post("/v1/activity/inbox/open").param("includeDataExports", "true").with(actor(owner, false, false)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items[0].kind").value("DATA_EXPORT_READY"))
                .andExpect(jsonPath("$.items[0].unread").value(false));

        assertThat(mailCount()).isEqualTo(1);
        assertThat(message.get("Subject").asText()).isEqualTo("Your how u liking? data download is ready");
        assertThat(message.get("Attachments").size()).isZero();
        http.perform(get("/data-download").param("request", request.toString())).andExpect(status().isOk())
                .andExpect(header().string("Referrer-Policy", "no-referrer"))
                .andExpect(content().string(org.hamcrest.Matchers.containsString("/data-download?request=" + request)))
                .andExpect(content().string(org.hamcrest.Matchers.containsString("data-export-open")))
                .andExpect(content().string(org.hamcrest.Matchers.not(org.hamcrest.Matchers.containsString(token))));
        http.perform(get("/data-download-link.js")).andExpect(status().isOk());

        String key = storageKey(request);
        http.perform(delete("/v1/me").with(actor(owner, true, false))).andExpect(status().isNoContent());
        http.perform(get(EXPORT + "/{id}/file", request).header(TOKEN_HEADER, token)
                .with(actor(owner, false, false))).andExpect(status().isForbidden());
        jobs.cleanExpired();
        missingInStorage(key);
        assertThat(jdbc.sql("select count(*) from data_exports where id=:id")
                .param("id", request).query(Integer.class).single()).isZero();
    }

    @Test
    void expiredArchivesAreDeniedBeforeTheCleanupRunsAndCanBeRequestedAgain() throws Exception {
        UUID owner = account(UUID.randomUUID(), "expiring_export");
        UUID request = request(owner);
        jobs.buildNext();
        review(request, "APPROVE");
        jobs.sendNextEmail();
        String token = emailedToken(request, readyMail(email(owner)));
        String key = storageKey(request);
        jdbc.sql("update data_exports set expires_at=now()-interval '1 second' where id=:id").param("id", request).update();
        jdbc.sql("update data_export_objects set purge_at=now() where export_id=:id").param("id", request).update();
        http.perform(get(EXPORT + "/{id}/file", request).header(TOKEN_HEADER, token)
                .with(actor(owner, false, false))).andExpect(status().isNotFound());
        http.perform(get(EXPORT).with(actor(owner, false, false))).andExpect(jsonPath("$.state").value("EXPIRED"));
        UUID replacement = request(owner);
        assertThat(replacement).isNotEqualTo(request);
        assertThat(request(owner)).isEqualTo(replacement);
        jobs.cleanExpired();
        missingInStorage(key);

        releaseBuildSlot();
        jobs.buildNext();
        review(replacement, "APPROVE");
        jdbc.sql("update data_exports set expires_at=now()-interval '1 second' where id=:id").param("id", replacement).update();
        http.perform(get(EXPORT).with(actor(owner, false, false)))
                .andExpect(jsonPath("$.state").value("EXPIRED")).andExpect(jsonPath("$.nextRequestAt").isNotEmpty());
        http.perform(post(EXPORT).with(actor(owner, true, false))).andExpect(status().isTooManyRequests())
                .andExpect(header().exists("Retry-After")).andExpect(jsonPath("$.code").value("DATA_EXPORT_LIMIT"));
        assertThat(jdbc.sql("select count(*) from data_exports where account_id=:owner")
                .param("owner", owner).query(Integer.class).single()).isEqualTo(2);
        jdbc.sql("update data_exports set requested_at=now()-interval '169 hours' where id=:id").param("id", request).update();
        http.perform(get(EXPORT).with(actor(owner, false, false))).andExpect(jsonPath("$.nextRequestAt").doesNotExist());
        assertThat(request(owner)).isNotIn(request, replacement);
    }

    @Test
    void deletionReceiptWaitsForArchiveAndIdentityCleanupThenUsesTheVerifiedAddress() throws Exception {
        UUID owner = account(UUID.randomUUID(), "erase_receipt");
        UUID export = ready(owner);
        String archive = storageKey(export);
        String verifiedEmail = "updated@example.test";
        CURRENT_EMAILS.put(owner, new VerifiedEmailFixture(verifiedEmail, true));

        http.perform(delete("/v1/me").with(actor(owner, true, false))).andExpect(status().isNoContent());
        deletions.finishDeletion();
        deletions.sendCompletionEmail();
        assertThat(mailCount()).isZero();
        jobs.cleanExpired();
        missingInStorage(archive);

        IDENTITY_DELETE_STATUS.put(owner, 503);
        makeDeletionDue(owner);
        deletions.finishDeletion();
        deletions.sendCompletionEmail();
        assertThat(mailCount()).isZero();

        CURRENT_EMAILS.remove(owner);
        IDENTITY_DELETE_STATUS.put(owner, 404);
        makeDeletionDue(owner);
        deletions.finishDeletion();
        deletions.sendCompletionEmail();
        deletions.sendCompletionEmail();
        assertThat(mailCount()).isEqualTo(1);
        var summary = mailpit("/api/v1/messages").get("messages").get(0);
        assertThat(summary.get("To").get(0).get("Address").asText()).isEqualTo(verifiedEmail);
        assertThat(summary.get("Subject").asText()).isEqualTo("Your how u liking? account deletion is complete");
        var message = mailpit("/api/v1/message/" + summary.get("ID").asText());
        assertThat(message.get("Text").asText()).contains("removed from the live app", "backups expire")
                .doesNotContain("data-download", owner.toString());
        assertThat(jdbc.sql("""
                select completed_at is not null and email_sent_at is not null and completion_email is null
                from account_deletions where account_id=:owner
                """).param("owner", owner).query(Boolean.class).single()).isTrue();
    }

    private void makeDeletionDue(UUID owner) {
        jdbc.sql("update account_deletions set next_attempt_at=now() where account_id=:owner")
                .param("owner", owner).update();
    }

    @Test
    void competingWorkersShareOneBuildSlotAndPauseBeforeStartingTheNextArchive() throws Exception {
        UUID first = request(account(UUID.randomUUID(), "first_export"));
        UUID second = request(account(UUID.randomUUID(), "second_export"));
        jdbc.sql("update data_exports set requested_at=now()-interval '1 minute' where id=:id").param("id", first).update();
        try (var workers = java.util.concurrent.Executors.newVirtualThreadPerTaskExecutor()) {
            var start = new java.util.concurrent.CountDownLatch(1);
            java.util.concurrent.Callable<Void> build = () -> {
                start.await();
                jobs.buildNext();
                return null;
            };
            var firstWorker = workers.submit(build);
            var secondWorker = workers.submit(build);
            start.countDown();
            firstWorker.get();
            secondWorker.get();
        }
        jobs.buildNext();
        assertThat(exportState(first)).isEqualTo("REVIEW");
        assertThat(exportState(second)).isEqualTo("QUEUED");

        releaseBuildSlot();
        jobs.buildNext();
        assertThat(exportState(second)).isEqualTo("REVIEW");
    }

    @Test
    void replacementWorkerResumesTheDurableQueueAfterAnInterruptedBuild() throws Exception {
        assertThat(context.getBeansOfType(PrivacyJobs.class)).isEmpty();
        assertThat(context.getBeansOfType(PrivacyArchiveJobs.class)).isEmpty();
        UUID account = account(UUID.randomUUID(), "restart_export");
        UUID id = request(account);
        UUID abandonedObject;
        try (var first = startPrivacyWorker(true)) {
            assertThat(first.getBeansOfType(PrivacyJobs.class)).isEmpty();
            assertThat(first.getBeansOfType(PrivacyArchiveJobs.class)).hasSize(1);
            assertThat(first.getBeansOfType(DataExportsController.class)).isEmpty();
            int port = ((ServletWebServerApplicationContext) first).getWebServer().getPort();
            var ready = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + "/actuator/health/readiness")).build();
            assertThat(HttpClient.newHttpClient().send(ready, HttpResponse.BodyHandlers.discarding()).statusCode())
                    .isEqualTo(200);
            first.getBean(PrivacyQueueMetrics.class).sampleArchive();
            URI metrics = URI.create("http://127.0.0.1:" + port + "/actuator/prometheus");
            var client = HttpClient.newHttpClient();
            assertThat(client.send(HttpRequest.newBuilder(metrics).build(), HttpResponse.BodyHandlers.discarding()).statusCode())
                    .isBetween(400, 499);
            var scrape = client.send(HttpRequest.newBuilder(metrics).header("Authorization", "Bearer privacy-fixture").build(),
                    HttpResponse.BodyHandlers.ofString());
            assertThat(scrape.statusCode()).isEqualTo(200);
            assertThat(scrape.body()).contains("rating_privacy_queue_pending{queue=\"archive\"} 1.0")
                    .doesNotContain(account.toString(), id.toString());
            abandonedObject = first.getBean(DataExportJobs.class).claimBuild().orElseThrow().object();
        }
        String abandonedKey = abandonedObject + ".zip";
        s3.putObject(put -> put.bucket(EXPORTS).key(abandonedKey), RequestBody.fromString("synthetic interrupted upload"));

        assertThat(exportState(id)).isEqualTo("QUEUED");
        UUID deleted = account(UUID.randomUUID(), "restart_erasure");
        UUID staging = UUID.randomUUID();
        jdbc.sql("insert into templates(owner_id, name) values (:owner, 'Synthetic restart fixture')")
                .param("owner", deleted).update();
        jdbc.sql("""
                insert into media_uploads(id, owner_id, upload_key, kind, fingerprint, status, staging_purge_at)
                values (:staging, :owner, gen_random_uuid(), 'AVATAR', 'fixture', 'SUCCEEDED', now())
                """).param("staging", staging).param("owner", deleted).update();
        String stagingKey = "staging/" + staging + ".jpg";
        s3.putObject(put -> put.bucket(PHOTOS).key(stagingKey), RequestBody.fromString("synthetic staged upload"));
        http.perform(delete("/v1/me").with(actor(deleted, true, false))).andExpect(status().isNoContent());
        http.perform(get("/v1/me").with(actor(deleted, false, false))).andExpect(status().isForbidden());
        assertThat(jdbc.sql("""
                select database_pending and next_attempt_at>now() and completed_at is null
                from account_deletions where account_id=:id
                """).param("id", deleted).query(Boolean.class).single()).isTrue();
        assertThat(jdbc.sql("select count(*) from templates where owner_id=:owner")
                .param("owner", deleted).query(Long.class).single()).isEqualTo(1);
        try (var replacement = startPrivacyWorker(true); var maintenance = startPrivacyWorker(false)) {
            assertThat(maintenance.getBeansOfType(PrivacyArchiveJobs.class)).isEmpty();
            assertThat(maintenance.getBeansOfType(PrivacyJobs.class)).hasSize(1);
            var worker = replacement.getBean(DataExportJobs.class);
            assertThat(worker.claimBuild()).isEmpty();
            jdbc.sql("update data_exports set build_after=now() where id=:id").param("id", id).update();
            jdbc.sql("update data_export_objects set purge_at=now() where id=:id").param("id", abandonedObject).update();
            releaseBuildSlot();
            assertThat(worker.claimBuild()).isEmpty();
            maintenance.getBean(DataExportJobs.class).cleanExpired();
            missingInStorage(abandonedKey);
            worker.buildNext();
            assertThat(jdbc.sql("select state, build_attempts, object_id from data_exports where id=:id")
                    .param("id", id).query().singleRow()).containsEntry("state", "REVIEW")
                    .containsEntry("build_attempts", 2).doesNotContainEntry("object_id", abandonedObject);
            assertThat(jdbc.sql("select count(*) from data_export_objects where id=:id")
                    .param("id", abandonedObject).query(Integer.class).single()).isZero();
            var erasures = maintenance.getBean(AccountErasureJobs.class);
            erasures.finishDeletion();
            assertThat(jdbc.sql("select database_pending from account_deletions where account_id=:id")
                    .param("id", deleted).query(Boolean.class).single()).isFalse();
            assertThat(jdbc.sql("select count(*) from templates where owner_id=:owner")
                    .param("owner", deleted).query(Long.class).single()).isZero();
            assertThatThrownBy(() -> s3.headObject(get -> get.bucket(PHOTOS).key(stagingKey)))
                    .isInstanceOf(S3Exception.class);
            assertThat(jdbc.sql("select completed_at is not null from account_deletions where account_id=:id")
                    .param("id", deleted).query(Boolean.class).single()).isTrue();
        }
    }

    @Test
    void interruptedAttemptsCountTowardTheRetryLimit() throws Exception {
        UUID id = request(account(UUID.randomUUID(), "export_attempt_limit"));
        for (int attempt = 1; attempt <= 3; attempt++) {
            releaseBuildSlot();
            assertThat(jobs.claimBuild().orElseThrow().attempt()).isEqualTo(attempt);
            jdbc.sql("update data_exports set build_after=now() where id=:id").param("id", id).update();
            jdbc.sql("update data_export_objects set purge_at=now() where export_id=:id").param("id", id).update();
            jobs.cleanExpired();
        }
        releaseBuildSlot();
        assertThat(jobs.claimBuild()).isEmpty();
        assertThat(exportState(id)).isEqualTo("EXPIRED");
        assertThat(jdbc.sql("select count(*) from data_export_objects where export_id=:id")
                .param("id", id).query(Integer.class).single()).isZero();
    }

    @Test
    void archiveCleanupAcknowledgesOnlySuccessfulDeletesInItsBatch() throws Exception {
        UUID request = request(account(UUID.randomUUID(), "export_cleanup_batch"));
        UUID blocked = UUID.randomUUID();
        UUID removed = UUID.randomUUID();
        jdbc.sql("""
                insert into data_export_objects(id, export_id, purge_at)
                values (:blocked, :request, now()), (:removed, :request, now())
                """).param("blocked", blocked).param("removed", removed).param("request", request).update();
        for (UUID object : List.of(blocked, removed)) {
            s3.putObject(put -> put.bucket(EXPORTS).key(object + ".zip"), RequestBody.fromString("synthetic archive"));
        }
        var deletion = DeleteObjectRequest.builder().bucket(EXPORTS).key(blocked + ".zip").build();
        doThrow(SdkClientException.create("Synthetic storage interruption")).when(s3).deleteObject(deletion);

        jobs.cleanExpired();

        assertThat(jdbc.sql("select id from data_export_objects where export_id=:request")
                .param("request", request).query(UUID.class).list()).containsExactly(blocked);
        assertThat(s3.headObject(head -> head.bucket(EXPORTS).key(blocked + ".zip")).contentLength()).isPositive();
        missingInStorage(removed + ".zip");

        doCallRealMethod().when(s3).deleteObject(deletion);
        jdbc.sql("update data_export_objects set retry_at=now() where id=:id").param("id", blocked).update();
        jobs.cleanExpired();
        assertThat(jdbc.sql("select id from data_export_objects where export_id=:request")
                .param("request", request).query(UUID.class).list()).isEmpty();
        missingInStorage(blocked + ".zip");
    }

    private ConfigurableApplicationContext startPrivacyWorker(boolean archive) {
        var properties = new ArrayList<>(List.of(
                "--server.port=0", "--logging.file.name=", "--rating.data-export-build-poll-ms=3600000",
                "--rating.data-export-poll-ms=3600000", "--rating.account-erasure-poll-ms=3600000",
                "--rating.data-export-bucket=" + EXPORTS,
                "--rating.privacy-jobs.enabled=true",
                "--rating.privacy-jobs.archive-enabled=" + archive, "--rating.privacy-jobs.maintenance-enabled=" + !archive,
                "--rating.scrape-token=privacy-fixture", "--rating.storage-bucket=" + PHOTOS,
                "--rating.storage-endpoint=http://" + objectStorage.getHost() + ":" + objectStorage.getMappedPort(9090),
                "--spring.datasource.url=" + postgres.getJdbcUrl(), "--spring.datasource.username=" + postgres.getUsername(),
                "--spring.datasource.password=" + postgres.getPassword()));
        if (!archive) {
            properties.addAll(List.of("--rating.data-export-from=privacy@example.test",
                    "--rating.auth-admin-url=http://127.0.0.1:" + identityAdmin.getAddress().getPort(),
                    "--spring.mail.host=" + mailpit.getHost(), "--spring.mail.port=" + mailpit.getMappedPort(1025)));
        }
        return new SpringApplicationBuilder(PrivacyWorkerConfiguration.class).profiles("local", "privacy-worker")
                .run(properties.toArray(String[]::new));
    }

    private String exportState(UUID id) {
        return jdbc.sql("select state from data_exports where id=:id")
                .param("id", id).query(String.class).single();
    }

    private void releaseBuildSlot() {
        jdbc.sql("update data_export_build_slot set lease_id=null, available_at=now()").update();
    }

    @Test
    void reviewCanReferToSupportWithoutPublishingTheCandidate() throws Exception {
        UUID owner = account(UUID.randomUUID(), "support_export");
        UUID request = request(owner);
        jobs.buildNext();
        String key = storageKey(request);
        review(request, "REFER_TO_SUPPORT");
        jobs.cleanExpired();
        http.perform(get(EXPORT).with(actor(owner, false, false))).andExpect(jsonPath("$.state").value("CONTACT_SUPPORT"));
        http.perform(get(EXPORT + "/{id}/file", request).with(actor(owner, false, false))).andExpect(status().isNotFound());
        missingInStorage(key);
        http.perform(get(MODERATION).param("referrals", "true").with(actor(REVIEWER, false, true)))
                .andExpect(status().isOk()).andExpect(jsonPath("$[0].id").value(request.toString()))
                .andExpect(jsonPath("$[0].state").value("CONTACT_SUPPORT"));
        http.perform(post(MODERATION + "/{id}", request).with(actor(owner, false, true))
                .contentType(MediaType.APPLICATION_JSON).content("{\"decision\":\"ALLOW_RETRY\"}"))
                .andExpect(status().isForbidden());
        assertThat(request(owner)).isEqualTo(request);
        review(request, "ALLOW_RETRY");
        review(request, "ALLOW_RETRY");
        http.perform(get(MODERATION).param("referrals", "true").with(actor(REVIEWER, false, true)))
                .andExpect(status().isOk()).andExpect(jsonPath("$").isEmpty());
        assertThat(request(owner)).isNotEqualTo(request);
    }

    @Test
    void infrastructureFailureReleasesTheRequestAndRetainsItsQuotaSlot() throws Exception {
        UUID owner = account(UUID.randomUUID(), "failed_export");
        UUID first = request(owner);
        failBuild(first);
        jobs.cleanExpired();
        UUID replacement = request(owner);
        assertThat(replacement).isNotEqualTo(first);
        failBuild(replacement);
        jobs.cleanExpired();
        http.perform(post(EXPORT).with(actor(owner, true, false))).andExpect(status().isTooManyRequests())
                .andExpect(jsonPath("$.code").value("DATA_EXPORT_LIMIT"));
    }

    @Test
    void capacityIsHeldUntilTheDownloadRequestFinishes() throws Exception {
        UUID first = account(UUID.randomUUID(), "first_download");
        UUID second = account(UUID.randomUUID(), "second_download");
        UUID third = account(UUID.randomUUID(), "third_download");
        UUID firstId = ready(first);
        UUID secondId = ready(second);
        UUID thirdId = ready(third);
        jobs.sendNextEmail();
        jobs.sendNextEmail();
        jobs.sendNextEmail();
        String firstToken = emailedToken(firstId, readyMail(email(first)));
        String secondToken = emailedToken(secondId, readyMail(email(second)));
        String thirdToken = emailedToken(thirdId, readyMail(email(third)));
        var firstTransfer = holdDownload(firstId, first, firstToken);
        try {
            http.perform(get(EXPORT + "/{id}/file", firstId).header(TOKEN_HEADER, firstToken).with(actor(first, false, false)))
                    .andExpect(status().isTooManyRequests()).andExpect(header().string("Retry-After", "5"))
                    .andExpect(jsonPath("$.code").value("DATA_EXPORT_TRANSFERS_BUSY"));
            var secondTransfer = holdDownload(secondId, second, secondToken);
            try {
                http.perform(get(EXPORT + "/{id}/file", thirdId).header(TOKEN_HEADER, thirdToken).with(actor(third, false, false)))
                        .andExpect(status().isTooManyRequests());
            } finally {
                secondTransfer.requestCompleted();
            }
            http.perform(get(EXPORT + "/{id}/file", thirdId).header(TOKEN_HEADER, thirdToken).with(actor(third, false, false))).andExpect(status().isOk());
            http.perform(get(EXPORT + "/{id}/file", thirdId).header(TOKEN_HEADER, thirdToken).with(actor(third, false, false))).andExpect(status().isOk());
        } finally {
            firstTransfer.requestCompleted();
        }
    }

    @Test
    void deletionAndSuspensionCancelAlreadyClaimedEmails() throws Exception {
        int before = mailCount();
        UUID deleting = account(UUID.randomUUID(), "deleting_export");
        UUID deleteId = ready(deleting);
        var deleteClaim = jobs.claimReadyEmail().orElseThrow();
        assertThat(deleteClaim.id()).isEqualTo(deleteId);
        http.perform(delete("/v1/me").with(actor(deleting, true, false))).andExpect(status().isNoContent());
        jobs.sendClaimedEmail(deleteClaim);

        UUID suspended = account(UUID.randomUUID(), "suspended_export");
        UUID suspendedId = ready(suspended);
        var suspendClaim = jobs.claimReadyEmail().orElseThrow();
        assertThat(suspendClaim.id()).isEqualTo(suspendedId);
        DURING_IDENTITY_LOOKUP.set(() -> jdbc.sql("update accounts set suspended_at=now() where id=:id")
                .param("id", suspended).update());
        jobs.sendClaimedEmail(suspendClaim);
        assertThat(DURING_IDENTITY_LOOKUP.get()).isNull();
        assertThat(mailCount()).isEqualTo(before);
    }

    @Test
    void keepsActivityAvailableWhileTheCurrentEmailIsUnverified() throws Exception {
        UUID owner = account(UUID.randomUUID(), "export_pending_email");
        UUID id = ready(owner);
        String currentEmail = "verify_me@example.test";
        CURRENT_EMAILS.put(owner, new VerifiedEmailFixture(currentEmail, false));
        jobs.sendNextEmail();
        assertThat(mailCount()).isZero();
        http.perform(get("/v1/activity/feed").param("view", "NOTIFICATIONS").param("includeDataExports", "true")
                .with(actor(owner, false, false))).andExpect(status().isOk())
                .andExpect(jsonPath("$.items[0].kind").value("DATA_EXPORT_READY"));
        http.perform(get(EXPORT + "/{id}/file", id).with(actor(owner, false, false))).andExpect(status().isNotFound());

        CURRENT_EMAILS.put(owner, new VerifiedEmailFixture(currentEmail, true));
        jdbc.sql("update data_exports set email_after=now() where id=:id").param("id", id).update();
        jobs.sendNextEmail();
        String token = emailedToken(id, readyMail(currentEmail));
        http.perform(get(EXPORT + "/{id}/file", id).header(TOKEN_HEADER, token)
                .with(actor(owner, false, false))).andExpect(status().isOk());
    }

    private UUID ready(UUID owner) throws Exception {
        UUID id = request(owner);
        releaseBuildSlot();
        jobs.buildNext();
        review(id, "APPROVE");
        return id;
    }

    private void failBuild(UUID id) {
        jdbc.sql("update data_exports set build_attempts=3 where id=:id").param("id", id).update();
    }

    private ServletRequestAttributes holdDownload(UUID id, UUID viewer, String token) {
        var request = new ServletRequestAttributes(new MockHttpServletRequest());
        RequestContextHolder.setRequestAttributes(request);
        try {
            assertThat(exports.download(id, viewer, token).getStatusCode().value()).isEqualTo(200);
            return request;
        } finally {
            RequestContextHolder.resetRequestAttributes();
        }
    }

    private UUID request(UUID owner) throws Exception {
        var response = http.perform(post(EXPORT).with(actor(owner, true, false))).andExpect(status().isAccepted())
                .andReturn().getResponse();
        return UUID.fromString(json.readTree(response.getContentAsByteArray()).get("id").asText());
    }

    private void review(UUID id, String decision) throws Exception {
        http.perform(post(MODERATION + "/{id}", id).with(actor(REVIEWER, false, true))
                .contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(Map.of("decision", decision))))
                .andExpect(status().isNoContent());
    }

    private String storageKey(UUID id) {
        return jdbc.sql("select object_id from data_exports where id=:id").param("id", id).query(UUID.class).single() + ".zip";
    }

    private void missingInStorage(String key) {
        assertThatThrownBy(() -> s3.headObject(head -> head.bucket(EXPORTS).key(key)))
                .isInstanceOfSatisfying(S3Exception.class, failure -> assertThat(failure.statusCode()).isEqualTo(404));
    }

    private UUID account(UUID id, String name) {
        jdbc.sql("insert into accounts(id, auth_subject, username, display_name) values (:id, :subject, :name, :name)")
                .param("id", id).param("subject", id.toString()).param("name", name).update();
        return id;
    }

    private UUID addPhoto(UUID owner) throws Exception {
        UUID id = UUID.randomUUID();
        jdbc.sql("insert into media_assets(id, owner_id, kind, approved_upload) values (:id, :owner, 'ROUND', true)")
                .param("id", id).param("owner", owner).update();
        var image = new ByteArrayOutputStream();
        ImageIO.write(new BufferedImage(2, 2, BufferedImage.TYPE_INT_RGB), "jpeg", image);
        s3.putObject(put -> put.bucket(PHOTOS).key("approved/" + id + ".jpg").contentType("image/jpeg"),
                RequestBody.fromBytes(image.toByteArray()));
        return id;
    }

    private UUID round(UUID owner, String title, UUID photo) {
        return jdbc.sql("""
                insert into rounds(owner_id,title,asset_id,closes_at) values (:owner,:title,:photo,now()+interval '1 day')
                returning id
                """).param("owner", owner).param("title", title).param("photo", photo).query(UUID.class).single();
    }

    private void invite(UUID round, UUID voter) {
        jdbc.sql("insert into round_recipients(round_id,user_id) values (:round,:voter)")
                .param("round", round).param("voter", voter).update();
    }

    private void vote(UUID round, UUID voter, String prompt, int score) {
        UUID question = jdbc.sql("""
                insert into round_questions(round_id,position,prompt) values (:round,0,:prompt) returning id
                """).param("round", round).param("prompt", prompt).query(UUID.class).single();
        UUID ballot = jdbc.sql("insert into ballots(round_id,voter_id) values (:round,:voter) returning id")
                .param("round", round).param("voter", voter).query(UUID.class).single();
        jdbc.sql("insert into ballot_scores(ballot_id,question_id,score,round_id) values (:ballot,:question,:score,:round)")
                .param("ballot", ballot).param("question", question).param("score", score).param("round", round).update();
    }

    private static RequestPostProcessor actor(UUID account, boolean fresh, boolean mfa) {
        return jwt().jwt(token -> {
            token.subject(account.toString()).claim("sid", account.toString()).claim("email", email(account))
                    .claim("aal", mfa ? "aal2" : "aal1");
            if (fresh) token.claim("email_code_at", List.of(Instant.now().toString()));
        });
    }

    private static String email(UUID account) {
        return account + "@example.test";
    }

    private int mailCount() throws Exception {
        return mailpit("/api/v1/messages").get("total").asInt();
    }

    private tools.jackson.databind.JsonNode mailpit(String path) throws Exception {
        var request = HttpRequest.newBuilder(mailUrl(path))
                .GET().build();
        var response = HttpClient.newHttpClient().send(request, HttpResponse.BodyHandlers.ofString());
        assertThat(response.statusCode()).isEqualTo(200);
        return json.readTree(response.body());
    }

    private static URI mailUrl(String path) {
        return URI.create("http://" + mailpit.getHost() + ":" + mailpit.getMappedPort(8025) + path);
    }

    private tools.jackson.databind.JsonNode readyMail(String address) throws Exception {
        for (var message : mailpit("/api/v1/messages").get("messages")) {
            if (address.equals(message.get("To").get(0).get("Address").asText())) {
                return mailpit("/api/v1/message/" + message.get("ID").asText());
            }
        }
        throw new AssertionError("Ready email missing for the expected fixture address");
    }

    private static String emailedToken(UUID id, tools.jackson.databind.JsonNode message) {
        var matcher = Pattern.compile("https://beta[.]example[.]test/data-download[?]request=" + id
                + "#([A-Za-z0-9_-]{43})").matcher(message.get("Text").asText());
        assertThat(matcher.find()).isTrue();
        return matcher.group(1);
    }

    private record VerifiedEmailFixture(String address, boolean verified) {}

    private static Map<String, byte[]> zip(byte[] bytes) throws Exception {
        var entries = new LinkedHashMap<String, byte[]>();
        try (var zip = new ZipInputStream(new ByteArrayInputStream(bytes))) {
            for (var entry = zip.getNextEntry(); entry != null; entry = zip.getNextEntry()) {
                entries.put(entry.getName(), zip.readAllBytes());
            }
        }
        return entries;
    }

    private static String text(Map<String, byte[]> entries, String name) {
        return new String(entries.get(name), StandardCharsets.UTF_8);
    }
}
