package app.howuliking.media;

import org.springframework.context.annotation.Import;
import app.howuliking.PostgresTestConfiguration;
import java.awt.Color;
import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicReference;
import javax.imageio.ImageIO;

import app.howuliking.ApiFailure;
import app.howuliking.WriteReplay;
import app.howuliking.generated.model.MediaThumbnailCrop;
import app.howuliking.generated.model.MediaUploadFile;
import app.howuliking.generated.model.MediaUploadInput;
import app.howuliking.generated.model.MediaUploadKind;
import app.howuliking.generated.model.MediaUploadTransfer;
import app.howuliking.generated.model.MediaUploadTransfer.VariantEnum;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.scheduling.TaskScheduler;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.ObjectNode;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

@Import(PostgresTestConfiguration.class)
@ActiveProfiles("local")
@SpringBootTest(properties = {"rating.moderation.observe-only=true", "logging.file.name="})
class PhotoObservationJobTest {
    @Autowired JdbcClient jdbc;
    @Autowired io.micrometer.core.instrument.MeterRegistry meters;
    @MockitoSpyBean PhotoObservationJob observations;
    @Autowired MediaUploadJob uploads;
    @Autowired MediaUploads reservations;
    @Autowired ObjectMapper json;
    @Autowired WriteReplay replay;
    @MockitoBean OpenModerateClient images;
    @MockitoBean VisualShadow visual;
    @MockitoBean MediaStorageConfiguration.ObjectStore storage;
    @MockitoBean TaskScheduler scheduler;
    UUID owner;

    @BeforeEach void start() {
        // Keep claims under test control while exercising the real after-commit listener.
        doNothing().when(observations).dispatch();
        jdbc.sql("truncate accounts cascade").update();
        owner = UUID.randomUUID();
        jdbc.sql("""
                insert into accounts(id,auth_subject,username,display_name,accepted_terms_version)
                values(:id,:subject,'tester','Tester',1)
                """).param("id", owner).param("subject", owner.toString()).update();
    }

    @Test void legacyThumbnailTransferPublishesACenterCropBeforeRecordingTheMainScore() throws Exception {
        byte[] main = coloredJpeg(320, Color.RED, Color.BLUE);
        byte[] thumb = coloredJpeg(160, Color.GREEN, Color.GREEN);
        UUID upload = UUID.randomUUID();
        UUID key = UUID.randomUUID();
        var input = new MediaUploadInput(MediaUploadKind.ROUND, descriptor(main)).thumbnail(descriptor(thumb));
        var historicalInput = (ObjectNode) json.valueToTree(input);
        historicalInput.remove("thumbnailCrop");
        var approved = captureApprovedThumbnail();
        when(storage.staged(eq(upload), anyBoolean())).thenReturn(true);
        doAnswer(call -> {
            byte[] data = call.getArgument(1, Boolean.class) ? thumb : main;
            Files.write(call.getArgument(3, Path.class), data);
            return MessageDigest.getInstance("SHA-256").digest(data);
        }).when(storage).readStaging(eq(upload), anyBoolean(), anyInt(), any());
        jdbc.sql("""
                insert into media_uploads(id,owner_id,upload_key,kind,fingerprint,payload)
                values (:id,:owner,:key,'ROUND',:fingerprint,cast(:payload as jsonb))
                """).param("id", upload).param("owner", owner).param("key", key)
                .param("fingerprint", replay.fingerprint(historicalInput))
                .param("payload", json.writeValueAsString(new MediaUploads.Payload(input, Set.of()))).update();
        var resumed = reservations.reserve(owner, key, input);
        assertThat(resumed.getId()).isEqualTo(upload);
        assertThat(resumed.getTransfers()).isNullOrEmpty();
        publish(upload);
        verify(storage).readStaging(eq(upload), eq(true), eq(thumb.length), any());
        var thumbnail = ImageIO.read(new ByteArrayInputStream(approved.get()));
        assertThat(thumbnail.getWidth()).isEqualTo(160);
        assertThat(thumbnail.getHeight()).isEqualTo(160);
        assertThat(new Color(thumbnail.getRGB(40, 80)).getRed()).isGreaterThan(240);
        assertThat(new Color(thumbnail.getRGB(120, 80)).getBlue()).isGreaterThan(240);
        verify(observations, timeout(2000)).published(any());
        verifyNoInteractions(images, visual);
        var queue = meters.get("rating.visual.inference.queued").tag("path", "observation").gauge();
        assertThat(queue.value()).isEqualTo(1);
        var claim = observations.claim();
        assertThat(queue.value()).isZero();
        assertThat(claim.thumbnail()).isEqualTo(PhotoObservationJob.ThumbnailEvidence.DERIVED);
        assertThat(observations.claim()).isNull();
        when(storage.observationBytes(eq(claim.id()), eq(false), any())).thenReturn(main);
        when(images.observeBytes(main)).thenThrow(new IllegalStateException("sensitive-provider-text"));
        when(visual.checkSingGuard(eq("main"), any())).thenReturn(new VisualShadow.SingGuardResult("allow", 0.87));
        when(visual.checkOcr(eq("main"), any())).thenReturn("read");
        observations.record(claim);
        verify(storage, never()).observationBytes(any(), eq(true), any());
        assertThat(jdbc.sql("select moderation_flagged from media_assets").query(Boolean.class).single()).isFalse();
        String stored = jdbc.sql("select moderation_result::text from media_assets").query(String.class).single();
        assertThat(stored).contains("unavailable").doesNotContain("sensitive-provider-text");
        var result = json.readTree(stored);
        assertThat(result.at("/variants/thumbnail")).isEqualTo(json.readTree("{\"derivedFrom\":\"main\"}"));
        assertThat(result.at("/variants/main/singGuard").asString()).isEqualTo("allow");
        assertThat(result.at("/variants/main/singGuardVerdictScore").asDouble()).isEqualTo(0.87);
        assertThat(observations.claim()).isNull();
    }

