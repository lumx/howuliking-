package app.howuliking.media;

import java.util.List;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class MediaInferenceBenchmarkTest {
    @Test void tenMinuteOpenLoopSchedulesHaveNoDrift() {
        for (int rate : List.of(72, 120, 180)) {
            var schedule = new MediaInferenceBenchmark.Schedule(rate, 600);
            assertThat(schedule.offered()).isEqualTo(rate * 10);
            for (int minute = 0; minute < 10; minute++) {
                for (int i = 0; i < rate; i++) {
                    long due = schedule.offsetNanos(minute * rate + i);
                    assertThat(TimeUnit.NANOSECONDS.toMinutes(due)).isEqualTo(minute);
                }
            }
            assertThat(schedule.offsetNanos(schedule.offered())).isEqualTo(TimeUnit.MINUTES.toNanos(10));
        }
        assertThatThrownBy(() -> new MediaInferenceBenchmark.Schedule(72, 7)).isInstanceOf(IllegalArgumentException.class);
    }

    @Test void eachFixtureVisitsBothOcrEnginesAcrossTwoCycles() {
        for (int count : List.of(2, 3, 24)) {
            for (int i = 0; i < count; i++) {
                assertThat(MediaInferenceBenchmark.ocrSlot(i, count, 1)).isZero();
                assertThat(MediaInferenceBenchmark.ocrSlot(i, count, 2)
                        + MediaInferenceBenchmark.ocrSlot(i + count, count, 2)).isOne();
            }
        }
    }

    @Test void failedWrongAndDroppedChecksAllFailTheTrial() throws Exception {
        var wrong = new MediaInferenceBenchmark.Sample(10, true, false, "allow", 0, 10, 4, 2, 5);
        var correct = new MediaInferenceBenchmark.Sample(10, true, true, "allow", 5, 10, 4, 2, 5);
        assertThat(MediaInferenceBenchmark.report("singguard", List.of(CompletableFuture.completedFuture(correct),
                CompletableFuture.completedFuture(wrong), CompletableFuture.completedFuture(
                        MediaInferenceBenchmark.Sample.failed(5))), 4)).isEqualTo(3);
        assertThat(MediaInferenceBenchmark.report("ocr", List.of(), 1)).isEqualTo(1);
    }
}
