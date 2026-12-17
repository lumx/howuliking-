package app.howuliking;

import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;

class PrivacySchedulerTest {
    private final ApplicationContextRunner context = new ApplicationContextRunner()
            .withUserConfiguration(PrivacyJobs.class, PrivacyArchiveJobs.class)
            .withBean(DataExportJobs.class, () -> mock(DataExportJobs.class))
            .withBean(AccountErasureJobs.class, () -> mock(AccountErasureJobs.class))
            .withBean(PrivacyQueueMetrics.class, () -> mock(PrivacyQueueMetrics.class))
            .withBean(BetaTelemetry.class, () -> mock(BetaTelemetry.class))
            .withBean(IdentityAdmin.class, () -> new IdentityAdmin("", "", new OutboundTimeouts(1000, 1000, 1000, 1000, 1000)));

    @Test
    void maintenanceRequiresIdentityDeletionButArchiveOnlyWorkersRemainIsolated() {
        context.run(result -> {
            assertThat(result).hasFailed();
            assertThat(result.getStartupFailure()).hasRootCauseMessage(
                    "Privacy maintenance requires RATING_AUTH_ADMIN_URL for identity erasure.");
        });
        context.withPropertyValues("rating.privacy-jobs.maintenance-enabled=false").run(result ->
                assertThat(result).hasNotFailed().hasBean("privacyArchiveScheduler").doesNotHaveBean("privacyJobScheduler"));
    }
}
