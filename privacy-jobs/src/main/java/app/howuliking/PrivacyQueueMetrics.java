package app.howuliking;

import java.time.Clock;
import java.util.EnumMap;
import java.util.Locale;
import java.util.concurrent.atomic.AtomicLong;
import java.util.concurrent.atomic.AtomicReference;

import io.micrometer.core.instrument.Gauge;
import io.micrometer.core.instrument.MeterRegistry;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.dao.DataAccessException;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;

@Component
class PrivacyQueueMetrics {
    private static final Logger log = LoggerFactory.getLogger(PrivacyQueueMetrics.class);
    private enum Queue { ARCHIVE, REVIEW, ERASURE, EXPORT_EMAIL, ERASURE_EMAIL }
    private record Sample(long pending, double age) {}

    private final JdbcClient jdbc;
    private final Clock clock;
    private final EnumMap<Queue, AtomicReference<Sample>> samples = new EnumMap<>(Queue.class);
    private final AtomicLong archiveSnapshot = new AtomicLong();
    private final AtomicLong maintenanceSnapshot = new AtomicLong();

    PrivacyQueueMetrics(JdbcClient jdbc, Clock clock, MeterRegistry meters) {
        this.jdbc = jdbc;
        this.clock = clock;
        for (var queue : Queue.values()) {
            var sample = new AtomicReference<>(new Sample(0, 0));
            samples.put(queue, sample);
            String name = queue.name().toLowerCase(Locale.ROOT);
            Gauge.builder("rating.privacy.queue.pending", sample, value -> value.get().pending())
                    .tag("queue", name).register(meters);
            Gauge.builder("rating.privacy.queue.oldest.seconds", sample, value -> value.get().age())
                    .tag("queue", name).register(meters);
        }
        Gauge.builder("rating.privacy.snapshot.timestamp.seconds", archiveSnapshot, AtomicLong::get)
                .tag("lane", "archive").register(meters);
        Gauge.builder("rating.privacy.snapshot.timestamp.seconds", maintenanceSnapshot, AtomicLong::get)
                .tag("lane", "maintenance").register(meters);
    }

    void sampleArchive() {
        sample(archiveSnapshot, """
                select 'ARCHIVE' as queue, count(*) as pending,
                    coalesce(extract(epoch from now() - min(requested_at)), 0) as age
                from data_exports where state='QUEUED'
                """);
    }

    void sampleMaintenance() {
        sample(maintenanceSnapshot, """
                select 'REVIEW' as queue, count(*) as pending,
                    coalesce(extract(epoch from now() - min(requested_at)), 0) as age
                from data_exports where state='REVIEW' and expires_at>now()
                union all
                select 'ERASURE', count(*), coalesce(extract(epoch from now() - min(created_at)), 0)
                from account_deletions where completed_at is null
                union all
                select 'EXPORT_EMAIL', count(*), coalesce(extract(epoch from now() - min(reviewed_at)), 0)
                from data_exports where state='READY' and email_sent_at is null and email_after is not null and expires_at>now()
                union all
                select 'ERASURE_EMAIL', count(*), coalesce(extract(epoch from now() - min(completed_at)), 0)
                from account_deletions where completed_at is not null and completion_email is not null
                """);
    }

    private void sample(AtomicLong timestamp, String query) {
        try {
            jdbc.sql(query).query(rows -> {
                while (rows.next()) {
                    var queue = Queue.valueOf(rows.getString("queue"));
                    samples.get(queue).set(new Sample(rows.getLong("pending"), Math.max(0, rows.getDouble("age"))));
                }
                return true;
            });
            timestamp.set(clock.instant().getEpochSecond());
        } catch (DataAccessException failure) {
            log.warn("Privacy queue snapshot unavailable (exception={})", failure.getClass().getSimpleName());
        }
    }
}
