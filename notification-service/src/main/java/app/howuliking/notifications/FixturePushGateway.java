package app.howuliking.notifications;

import java.util.List;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Component;
import org.springframework.util.Assert;

/** Local Compose exercises the full queue without credentials, network sends or token logging. */
@Component
@Profile("local & !prod & !dev & !subscriptions-only")
class FixturePushGateway implements PushGateway {
    private static final Logger log = LoggerFactory.getLogger("app.howuliking.notifications.fixture");
    private final long delayMs;

    FixturePushGateway(@Value("${NOTIFICATION_FIXTURE_DELAY_MS:0}") long delayMs) {
        Assert.isTrue(delayMs >= 0, "Fixture delay must be nonnegative.");
        this.delayMs = delayMs;
    }

    public PreparedBatch prepare(List<PushQueue.Delivery> jobs) {
        if (jobs.stream().anyMatch(job -> !job.token().startsWith("local-fixture-"))) {
            throw new IllegalStateException("Local sender encountered a non-fixture registration. Check the worker database and profile.");
        }
        return () -> {
            if (delayMs > 0) {
                try {
                    Thread.sleep(delayMs);
                } catch (InterruptedException interrupted) {
                    Thread.currentThread().interrupt();
                    throw new IllegalStateException("Fixture send interrupted", interrupted);
                }
            }
            var outcomes = jobs.stream().map(job -> {
                var result = outcome(job);
                if (log.isTraceEnabled()) log.trace("Fixture provider dispatch={} outcome={}", job.dispatchId(), result);
                return result;
            }).toList();
            return new SendResult(outcomes);
        };
    }

    private static Outcome outcome(PushQueue.Delivery job) {
        String token = job.token();
        if (token.startsWith("local-fixture-unregistered-")) return Outcome.INVALID_DEVICE;
        if (token.startsWith("local-fixture-reject-")) return Outcome.REJECTED;
        if (token.startsWith("local-fixture-retry-once-") && job.attempts() == 0) return Outcome.RETRY;
        return Outcome.ACCEPTED;
    }
}
