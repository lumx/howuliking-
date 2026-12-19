package app.howuliking.media;

import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.time.Clock;
import java.time.OffsetDateTime;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.TimeUnit;
import java.util.function.Supplier;
import javax.imageio.ImageIO;

import app.howuliking.BetaTelemetry;
import app.howuliking.generated.model.ModerationCategoryScore;
import app.howuliking.generated.model.MediaThumbnailCrop;
import app.howuliking.generated.model.MediaUploadFile;
import app.howuliking.generated.model.MediaUploadInput;
import app.howuliking.generated.model.MediaUploadKind;
import app.howuliking.generated.model.MediaUploadStatus.StatusEnum;
import app.howuliking.media.MediaStorageConfiguration.ObjectStore;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import software.amazon.awssdk.services.s3.model.S3Exception;
import tools.jackson.databind.ObjectMapper;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;

class PrePublishChecksTest {
    private final MediaUploads uploads = mock(MediaUploads.class);
    private final ObjectStore storage = mock(ObjectStore.class);
    private final OpenModerateClient images = mock(OpenModerateClient.class);
    private final VisualShadow visual = mock(VisualShadow.class);
    private final ModerationTextRules rules = mock(ModerationTextRules.class);
    private final BetaTelemetry telemetry = mock(BetaTelemetry.class);
    private final MediaUploads.Claim claim = new MediaUploads.Claim(UUID.randomUUID(), UUID.randomUUID(),
            UUID.randomUUID(), null, OffsetDateTime.now().plusMinutes(10), OffsetDateTime.now().plusHours(1), 0, null, null);
    private final ImageObservation allowed = new ImageObservation(true, true, List.of());
    private final VisualShadow.SingGuardResult clear = new VisualShadow.SingGuardResult("allow", null);
    private final PhotoMalwareScanner scanner = mock(PhotoMalwareScanner.class);
    private MediaUploadInput input;

    @BeforeEach void setup() throws Exception {
        var stream = new ByteArrayOutputStream();
        ImageIO.write(new BufferedImage(160, 160, BufferedImage.TYPE_INT_RGB), "jpeg", stream);
        var jpeg = stream.toByteArray();
        when(scanner.scan(any())).thenReturn(PhotoMalwareScanner.Verdict.CLEAN);
        var digest = MessageDigest.getInstance("SHA-256").digest(jpeg);
        input = new MediaUploadInput(MediaUploadKind.ROUND, new MediaUploadFile(jpeg.length,
                Base64.getEncoder().encodeToString(digest))).thumbnailCrop(new MediaThumbnailCrop(0d, 0d, 1d, 1d));
        when(uploads.payload(claim)).thenReturn(new MediaUploads.Payload(input, Set.of()));
        when(uploads.processing(claim)).thenReturn(true);
        when(uploads.reserveApprovedObject(claim, true)).thenReturn(true);
        when(storage.staged(eq(claim.id()), anyBoolean())).thenReturn(true);
        when(storage.readStaging(eq(claim.id()), anyBoolean(), eq(jpeg.length), any())).thenAnswer(call -> {
            Files.write(call.getArgument(3, Path.class), jpeg);
            return digest;
        });
        when(telemetry.measure(anyString(), isNull(), isNull(), any()))
                .thenAnswer(call -> call.getArgument(3, Supplier.class).get());
        when(telemetry.measure(anyString(), any())).thenAnswer(call -> call.getArgument(1, Supplier.class).get());
        when(images.configured()).thenReturn(true);
        when(visual.configuredForPublication()).thenReturn(true);
        when(rules.enabled()).thenReturn(true);
        when(rules.photoPolicy(anyBoolean())).thenReturn(new ModerationTextRules.PhotoPolicy(1, BetaModerationSettings.DEFAULTS, "fixture"::equals));
        when(images.observeBytes(any())).thenReturn(allowed);
        when(visual.checkSingGuard(anyString(), any())).thenReturn(clear);
        when(visual.checkOcr(anyString(), any(), any())).thenReturn("empty");
    }

    private void run() {
        var mode = ModerationMode.PRE_PUBLISH;
        var checks = new PrePublishChecks(images, visual, rules, telemetry, mode);
        var job = new MediaUploadJob(uploads, storage, null,
                Clock.systemUTC(), telemetry, checks, scanner, mock(org.springframework.scheduling.TaskScheduler.class), 1, mode);
        try {
            job.drain(claim);
        } finally {
            job.stop();
        }
    }

    private void unpublished() {
        verify(uploads, never()).reserveApprovedObject(any(), anyBoolean());
        verify(storage, never()).putApproved(any(), anyBoolean(), any());
        verify(uploads, never()).publish(any(), any(), any());
    }

    @Test void aMissingMainFileWaitsWithoutStartingProcessingOrScanning() {
        doThrow(S3Exception.builder().statusCode(404).build()).when(storage)
                .readStaging(eq(claim.id()), eq(false), anyInt(), any());
        run();
        verify(uploads).waitForTransfer(claim);
        verify(telemetry).count("rating.photo.jobs", "waiting_for_transfer");
        verify(uploads, never()).processing(any());
        verifyNoInteractions(scanner);
        unpublished();
    }

