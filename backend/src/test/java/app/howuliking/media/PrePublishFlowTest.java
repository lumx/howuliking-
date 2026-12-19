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
    @Autowired org.springframework.transaction.support.TransactionTemplate transactions;
    @Autowired io.micrometer.core.instrument.MeterRegistry meters;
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

    @Test void providerRetryKeepsSavedEvidenceUntilAnotherCheckReplacesIt() {
        var id = uploads.reserve(owner, UUID.randomUUID(), input).getId();
        var partial = progress("ocr_timeout");
        uploads.retry(uploads.claim(), 2, partial);
        jdbc.sql("update media_uploads set next_attempt_at=now() where id=:id").param("id", id).update();
        uploads.retry(uploads.claim(), 2, null);
        jdbc.sql("update media_uploads set next_attempt_at=now() where id=:id").param("id", id).update();
        var next = uploads.claim();
        assertThat(next.retries()).isEqualTo(2);
        assertThat(uploads.payload(next).progress()).isEqualTo(partial);
    }

    @Test void busyWebhookQueuesForNormalDrainOnlyOnce() {
        var id = uploads.reserve(owner, UUID.randomUUID(), input).getId();
        jdbc.sql("update media_uploads set next_attempt_at=now()+interval '5 seconds' where id=:id")
                .param("id", id).update();
        assertThat(uploads.queueTransfer(id)).isTrue();
        assertThat(uploads.queueTransfer(id)).isFalse();
        assertThat(uploads.claim().id()).isEqualTo(id);
    }

    @Test void webhookIsIdempotentAndCannotTakeLeasesOrResetProviderFailures() {
        var id = uploads.reserve(owner, UUID.randomUUID(), input).getId();
        jdbc.sql("update media_uploads set next_attempt_at=now()+interval '5 seconds' where id=:id")
                .param("id", id).update();
        assertThat(uploads.queueTransfer(UUID.randomUUID())).isFalse();
        assertThat(uploads.claim()).isNull();
        var claim = uploads.claim(id);
        assertThat(uploads.claim(id)).isNull();
        assertThat(claim.id()).isEqualTo(id);
        assertThat(uploads.queueTransfer(id)).isFalse();
        uploads.retry(claim, 20, null);
        assertThat(uploads.claim(id)).isNull();
        assertThat(uploads.queueTransfer(id)).isFalse();
        assertThat(uploads.claim()).isNull();
    }

    @Test void resumingWakesAnIdleTransferButNeverStealsALeaseOrBypassesErrorBackoff() {
        var key = UUID.randomUUID();
        var id = uploads.reserve(owner, key, input).getId();
        var claim = uploads.claim();
        uploads.reserve(owner, key, input);
        assertThat(uploads.claim()).isNull();
        jdbc.sql("update media_uploads set reserved_at=now()-interval '2 minutes' where id=:id")
                .param("id", id).update();
        uploads.waitForTransfer(claim);
        assertThat(jdbc.sql("""
                select retries=0 and next_attempt_at > now()+interval '25 seconds'
                from media_uploads where id=:id
                """).param("id", id).query(Boolean.class).single()).isTrue();
        uploads.reserve(owner, key, input);
        var resumed = uploads.claim();
        assertThat(resumed.id()).isEqualTo(id);
        assertThat(resumed.retries()).isZero();
        uploads.waitForTransfer(claim); // Stale attempt must not release the new claim.
        uploads.retry(resumed, 20, null);
        uploads.reserve(owner, key, input);
        assertThat(uploads.claim()).isNull();
        assertThat(jdbc.sql("select retries from media_uploads where id=:id")
                .param("id", id).query(Integer.class).single()).isOne();
    }

    @Test void missingBytesUseAShortDelayWithoutConsumingAProviderRetry() {
        var id = uploads.reserve(owner, UUID.randomUUID(), input).getId();
        var claim = uploads.claim();
        transactions.executeWithoutResult(tx -> {
            jdbc.sql("update media_uploads set reserved_at=now() where id=:id").param("id", id).update();
            uploads.waitForTransfer(claim);
            assertThat(jdbc.sql("""
                    select retries=0 and claim_id is null and next_attempt_at = now()+interval '350 milliseconds'
                    from media_uploads where id=:id
                    """).param("id", id).query(Boolean.class).single()).isTrue();
            assertThat(uploads.claim()).isNull();
        });
    }

    @Test void aMissingMainFileExpiresAfterTheTransferGracePeriod() {
        var id = uploads.reserve(owner, UUID.randomUUID(), input).getId();
        jdbc.sql("update media_uploads set upload_until=now()-interval '6 minutes' where id=:id")
                .param("id", id).update();
        doThrow(software.amazon.awssdk.services.s3.model.S3Exception.builder().statusCode(404).build())
                .when(storage).readStaging(eq(id), eq(false), anyInt(), any());
        worker.drain(uploads.claim());
        var result = uploads.get(owner, id);
        assertThat(result.getStatus()).isEqualTo(MediaUploadStatus.StatusEnum.EXPIRED);
        assertThat(result.getErrorCode()).isEqualTo("UPLOAD_EXPIRED");
        verify(scanner, never()).scan(any());
        verify(storage, never()).putApproved(any(), anyBoolean(), any());
    }

    @Test void dispatchDelayUsesTheDueTimeBeforeLeasingAndIgnoresEmptyPolls() {
        var timer = meters.timer("rating.photo.upload.dispatch.delay", "status", "UPLOADING");
        var before = timer.count();
        var seconds = timer.totalTime(java.util.concurrent.TimeUnit.SECONDS);
        var id = uploads.reserve(owner, UUID.randomUUID(), input).getId();
        jdbc.sql("update media_uploads set next_attempt_at=now()-interval '3 seconds' where id=:id")
                .param("id", id).update();
        assertThat(uploads.claim().id()).isEqualTo(id);
        assertThat(uploads.claim()).isNull();
        assertThat(timer.count()).isEqualTo(before + 1);
        assertThat(timer.totalTime(java.util.concurrent.TimeUnit.SECONDS) - seconds).isGreaterThanOrEqualTo(3);
    }

    @Test void retryKeepsTheAudiencePrivateAndPublishesOnceWithNoFollowupReview() {
        var completion = meters.get("rating.photo.upload.completion").tag("kind", "ROUND").timer();
        var passed = meters.get("rating.photo.prepublish.checks").tag("outcome", "passed").counter();
        var incomplete = meters.get("rating.photo.prepublish.checks").tag("outcome", "incomplete").counter();
        long initial = completion.count();
        double approvedBefore = passed.count(), incompleteBefore = incomplete.count();
        input.getRound().setQuestions(List.of("Rate my face"));
        var key = UUID.randomUUID();
        var id = uploads.reserve(owner, key, input).getId();
        when(checks.check(any(), any(), isNull())).thenReturn(progress("ocr_timeout"));
        worker.drain(uploads.claim());
        assertThat(uploads.get(owner, id).getStatus()).isEqualTo(MediaUploadStatus.StatusEnum.PROCESSING);
        assertThat(completion.count()).isEqualTo(initial);
        assertThat(incomplete.count()).isEqualTo(incompleteBefore + 1);
        assertThat(passed.count()).isEqualTo(approvedBefore);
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
        assertThat(completion.count()).isEqualTo(initial + 1);
        assertThat(passed.count()).isEqualTo(approvedBefore + 1);
        assertThat(incomplete.count()).isEqualTo(incompleteBefore + 1);
        assertThat(jdbc.sql("select count(*) from round_recipients").query(Integer.class).single()).isOne();
        assertThat(jdbc.sql("select moderation_due_at is null from media_assets").query(Boolean.class).single()).isTrue();
        assertThat(jdbc.sql("select count(*) from moderation_reviews").query(Integer.class).single()).isZero();
        assertThat(uploads.claim()).isNull();
        jdbc.sql("update media_assets set moderation_result=jsonb_set(moderation_result,'{version}','1') where id=:id")
                .param("id", result.getAssetId()).update();
        assertThatThrownBy(() -> media.requireOwnedPhoto(owner, result.getAssetId()))
                .isInstanceOfSatisfying(ApiFailure.class, error -> assertThat(error.code()).isEqualTo("PHOTO_REUPLOAD_REQUIRED"));
    }

    @Test void rollbackDoesNotRecordACompletedUpload() {
        var completion = meters.get("rating.photo.upload.completion").tag("kind", "ROUND").timer();
        long before = completion.count();
        var id = uploads.reserve(owner, UUID.randomUUID(), input).getId();
        when(checks.check(any(), any(), isNull())).thenReturn(progress("empty"));
        transactions.executeWithoutResult(tx -> {
            worker.drain(uploads.claim());
            assertThat(uploads.get(owner, id).getStatus()).isEqualTo(MediaUploadStatus.StatusEnum.SUCCEEDED);
            tx.setRollbackOnly();
        });
        assertThat(uploads.get(owner, id).getStatus()).isEqualTo(MediaUploadStatus.StatusEnum.UPLOADING);
        assertThat(completion.count()).isEqualTo(before);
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
