package app.howuliking.rounds;

import app.howuliking.voting.BallotService.SummaryQueued;
import app.howuliking.IdlePoll;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.transaction.event.TransactionalEventListener;

@Component
class SummaryPoller {
    private final RoundSummaries summaries;
    private final IdlePoll idle = new IdlePoll();

    SummaryPoller(RoundSummaries summaries) {
        this.summaries = summaries;
    }

    @TransactionalEventListener
    void committed(SummaryQueued event) {
        idle.wake();
    }

    @Scheduled(fixedDelayString = "${rating.round-summary-poll-ms:200}",
            initialDelayString = "${rating.round-summary-poll-ms:200}")
    void poll() {
        idle.tick(summaries::refreshPending);
    }
}