    @Test void aWrongDigestNeverReachesTheScannerOrProviders() {
        input.getDetail().setSha256(Base64.getEncoder().encodeToString(new byte[32]));
        run();
        verify(uploads).terminal(eq(claim), eq(StatusEnum.FAILED), anyString());
        verifyNoInteractions(scanner);
        verify(images, never()).observeBytes(any());
        unpublished();
    }

    @Test void aStorageOutageRetriesInsteadOfReportingAMissingUpload() {
        doThrow(S3Exception.builder().statusCode(503).build()).when(storage)
                .readStaging(eq(claim.id()), eq(false), anyInt(), any());
        run();
        verify(telemetry).markCurrentError();
        verify(uploads).retry(claim, 2, null);
        verify(uploads, never()).processing(any());
        verifyNoInteractions(scanner);
        unpublished();
    }

    @Test void anAbsentLegacyThumbnailDefersTheMainDownload() {
        input.thumbnailCrop(null).thumbnail(input.getDetail());
        when(storage.staged(claim.id(), true)).thenReturn(false);
        run();
        verify(storage, never()).readStaging(any(), anyBoolean(), anyInt(), any());
        verify(uploads).waitForTransfer(claim);
        verify(telemetry).count("rating.photo.jobs", "waiting_for_transfer");
        unpublished();
    }

    @Test void aLostLeaseAfterDownloadStopsBeforeScanningOrPublishing() {
        when(uploads.processing(claim)).thenReturn(false);
        run();
        verify(storage).readStaging(eq(claim.id()), eq(false), anyInt(), any());
        verifyNoInteractions(scanner);
        unpublished();
    }

    @Test void allSixVariantChecksOverlapBeforePublication() {
        var together = new CyclicBarrier(6);
        when(images.observeBytes(any())).thenAnswer(call -> { together.await(3, TimeUnit.SECONDS); return allowed; });
        when(visual.checkSingGuard(anyString(), any())).thenAnswer(call -> { together.await(3, TimeUnit.SECONDS); return clear; });
        when(visual.checkOcr(anyString(), any(), any())).thenAnswer(call -> { together.await(3, TimeUnit.SECONDS); return "read"; });
        run();
        verify(telemetry).measure(eq("photo.pre_publish"), any());
        verify(storage, never()).staged(any(), anyBoolean());
        verify(rules, atLeastOnce()).photoPolicy(true);
        verify(images, times(2)).observeBytes(any());
        verify(uploads).publish(eq(claim), any(), argThat(evidence -> evidence.getVersion() == 2 && "pre_publish".equals(evidence.getMode())
                && evidence.getVariants().keySet().equals(Set.of("main", "thumbnail"))));
    }

    @Test void legacyAndGeneratedThumbnailsAreBothScannedBeforeContentChecks() {
        input.thumbnailCrop(null).thumbnail(input.getDetail());
        run();
        var paths = ArgumentCaptor.forClass(Path.class);
        verify(scanner, times(3)).scan(paths.capture());
        assertThat(paths.getAllValues()).extracting(path -> path.getFileName().toString())
                .containsExactly("detail.jpg", "submitted-thumbnail.jpg", "thumbnail.jpg");
        assertThat(paths.getValue().getParent()).doesNotExist();
        verify(uploads).publish(eq(claim), any(), any());
    }

    @Test void flaggedLegacyThumbnailIsRejectedEvenWhenItWouldBeReplaced() {
        input.thumbnailCrop(null).thumbnail(input.getDetail());
        when(scanner.scan(any())).thenReturn(PhotoMalwareScanner.Verdict.CLEAN, PhotoMalwareScanner.Verdict.FLAGGED);
        run();
        verify(scanner).scan(argThat(path -> path.getFileName().toString().equals("submitted-thumbnail.jpg")));
        verify(uploads).terminal(claim, StatusEnum.FAILED, "PHOTO_FLAGGED");
        unpublished();
    }

    @Test void malwareOnGeneratedThumbnailStopsAllPublicationAndDeletesWorkspace() {
        when(scanner.scan(any())).thenReturn(PhotoMalwareScanner.Verdict.CLEAN, PhotoMalwareScanner.Verdict.FLAGGED);
        run();
        var paths = ArgumentCaptor.forClass(Path.class);
        verify(scanner, times(2)).scan(paths.capture());
        assertThat(paths.getValue().getFileName().toString()).isEqualTo("thumbnail.jpg");
        assertThat(paths.getValue().getParent()).doesNotExist();
        verify(images, never()).observeBytes(any());
        verify(uploads).terminal(claim, StatusEnum.FAILED, "PHOTO_FLAGGED");
        unpublished();
    }