    @Test void aCropReservesOnlyTheMainTransferAndPersistsTheRequestedSquare() throws Exception {
        byte[] main = coloredJpeg(320, Color.RED, Color.BLUE);
        var input = new MediaUploadInput(MediaUploadKind.ROUND, descriptor(main))
                .thumbnailCrop(new MediaThumbnailCrop(0.5, 0.0, 0.5, 1.0));
        var key = UUID.randomUUID();
        when(storage.sign(any(), eq(false), eq(input.getDetail()), any())).thenReturn(
                new MediaUploadTransfer(VariantEnum.DETAIL, "http://localhost/staged", Map.of()));
        var reservation = reservations.reserve(owner, key, input);
        var upload = reservation.getId();
        assertThat(reservation.getTransfers()).extracting(MediaUploadTransfer::getVariant).containsExactly(VariantEnum.DETAIL);
        when(storage.staged(upload, false)).thenReturn(true);
        var resumed = reservations.reserve(owner, key, input);
        assertThat(resumed.getId()).isEqualTo(upload);
        assertThat(resumed.getTransfers()).isNullOrEmpty();
        verify(storage, never()).sign(any(), eq(true), any(), any());
        assertThatThrownBy(() -> reservations.reserve(owner, key, input.thumbnailCrop(new MediaThumbnailCrop(0.0, 0.0, 0.5, 1.0))))
                .isInstanceOfSatisfying(ApiFailure.class, failure -> assertThat(failure.code()).isEqualTo("IDEMPOTENCY_MISMATCH"));
        var approved = captureApprovedThumbnail();
        doAnswer(call -> {
            Files.write(call.getArgument(3, Path.class), main);
            return MessageDigest.getInstance("SHA-256").digest(main);
        }).when(storage).readStaging(eq(upload), eq(false), eq(main.length), any());
        publish(upload);
        verify(storage, never()).staged(upload, true);
        verify(storage, never()).readStaging(eq(upload), eq(true), anyInt(), any());
        var thumbnail = ImageIO.read(new ByteArrayInputStream(approved.get()));
        assertThat(thumbnail.getWidth()).isEqualTo(160);
        assertThat(thumbnail.getHeight()).isEqualTo(160);
        assertThat(new Color(thumbnail.getRGB(80, 80)).getBlue()).isGreaterThan(240);
    }

    @Test void rejectsAmbiguousRoundUploadAndAvatarCropAtReservation() throws Exception {
        var detail = descriptor(coloredJpeg(160, Color.BLUE, Color.BLUE));
        var crop = new MediaThumbnailCrop(0.0, 0.0, 1.0, 1.0);
        assertThatThrownBy(() -> reservations.reserve(owner, UUID.randomUUID(),
                new MediaUploadInput(MediaUploadKind.ROUND, detail).thumbnail(detail).thumbnailCrop(crop)))
                .isInstanceOfSatisfying(ApiFailure.class, failure -> assertThat(failure.code()).isEqualTo("INVALID_PHOTO"));
        assertThatThrownBy(() -> reservations.reserve(owner, UUID.randomUUID(),
                new MediaUploadInput(MediaUploadKind.AVATAR, detail).thumbnailCrop(crop)))
                .isInstanceOfSatisfying(ApiFailure.class, failure -> assertThat(failure.code()).isEqualTo("INVALID_PHOTO"));
    }

