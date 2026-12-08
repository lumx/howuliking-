package app.howuliking.media;

import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.util.Base64;
import java.util.List;
import java.util.Set;
import java.util.UUID;

import app.howuliking.BetaTestImages;
import app.howuliking.generated.model.MediaUploadFile;
import app.howuliking.generated.model.MediaUploadInput;
import app.howuliking.generated.model.MediaUploadKind;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.scheduling.TaskScheduler;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.postgresql.PostgreSQLContainer;
import tools.jackson.databind.ObjectMapper;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

@Testcontainers
@ActiveProfiles("local")
@SpringBootTest(properties = {"rating.moderation.observe-only=true", "logging.file.name="})
class PhotoObservationJobTest {
    @Container static final PostgreSQLContainer postgres = BetaTestImages.postgres();
    @Autowired JdbcClient jdbc;
    @Autowired PhotoObservationJob observations;
    @Autowired MediaUploadJob uploads;
    @Autowired ObjectMapper json;
    @MockitoBean OpenModerateClient images;
    @MockitoBean VisualShadow visual;
    @MockitoBean MediaStorageConfiguration.ObjectStore storage;
    @MockitoBean TaskScheduler scheduler;
    UUID owner;

    @DynamicPropertySource
    static void configure(DynamicPropertyRegistry properties) {
        properties.add("spring.datasource.url", postgres::getJdbcUrl);
        properties.add("spring.datasource.username", postgres::getUsername);
        properties.add("spring.datasource.password", postgres::getPassword);
        properties.add("spring.flyway.url", postgres::getJdbcUrl);
        properties.add("spring.flyway.user", postgres::getUsername);
        properties.add("spring.flyway.password", postgres::getPassword);
    }

    @BeforeEach void start() {
        jdbc.sql("truncate accounts cascade").update();
        owner = UUID.randomUUID();
        jdbc.sql("""
                insert into accounts(id,auth_subject,username,display_name,accepted_terms_version)
                values(:id,:subject,'tester','Tester',1)
                """).param("id", owner).param("subject", owner.toString()).update();
    }

    @Test void publishesBeforeInferenceAndRecordsTheMainScoreWithoutReadingTheThumbnail() throws Exception {
        Path fixtures = Path.of("..", "scripts", "fixtures");
        byte[] main = Files.readAllBytes(fixtures.resolve("moderation-coercion-card.jpg"));
        byte[] thumb = Files.readAllBytes(fixtures.resolve("review-karaoke-square.jpg"));
        UUID upload = UUID.randomUUID();
        var input = new MediaUploadInput(MediaUploadKind.ROUND, descriptor(main)).thumbnail(descriptor(thumb));
        when(storage.staged(eq(upload), anyBoolean())).thenReturn(true);
        doAnswer(call -> {
            byte[] data = call.getArgument(1, Boolean.class) ? thumb : main;
            Files.write(call.getArgument(3, Path.class), data);
            return MessageDigest.getInstance("SHA-256").digest(data);
        }).when(storage).readStaging(eq(upload), anyBoolean(), anyInt(), any());
        jdbc.sql("""
                insert into media_uploads(id,owner_id,upload_key,kind,fingerprint,payload)
                values (:id,:owner,gen_random_uuid(),'ROUND','fixture',cast(:payload as jsonb))
                """).param("id", upload).param("owner", owner)
                .param("payload", json.writeValueAsString(new MediaUploads.Payload(input, Set.of()))).update();
        uploads.dispatch();
        var status = jdbc.sql("select status from media_uploads where id=:id").param("id", upload).query(String.class);
        for (int i = 0; i < 120 && !status.single().equals("SUCCEEDED"); i++) Thread.sleep(50);
        assertThat(status.single()).isEqualTo("SUCCEEDED");
        verifyNoInteractions(images, visual);
        var claim = observations.claim();
        assertThat(claim.sameImage()).isFalse();
        assertThat(observations.claim()).isNull();
        when(storage.observationBytes(eq(claim.id()), eq(false), any())).thenReturn(main);
        when(images.observeBytes(main)).thenThrow(new IllegalStateException("sensitive-provider-text"));
        when(visual.check(eq("main"), any(), any())).thenReturn(visualResult("allow", 0.87, "read"));
        observations.record(claim);
        verify(storage, never()).observationBytes(any(), eq(true), any());
        assertThat(jdbc.sql("select moderation_flagged from media_assets").query(Boolean.class).single()).isFalse();
        String stored = jdbc.sql("select moderation_result::text from media_assets").query(String.class).single();
        assertThat(stored).contains("unavailable").doesNotContain("sensitive-provider-text");
        var result = json.readTree(stored);
        assertThat(result.at("/variants/thumbnail/outcome").asString()).isEqualTo("not_checked");
        assertThat(result.at("/variants/main/singGuard").asString()).isEqualTo("allow");
        assertThat(result.at("/variants/main/singGuardVerdictScore").asDouble()).isEqualTo(0.87);
        assertThat(observations.claim()).isNull();
    }

