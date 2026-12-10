package app.howuliking;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

@Component
class GdprSupportCaseRetention {
    private final JdbcClient jdbc;
    private final int days;

    GdprSupportCaseRetention(JdbcClient jdbc, @Value("${rating.gdpr.support-case-retention-days}") int days) {
        if (days < 1) throw new IllegalArgumentException("GDPR support case retention must be at least one day.");
        this.jdbc = jdbc;
        this.days = days;
    }

    @Scheduled(fixedDelay = 86_400_000L, initialDelay = 120_000L)
    void purgeClosedCases() {
        jdbc.sql("""
                with due as (
                    select id from gdpr_support_cases
                    where closed_at<=now()-:days * interval '1 day'
                    order by closed_at, id limit 250 for update skip locked
                )
                delete from gdpr_support_cases c using due where c.id=due.id
                """).param("days", days).update();
    }
}