    @Test void staleLeaseCannotOverwriteTheResultAndIdenticalBytesAreReadOncePerAttempt() {
        jdbc.sql("""
                insert into media_assets(id,owner_id,kind,moderation_result,moderation_due_at)
                values(gen_random_uuid(),:owner,'ROUND','{"version":1,"mode":"observe","variants":{"thumbnail":{"sameAs":"main"}}}',now())
                """).param("owner", owner).update();
        var stale = observations.claim();
        jdbc.sql("update media_assets set moderation_due_at=now()").update();
        var current = observations.claim();
        when(storage.observationBytes(eq(current.id()), eq(false), any())).thenReturn(new byte[]{1});
        when(images.observeBytes(any())).thenReturn(new ImageObservation(true, true, List.of()));
        when(visual.checkSingGuard(eq("main"), any())).thenReturn(new VisualShadow.SingGuardResult("sexual_activity", 0.91),
                new VisualShadow.SingGuardResult("allow", null));
        when(visual.checkOcr(eq("main"), any())).thenReturn("empty");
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
                """).param("owner", owner).param("pending", json.writeValueAsString(PhotoObservationJob.pending(true))).update();
        when(storage.observationBytes(any(), eq(false), any())).thenReturn(new byte[]{1});
        when(images.observeBytes(any())).thenReturn(new ImageObservation(true, true, List.of()));
        when(visual.checkSingGuard(eq("main"), any())).thenReturn(new VisualShadow.SingGuardResult("allow", null));
        when(visual.checkOcr(eq("main"), any())).thenReturn("empty");

        observations.drain(observations.claim());

        var completed = jdbc.sql("select count(*) from media_assets where moderation_due_at is null").query(Integer.class);
        assertThat(completed.single()).isEqualTo(8);
        var remaining = observations.claim();
        assertThat(remaining).isNotNull();
        assertThat(observations.claim()).isNull();
        observations.drain(remaining);
        assertThat(completed.single()).isEqualTo(9);
    }

    @Test void flagsAreVisibleWhileOnlyTheFailedProviderGetsOneRetry() {
        jdbc.sql("""
                insert into media_assets(id,owner_id,kind,moderation_result,moderation_due_at)
                values(gen_random_uuid(),:owner,'ROUND',cast(:pending as jsonb),now())
                """).param("owner", owner).param("pending", json.writeValueAsString(PhotoObservationJob.pending(true))).update();
        when(storage.observationBytes(any(), eq(false), any())).thenReturn(new byte[]{1});
        when(images.observeBytes(any())).thenReturn(new ImageObservation(true, true, List.of()));
        when(visual.checkSingGuard(eq("main"), any())).thenReturn(new VisualShadow.SingGuardResult("gore", 0.9));
        when(visual.checkOcr(eq("main"), any())).thenReturn("ocr_timeout");
        observations.record(observations.claim());
        assertThat(jdbc.sql("select moderation_flagged and moderation_due_at is not null from media_assets")
                .query(Boolean.class).single()).isTrue();
        jdbc.sql("update media_assets set moderation_due_at=now()").update();
        observations.record(observations.claim());
        assertThat(jdbc.sql("select moderation_flagged and moderation_due_at is null from media_assets")
                .query(Boolean.class).single()).isTrue();
        verify(images).observeBytes(any());
        verify(visual).checkSingGuard(eq("main"), any());
        verify(visual, times(2)).checkOcr(eq("main"), any());
    }

    private static MediaUploadFile descriptor(byte[] bytes) throws Exception {
        return new MediaUploadFile(bytes.length, Base64.getEncoder().encodeToString(MessageDigest.getInstance("SHA-256").digest(bytes)));
    }

    private AtomicReference<byte[]> captureApprovedThumbnail() {
        var approved = new AtomicReference<byte[]>();
        doAnswer(call -> {
            approved.set(Files.readAllBytes(call.getArgument(2, Path.class)));
            return null;
        }).when(storage).putApproved(any(), eq(true), any());
        return approved;
    }

    private void publish(UUID upload) throws InterruptedException {
        uploads.dispatch();
        var status = jdbc.sql("select status from media_uploads where id=:id").param("id", upload).query(String.class);
        for (int i = 0; i < 120 && Set.of("UPLOADING", "PROCESSING").contains(status.single()); i++) Thread.sleep(50);
        assertThat(status.single()).isEqualTo("SUCCEEDED");
    }

    private static byte[] coloredJpeg(int width, Color left, Color right) throws Exception {
        var image = new BufferedImage(width, 160, BufferedImage.TYPE_INT_RGB);
        var graphics = image.createGraphics();
        try {
            graphics.setColor(left);
            graphics.fillRect(0, 0, width / 2, 160);
            graphics.setColor(right);
            graphics.fillRect(width / 2, 0, width / 2, 160);
        } finally {
            graphics.dispose();
        }
        var output = new ByteArrayOutputStream();
        ImageIO.write(image, "JPEG", output);
        return output.toByteArray();
    }
}
