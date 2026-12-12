package app.howuliking.rounds;

import app.howuliking.voting.BallotService.SummaryQueued;
import java.util.concurrent.atomic.AtomicBoolean;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.transaction.event.TransactionalEventListener;

@Component
class SummaryPoller {
    private final RoundSummaries summaries;
    private final AtomicBoolean queued = new AtomicBoolean();
    private int interval = 1;
    private int skip;

    SummaryPoller(RoundSummaries summaries) {
        this.summaries = summaries;
    }

    @TransactionalEventListener
    void committed(SummaryQueued event) {
        queued.set(true);
    }

    // Only the fixed-delay task owns the counters. Skipped ticks never open a transaction.
    @Scheduled(fixedDelayString = "${rating.round-summary-poll-ms:200}",
            initialDelayString = "${rating.round-summary-poll-ms:200}")
    void poll() {
        if (queued.getAndSet(false)) {
            interval = 1;
            skip = 0;
        }
        if (skip > 0) {
            skip--;
            return;
        }
        // Poll other replicas' work even when a local wake-up never arrives.
        interval = summaries.refreshPending() ? 1 : Math.min(interval * 2, 8);
        skip = interval - 1;
    }
}
