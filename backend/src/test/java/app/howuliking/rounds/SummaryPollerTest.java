package app.howuliking.rounds;

import app.howuliking.voting.BallotService.SummaryQueued;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.*;

class SummaryPollerTest {
    private final RoundSummaries summaries = mock(RoundSummaries.class);
    private final SummaryPoller poller = new SummaryPoller(summaries);

    @Test
    void idleChecksAreBoundedAndRemoteWorkRestoresFastPolling() {
        when(summaries.refreshPending()).thenReturn(false, false, false, false, true, true);
        for (int tick = 1; tick <= 22; tick++) poller.poll();
        verify(summaries, times(4)).refreshPending(); // ticks 1, 3, 7 and 15
        poller.poll();
        poller.poll();
        verify(summaries, times(6)).refreshPending();
    }

    @Test
    void commitDuringAnEmptyCheckWakesTheVeryNextTick() {
        when(summaries.refreshPending()).thenAnswer(call -> {
            poller.committed(new SummaryQueued());
            return false;
        });
        poller.poll();
        poller.poll();
        verify(summaries, times(2)).refreshPending();
    }

    @Test
    void failureRetriesAtNextTick() {
        when(summaries.refreshPending()).thenThrow(new IllegalStateException()).thenReturn(true);
        assertThatThrownBy(poller::poll).isInstanceOf(IllegalStateException.class);
        poller.poll();
        verify(summaries, times(2)).refreshPending();
    }
}
