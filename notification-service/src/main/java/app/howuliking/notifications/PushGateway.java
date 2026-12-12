package app.howuliking.notifications;

import java.time.Instant;
import java.util.List;
import java.util.Map;

interface PushGateway {
    enum Outcome { ACCEPTED, INVALID_DEVICE, REJECTED, RETRY, EXPIRED }
    record SendResult(List<Outcome> outcomes, Map<Integer, Instant> retryDeadlines, Instant cooldownUntil) {
        SendResult(List<Outcome> outcomes) {
            this(outcomes, Map.of(), null);
        }

        Instant retryAfter(int index) {
            var deadline = retryDeadlines.get(index);
            return cooldownUntil == null || deadline != null && deadline.isAfter(cooldownUntil) ? deadline : cooldownUntil;
        }
    }
    interface PreparedBatch {
        SendResult send();
    }

    PreparedBatch prepare(List<PushQueue.Delivery> jobs);
}
