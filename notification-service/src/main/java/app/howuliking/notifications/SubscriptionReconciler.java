package app.howuliking.notifications;

import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

@Component
record SubscriptionReconciler(SubscriptionCache cache, PushTelemetry telemetry) {
    @Scheduled(fixedDelayString = "${NOTIFICATION_POLL_MS:15000}")
    void reconcile() {
        try {
            cache.refreshChanged();
        } catch (RuntimeException failure) {
            telemetry.failure("subscriptions", failure);
        }
    }
}