    @Test void staleLeaseCannotOverwriteTheResultAndIdenticalBytesAreReadOncePerAttempt() {
        jdbc.sql("""
                insert into media_assets(id,owner_id,kind,moderation_result,moderation_due_at)
                values(gen_random_uuid(),:owner,'ROUND',cast(:pending as jsonb),now())
                """).param("owner", owner).param("pending", json.writeValueAsString(PhotoObservationJob.pending(true,true))).update();
        var stale = observations.claim();
        jdbc.sql("update media_assets set moderation_due_at=now()").update();
        var current = observations.claim();
        when(storage.observationBytes(eq(current.id()), eq(false), any())).thenReturn(new byte[]{1});
        when(images.observeBytes(any())).thenReturn(new ImageObservation(true, true, List.of()));
        when(visual.check(eq("main"), any(), any())).thenReturn(visualResult("sexual_activity", 0.91, "empty"),
                visualResult("allow", null, "empty"));
        observations.record(current);
        observations.record(stale);
        verify(storage, never()).observationBytes(any(), eq(true), any());
        assertThat(jdbc.sql("select moderation_flagged from media_assets").query(Boolean.class).single()).isTrue();
        assertThat(jdbc.sql("select moderation_result #>> '{variants,thumbnail,sameAs}' from media_assets")
                .query(String.class).single()).isEqualTo("main");
    }

    @Test void drainsEightObservationsAndLeavesTheRemainingJobAvailable() {
        jdbc.sql("""
                insert into media_assets(id,owner_id,kind,moderation_result,moderation_due_at)
                select gen_random_uuid(),:owner,'ROUND',cast(:pending as jsonb),now()
                from generate_series(1,9)
                """).param("owner", owner).param("pending", json.writeValueAsString(PhotoObservationJob.pending(true,true))).update();
        when(storage.observationBytes(any(), eq(false), any())).thenReturn(new byte[]{1});
        when(images.observeBytes(any())).thenReturn(new ImageObservation(true, true, List.of()));
        when(visual.check(eq("main"), any(), any())).thenReturn(visualResult("allow", null, "empty"));

        observations.drain(observations.claim());

        var completed = jdbc.sql("select count(*) from media_assets where moderation_due_at is null").query(Integer.class);
        assertThat(completed.single()).isEqualTo(8);
        var remaining = observations.claim();
        assertThat(remaining).isNotNull();
        assertThat(observations.claim()).isNull();
        observations.drain(remaining);
        assertThat(completed.single()).isEqualTo(9);
    }

    private static VisualShadow.Result visualResult(String verdict, Double score, String ocr) {
        return new VisualShadow.Result(new VisualShadow.SingGuardResult(verdict, score), ocr);
    }

    private static MediaUploadFile descriptor(byte[] bytes) throws Exception {
        return new MediaUploadFile(bytes.length, Base64.getEncoder().encodeToString(MessageDigest.getInstance("SHA-256").digest(bytes)));
    }
}
