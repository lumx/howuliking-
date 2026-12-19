package app.howuliking.media;

import java.time.Clock;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.UUID;
import java.util.function.Supplier;

import app.howuliking.BetaTelemetry;
import app.howuliking.generated.model.MediaUploadStatus.StatusEnum;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.scheduling.TaskScheduler;

import static org.assertj.core.api.Assertions.assertThat;

import static org.mockito.Mockito.*;

class MediaUploadJobTest {
    @Test void nearbyWakeupsShareOneDispatchAndLaterDeadlinesArePreserved() {
        var uploads = mock(MediaUploads.class);
        var scheduler = mock(TaskScheduler.class);
        var clock = Clock.fixed(Instant.ofEpochMilli(1001), ZoneOffset.UTC);
        var job = new MediaUploadJob(uploads, null, null,
                clock, null, null, null, scheduler, 1, ModerationMode.OBSERVE);
        try {
            job.wake(new MediaUploads.Wake(150));
            job.wake(new MediaUploads.Wake(175));
            job.wake(new MediaUploads.Wake(350));
            var first = ArgumentCaptor.forClass(Runnable.class);
            verify(scheduler).schedule(first.capture(), eq(Instant.ofEpochMilli(1200)));
            verify(scheduler).schedule(any(Runnable.class), eq(Instant.ofEpochMilli(1400)));
            verifyNoMoreInteractions(scheduler);
            verifyNoInteractions(uploads);
            first.getValue().run();
            verify(uploads).claim();
            job.wake(new MediaUploads.Wake(150));
            verify(scheduler, times(2)).schedule(any(Runnable.class), eq(Instant.ofEpochMilli(1200)));
        } finally {
            job.stop();
        }
    }

    @Test void drainsAtMostEightLeasesWithoutClaimingTheNinth() {
        var uploads = mock(MediaUploads.class);
        var telemetry = mock(BetaTelemetry.class);
        when(telemetry.measure(eq("photo.attempt"), isNull(), isNull(), any()))
                .thenAnswer(call -> call.getArgument(3, Supplier.class).get());
        var job = new MediaUploadJob(uploads, null, null,
                Clock.systemUTC(), telemetry, null, null, mock(TaskScheduler.class), 1, ModerationMode.OBSERVE);
        var expired = OffsetDateTime.now().minusHours(1);
        var claim = new MediaUploads.Claim(UUID.randomUUID(), UUID.randomUUID(), UUID.randomUUID(),
                null, expired, expired, 0, null, null);
        when(uploads.claim()).thenReturn(claim);
        try {
            assertThat(job.drain(claim)).isTrue();
            verify(uploads, times(8)).terminal(claim, StatusEnum.FAILED, "PHOTO_PROCESSING_TIMEOUT");
            verify(uploads, times(7)).claim();
            verifyNoMoreInteractions(uploads);
        } finally {
            job.stop();
        }
    }
}
