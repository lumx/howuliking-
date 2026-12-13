package app.howuliking.media;

import java.time.Clock;
import java.time.OffsetDateTime;
import java.util.UUID;
import java.util.function.Supplier;

import app.howuliking.BetaTelemetry;
import app.howuliking.generated.model.MediaUploadStatus.StatusEnum;
import org.junit.jupiter.api.Test;

import static org.mockito.Mockito.*;

class MediaUploadJobTest {
    @Test void drainsAtMostEightLeasesWithoutClaimingTheNinth() {
        var uploads = mock(MediaUploads.class);
        var telemetry = mock(BetaTelemetry.class);
        when(telemetry.measure(eq("photo.attempt"), isNull(), isNull(), any()))
                .thenAnswer(call -> call.getArgument(3, Supplier.class).get());
        var job = new MediaUploadJob(uploads, null, null, null, null, null, null,
                null, Clock.systemUTC(), telemetry, null, null, 1, true);
        var expired = OffsetDateTime.now().minusHours(1);
        var claim = new MediaUploads.Claim(UUID.randomUUID(), UUID.randomUUID(), UUID.randomUUID(),
                null, expired, expired, 0, null, null);
        when(uploads.claim()).thenReturn(claim);
        try {
            job.drain(claim);
            verify(uploads, times(8)).terminal(claim, StatusEnum.FAILED, "PHOTO_PROCESSING_TIMEOUT");
            verify(uploads, times(7)).claim();
            verifyNoMoreInteractions(uploads);
        } finally {
            job.stop();
        }
    }
}
