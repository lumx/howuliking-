package app.howuliking.media;

import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import javax.imageio.ImageIO;

import app.howuliking.ApiFailure;
import app.howuliking.PostgresTestConfiguration;
import app.howuliking.generated.model.*;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.scheduling.TaskScheduler;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.bean.override.mockito.MockitoBean;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;

@Import(PostgresTestConfiguration.class)
@ActiveProfiles("local")
@SpringBootTest(properties = {"rating.moderation.pre-publish=true", "rating.moderation.single-owner=true",
        "rating.screened-terms=fixture phrase", "logging.file.name="})
class PrePublishFlowTest {
    @Autowired JdbcClient jdbc;
    @Autowired MediaUploads uploads;
    @Autowired MediaUploadJob worker;
    @Autowired MediaService media;
    @Autowired StagingCleanup cleanup;
    @MockitoBean StoredMedia staged;
    @Autowired ModerationTextRules rules;
    @MockitoBean PrePublishChecks checks;
    @MockitoBean MediaStorageConfiguration.ObjectStore storage;
    @MockitoBean TaskScheduler scheduler;
    private final UUID owner = UUID.randomUUID();
    private final UUID guest = UUID.randomUUID();
    @MockitoBean PhotoMalwareScanner scanner;
    private MediaUploadInput input;

    @BeforeEach void setup() throws Exception {
        jdbc.sql("truncate accounts cascade").update();
        jdbc.sql("""
                insert into accounts(id,auth_subject,username,display_name,accepted_terms_version)
                values (:owner,:subject,'sendertest','Sender',2), (:guest,:other,'guesttest','Guest',2)
                """).param("owner", owner).param("subject", owner.toString())
                .param("guest", guest).param("other", guest.toString()).update();
        jdbc.sql("insert into friendships(user_id,friend_id) values(:owner,:guest),(:guest,:owner)")
                .param("owner", owner).param("guest", guest).update();
        var out = new ByteArrayOutputStream();
        ImageIO.write(new BufferedImage(160, 160, BufferedImage.TYPE_INT_RGB), "jpeg", out);
        var bytes = out.toByteArray();
        when(scanner.scan(any())).thenReturn(PhotoMalwareScanner.Verdict.CLEAN);
        var digest = MessageDigest.getInstance("SHA-256").digest(bytes);
        input = new MediaUploadInput(MediaUploadKind.ROUND, new MediaUploadFile(bytes.length,
                Base64.getEncoder().encodeToString(digest))).thumbnailCrop(new MediaThumbnailCrop(0d, 0d, 1d, 1d))
                .round(new QueuedRoundInput("fixture-send", "Karaoke", List.of("Song choice"),
                        new RecipientSelection(List.of(guest), List.of())));
        when(checks.enabled()).thenReturn(true);
        when(storage.sign(any(), eq(false), any(), any())).thenReturn(
                new MediaUploadTransfer(MediaUploadTransfer.VariantEnum.DETAIL, "http://localhost/staged", Map.of()));
        when(storage.staged(any(), eq(false))).thenReturn(true);
        when(storage.readStaging(any(), eq(false), anyInt(), any())).thenAnswer(call -> {
            Files.write(call.getArgument(3, Path.class), bytes);
            return digest;
        });
    }

    private PrePublishChecks.Progress progress(String ocr) {
        var variant = new ModerationPhotoVariantEvidence().openModerate(new ModerationImageEvidence().outcome("allow"))
                .singGuard("allow").ocr(ocr);
        var checked = new PrePublishChecks.Checked("fixture", variant);
        return new PrePublishChecks.Progress(0, Map.of("main", checked, "thumbnail", checked));
    }

    @Test void retryKeepsTheAudiencePrivateAndPublishesOnceWithNoFollowupReview() {
        input.getRound().setQuestions(List.of("Rate my face"));
        var key = UUID.randomUUID();
        var id = uploads.reserve(owner, key, input).getId();
        when(checks.check(any(), any(), isNull())).thenReturn(progress("ocr_timeout"));
        worker.drain(uploads.claim());
        assertThat(uploads.get(owner, id).getStatus()).isEqualTo(MediaUploadStatus.StatusEnum.PROCESSING);
        assertThatThrownBy(() -> uploads.get(guest, id)).isInstanceOf(ApiFailure.class);
        for (String table : List.of("media_assets", "rounds", "round_recipients")) {
            assertThat(jdbc.sql("select count(*) from " + table).query(Integer.class).single()).isZero();
        }
        when(checks.check(any(), any(), notNull())).thenReturn(progress("empty"));
        jdbc.sql("update media_uploads set next_attempt_at=now() where id=:id").param("id", id).update();
        worker.drain(uploads.claim());
        var result = uploads.reserve(owner, key, input);
        assertThat(result.getStatus()).isEqualTo(MediaUploadStatus.StatusEnum.SUCCEEDED);
        assertThat(result.getRoundId()).isNotNull();
        assertThat(jdbc.sql("select count(*) from round_recipients").query(Integer.class).single()).isOne();
        assertThat(jdbc.sql("select moderation_due_at is null from media_assets").query(Boolean.class).single()).isTrue();
        assertThat(jdbc.sql("select count(*) from moderation_reviews").query(Integer.class).single()).isZero();
        assertThat(uploads.claim()).isNull();
        jdbc.sql("update media_assets set moderation_result=jsonb_set(moderation_result,'{version}','1') where id=:id")
                .param("id", result.getAssetId()).update();
        assertThatThrownBy(() -> media.requireOwnedPhoto(owner, result.getAssetId()))
                .isInstanceOfSatisfying(ApiFailure.class, error -> assertThat(error.code()).isEqualTo("PHOTO_REUPLOAD_REQUIRED"));
    }

