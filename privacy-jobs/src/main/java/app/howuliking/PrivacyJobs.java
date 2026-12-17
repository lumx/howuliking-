package app.howuliking;

import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.scheduling.concurrent.ThreadPoolTaskScheduler;

@Configuration(proxyBeanMethods = false)
@ConditionalOnProperty(name = {"rating.privacy-jobs.enabled", "rating.privacy-jobs.maintenance-enabled"}, matchIfMissing = true)
class PrivacyJobs {
    private final DataExportJobs exports;
    private final AccountErasureJobs erasures;
    private final PrivacyQueueMetrics queues;
    private final BetaTelemetry telemetry;

    PrivacyJobs(DataExportJobs exports, AccountErasureJobs erasures, PrivacyQueueMetrics queues, BetaTelemetry telemetry) {
        this.exports = exports;
        this.erasures = erasures;
        this.queues = queues;
        this.telemetry = telemetry;
    }

    @Bean
    ThreadPoolTaskScheduler privacyJobScheduler(IdentityAdmin identityAdmin) {
        if (!identityAdmin.configured()) {
            throw new IllegalStateException("Privacy maintenance requires RATING_AUTH_ADMIN_URL for identity erasure.");
        }
        return singleThreadScheduler("privacy-maintenance-");
    }

    static ThreadPoolTaskScheduler singleThreadScheduler(String prefix) {
        var scheduler = new ThreadPoolTaskScheduler();
        scheduler.setPoolSize(1);
        scheduler.setThreadNamePrefix(prefix);
        scheduler.setThreadPriority(Thread.MIN_PRIORITY);
        scheduler.setWaitForTasksToCompleteOnShutdown(true);
        scheduler.setAwaitTerminationSeconds(240);
        return scheduler;
    }

    @Scheduled(scheduler = "privacyJobScheduler", fixedDelayString = "${rating.data-export-poll-ms:15000}",
            initialDelayString = "${rating.data-export-poll-ms:15000}")
    void serviceExports() {
        telemetry.measure("privacy.export.maintenance", () -> {
            exports.sendNextEmail();
            exports.cleanExpired();
            return null;
        });
    }

    @Scheduled(scheduler = "privacyJobScheduler", fixedDelayString = "${rating.account-erasure-poll-ms:30000}",
            initialDelayString = "${rating.account-erasure-poll-ms:30000}")
    void eraseAccounts() {
        telemetry.measure("privacy.erasure.poll", () -> {
            erasures.finishDeletion();
            erasures.sendCompletionEmail();
            return null;
        });
    }

    @Scheduled(scheduler = "privacyJobScheduler", fixedDelay = 60_000)
    void maintainQueues() {
        queues.sampleMaintenance();
        erasures.purgeDeletedUploadReceipts();
        erasures.purgeExpiredFriendLinks();
    }
}