    @Test void avatarScannerOutageRetriesPrivatelyAndRecoveryRescans() {
        input.kind(MediaUploadKind.AVATAR).thumbnailCrop(null);
        when(scanner.scan(any())).thenReturn(PhotoMalwareScanner.Verdict.UNAVAILABLE, PhotoMalwareScanner.Verdict.CLEAN);
        when(uploads.reserveApprovedObject(claim, false)).thenReturn(true);
        run();
        verify(uploads).retry(eq(claim), anyInt(), isNull());
        verify(images, never()).observeBytes(any());
        unpublished();
        run();
        verify(scanner, times(2)).scan(any());
        verify(uploads).publish(eq(claim), any(), any());
    }

    @Test void thumbnailFlagWinsOverAnUnavailableProvider() {
        when(images.observeBytes(any())).thenThrow(new IllegalStateException());
        when(visual.checkSingGuard(eq("thumbnail"), any())).thenReturn(new VisualShadow.SingGuardResult("gore", null));
        run();
        verify(uploads).terminal(claim, StatusEnum.FAILED, "PHOTO_FLAGGED");
        unpublished();
    }

    @Test void avatarFlagDoesNotReplaceTheExistingAvatar() {
        input.kind(MediaUploadKind.AVATAR).thumbnailCrop(null);
        when(images.observeBytes(any())).thenReturn(new ImageObservation(false, true, List.of()));
        run();
        verify(rules).photoPolicy(false);
        verify(uploads).terminal(claim, StatusEnum.FAILED, "PHOTO_FLAGGED");
        unpublished();
    }

    @Test void ocrFlagRejectsWithoutWritingAnApprovedObject() {
        when(visual.checkOcr(eq("main"), any(), any())).thenReturn("flag");
        run();
        verify(uploads).terminal(claim, StatusEnum.FAILED, "PHOTO_FLAGGED");
        unpublished();
    }

    @Test void onlyMissingChecksRetryAfterAJsonRoundTrip() {
        when(visual.checkSingGuard(eq("main"), any())).thenReturn(new VisualShadow.SingGuardResult("incomplete", null), clear);
        run();
        unpublished();
        var saved = ArgumentCaptor.forClass(PrePublishChecks.Progress.class);
        verify(uploads).retry(eq(claim), anyInt(), saved.capture());
        var json = new ObjectMapper();
        var payload = new MediaUploads.Payload(input, Set.of(), saved.getValue());
        when(uploads.payload(claim)).thenReturn(json.readValue(json.writeValueAsBytes(payload), MediaUploads.Payload.class));
        run();
        verify(images, times(2)).observeBytes(any());
        verify(visual, times(2)).checkOcr(anyString(), any(), any());
        verify(visual, times(2)).checkSingGuard(eq("main"), any());
        verify(visual).checkSingGuard(eq("thumbnail"), any());
        verify(uploads).publish(eq(claim), any(), any());
    }

    @Test void newRulesInvalidateCachedOcrAndALostLeasePreventsTheWrite() {
        when(visual.checkOcr(eq("thumbnail"), any(), any())).thenReturn("ocr_timeout", "read");
        run();
        unpublished();
        var saved = ArgumentCaptor.forClass(PrePublishChecks.Progress.class);
        verify(uploads).retry(eq(claim), anyInt(), saved.capture());
        when(uploads.payload(claim)).thenReturn(new MediaUploads.Payload(input, Set.of(), saved.getValue()));
        when(rules.photoPolicy(anyBoolean())).thenReturn(new ModerationTextRules.PhotoPolicy(2, BetaModerationSettings.DEFAULTS, text -> false));
        when(uploads.reserveApprovedObject(claim, true)).thenReturn(false);
        run();
        verify(visual, times(2)).checkOcr(eq("main"), any(), any());
        verify(images, times(2)).observeBytes(any());
        verify(uploads).reserveApprovedObject(claim, true);
        verify(storage, never()).putApproved(any(), anyBoolean(), any());
        verify(uploads, never()).publish(any(), any(), any());
    }

    @Test void tighterSettingsRecheckCachedPhotoScoresWhenRetrying() {
        var scored = new ImageObservation(true, true, List.of(),
                Map.of("suggestive", new ModerationCategoryScore(.75, .90)));
        when(images.observeBytes(any())).thenReturn(scored);
        when(visual.checkOcr(eq("thumbnail"), any(), any())).thenReturn("ocr_timeout", "read");
        run();
        var saved = ArgumentCaptor.forClass(PrePublishChecks.Progress.class);
        verify(uploads).retry(eq(claim), anyInt(), saved.capture());
        when(uploads.payload(claim)).thenReturn(new MediaUploads.Payload(input, Set.of(), saved.getValue()));
        var stricter = new BetaModerationSettings(true, BetaModerationSettings.InsultScope.DISCOVER, Map.of("suggestive", 75));
        when(rules.photoPolicy(true)).thenReturn(new ModerationTextRules.PhotoPolicy(2, stricter, text -> false));
        run();
        verify(images, times(2)).observeBytes(any());
        verify(uploads).terminal(claim, StatusEnum.FAILED, "PHOTO_FLAGGED");
        unpublished();
    }

    @Test void missingProviderPreventsStartup() {
        when(visual.configuredForPublication()).thenReturn(false);
        assertThatIllegalStateException().isThrownBy(this::run);
    }
}