    @Test void blockingDuringAReadRevokesBothPhotoSizesBeforeDelivery() {
        var id = uploads.reserve(owner, UUID.randomUUID(), input).getId();
        when(checks.check(any(), any(), isNull())).thenReturn(progress("empty"));
        worker.drain(uploads.claim());
        var asset = uploads.get(owner, id).getAssetId();
        assertThat(asset).isNotNull();
        when(storage.get(asset, true, true)).thenReturn(new byte[]{1});
        assertThat(media.read(guest, asset, true)).containsExactly(1);
        when(storage.get(asset, false, true)).thenAnswer(call -> {
            jdbc.sql("insert into blocks(blocker_id,blocked_id) values (:owner,:guest)")
                    .param("owner", owner).param("guest", guest).update();
            return new byte[]{2};
        });
        for (boolean thumbnail : new boolean[]{false, true}) {
            assertThatThrownBy(() -> media.read(guest, asset, thumbnail))
                    .isInstanceOfSatisfying(ApiFailure.class, error -> assertThat(error.code()).isEqualTo("PHOTO_NOT_FOUND"));
        }
        verify(storage).get(asset, true, true);
        verify(storage).get(asset, false, true);
    }

    @Test void flaggedUploadDropsPayloadAndRetriesStagingCleanupAfterTransferExpiry() {
        var id = uploads.reserve(owner, UUID.randomUUID(), input).getId();
        when(scanner.scan(any())).thenReturn(PhotoMalwareScanner.Verdict.FLAGGED);
        worker.drain(uploads.claim());
        var result = uploads.get(owner, id);
        assertThat(result.getStatus()).isEqualTo(MediaUploadStatus.StatusEnum.FAILED);
        assertThat(result.getErrorCode()).isEqualTo("PHOTO_FLAGGED");
        assertThat(result.getAssetId()).isNull();
        assertThat(jdbc.sql("select payload is null from media_uploads where id=:id")
                .param("id", id).query(Boolean.class).single()).isTrue();
        verify(storage, never()).putApproved(any(), anyBoolean(), any());
        verify(checks, never()).check(any(), any(), any());
        cleanup.cleanActive(16);
        verify(staged, never()).deleteStaging(eq(id), anyBoolean());
        doThrow(new IllegalStateException()).doNothing().when(staged).deleteStaging(id, true);
        for (int attempt = 1; attempt <= 2; attempt++) {
            jdbc.sql("update media_uploads set upload_until=now()-interval '6 minutes', staging_purge_at=now() where id=:id")
                    .param("id", id).update();
            cleanup.cleanActive(16);
            verify(staged, times(attempt)).deleteStaging(id, false);
            verify(staged, times(attempt)).deleteStaging(id, true);
            assertThat(jdbc.sql("select staging_purge_at is null from media_uploads where id=:id")
                    .param("id", id).query(Boolean.class).single()).isEqualTo(attempt == 2);
        }
    }

    @Test void scannerOutageAllowsCancellationAndCannotResumeAfterRecovery() {
        var id = uploads.reserve(owner, UUID.randomUUID(), input).getId();
        when(scanner.scan(any())).thenReturn(PhotoMalwareScanner.Verdict.UNAVAILABLE);
        worker.drain(uploads.claim());
        assertThat(uploads.get(owner, id).getStatus()).isEqualTo(MediaUploadStatus.StatusEnum.PROCESSING);
        assertThatThrownBy(() -> uploads.cancel(guest, id)).isInstanceOf(ApiFailure.class);
        uploads.cancel(owner, id);
        when(scanner.scan(any())).thenReturn(PhotoMalwareScanner.Verdict.CLEAN);
        jdbc.sql("update media_uploads set next_attempt_at=now() where id=:id").param("id", id).update();
        assertThat(uploads.claim()).isNull();
        assertThat(uploads.get(owner, id).getStatus()).isEqualTo(MediaUploadStatus.StatusEnum.CANCELLED);
        verify(storage, never()).putApproved(any(), anyBoolean(), any());
    }

    @Test void ownerRulesCoverPhotoTextAndRejectWordingBeforeIssuingTransfers() {
        assertThat(rules.photoPolicy(true).prohibited().test("Fixture PHRASE!")).isTrue();
        input.getRound().setQuestions(List.of("Fixture phrase"));
        assertThatThrownBy(() -> uploads.reserve(owner, UUID.randomUUID(), input))
                .isInstanceOfSatisfying(ApiFailure.class, error -> assertThat(error.code()).isEqualTo("TEXT_FLAGGED"));
        verify(storage, never()).sign(any(), anyBoolean(), any(), any());
        assertThat(uploads.claim()).isNull();
    }
}
