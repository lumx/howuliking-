package app.howuliking;

import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.scheduling.concurrent.ThreadPoolTaskScheduler;

@Configuration(proxyBeanMethods = false)
@ConditionalOnProperty(name = {"rating.privacy-jobs.enabled", "rating.privacy-jobs.archive-enabled"}, matchIfMissing = true)
class PrivacyArchiveJobs {
    private final DataExportJobs exports;
    private final PrivacyQueueMetrics queues;
    private final BetaTelemetry telemetry;

    PrivacyArchiveJobs(DataExportJobs exports, PrivacyQueueMetrics queues, BetaTelemetry telemetry) {
        this.exports = exports;
        this.queues = queues;
        this.telemetry = telemetry;
    }

    @Bean
    ThreadPoolTaskScheduler privacyArchiveScheduler() {
        return PrivacyJobs.singleThreadScheduler("privacy-archive-");
    }

    @Scheduled(scheduler = "privacyArchiveScheduler", fixedDelayString = "${rating.data-export-build-poll-ms:60000}",
            initialDelayString = "${rating.data-export-build-poll-ms:60000}")
    void buildExport() {
        queues.sampleArchive();
        telemetry.measure("privacy.archive.poll", () -> {
            exports.buildNext();
            return null;
        });
    }

    @Scheduled(scheduler = "privacyArchiveScheduler", fixedDelay = 60_000)
    void reapTemporaryArchives() {
        exports.reapTemporaryArchives();
    }
}
