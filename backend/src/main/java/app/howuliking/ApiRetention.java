package app.howuliking;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

@Component
class ApiRetention {
    private static final Logger log = LoggerFactory.getLogger(ApiRetention.class);
    private final JdbcClient jdbc;
    private final int supportDays;

    ApiRetention(JdbcClient jdbc, @Value("${rating.gdpr.support-case-retention-days}") int supportDays) {
        if (supportDays < 1) throw new IllegalArgumentException("GDPR support case retention must be at least one day.");
        this.jdbc = jdbc;
        this.supportDays = supportDays;
    }

    @Scheduled(fixedDelay = 600_000, initialDelay = 600_000)
    void purgeDiagnostics() {
        drain("mobile_diagnostics_batches", "account_id, id", "received_at", "<= now() - interval '14 days'", 1000);
    }

    @Scheduled(fixedDelay = 3_600_000)
    void expireAnalytics() {
        String cutoff = "<= now() - interval '89 days 23 hours'";
        try {
            drain("product_push_receipts", "dispatch_id", "prepared_at", cutoff, 1000);
        } finally {
            drain("product_events", "account_id, event_id", "occurred_at", cutoff, 1000);
        }
    }

    @Scheduled(fixedDelay = 3_600_000, initialDelay = 3_600_000)
    void purgeExpiredSessions() {
        try {
            drain("push_devices", "id", "expires_at", "<= now()", 250);
        } finally {
            drain("api_session_revocations", "account_id, session_id", "expires_at", "<= now()", 1000);
        }
    }

    @Scheduled(fixedDelay = 86_400_000L, initialDelay = 60_000L)
    void purgeExpiredReports() {
        try {
            drain("review_batches", "id", "opened_at", "< now() - interval '1 hour'", 1000);
        } finally {
            drain("reports", "id", "created_at", "<= now() - interval '90 days'", 250);
        }
    }

    @Scheduled(fixedDelay = 86_400_000L, initialDelay = 120_000L)
    void purgeClosedCases() {
        drain("gdpr_support_cases", "id", "closed_at", "<= now() - " + supportDays + " * interval '1 day'", 250);
    }

    // Only application-owned identifiers and predicates. No outer transaction: release locks and
    // commit each batch before catching up, even when another replica is draining the same table.
    private void drain(String table, String key, String time, String cutoff, int batch) {
        String sql = """
                delete from %1$s where (%2$s) in (
                    select %2$s from %1$s where %3$s %4$s
                    order by %3$s limit :batch for update skip locked
                )
                """.formatted(table, key, time, cutoff);
        try {
            while (jdbc.sql(sql).param("batch", batch).update() == batch) {
                if (Thread.currentThread().isInterrupted()) return;
            }
        } catch (RuntimeException failure) {
            log.error("API retention failed (table={}, exception={})", table, failure.getClass().getSimpleName());
            throw failure;
        }
    }
}
