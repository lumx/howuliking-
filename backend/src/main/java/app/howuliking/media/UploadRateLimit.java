package app.howuliking.media;

import java.sql.PreparedStatement;
import java.time.Duration;
import java.util.UUID;
import javax.sql.DataSource;

import app.howuliking.ApiFailure;
import io.github.bucket4j.BucketConfiguration;
import io.github.bucket4j.distributed.ExpirationAfterWriteStrategy;
import io.github.bucket4j.postgresql.Bucket4jPostgreSQL;
import io.github.bucket4j.postgresql.PostgreSQLSelectForUpdateBasedProxyManager;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

@Component
class UploadRateLimit {
    private static final int UPLOADS_PER_MINUTE = 10;

    private final PostgreSQLSelectForUpdateBasedProxyManager<UUID> buckets;
    private final BucketConfiguration limit;

    UploadRateLimit(DataSource dataSource) {
        buckets = Bucket4jPostgreSQL.selectForUpdateBasedBuilder(dataSource)
                .<UUID>primaryKeyMapper(PreparedStatement::setObject)
                .table("media_upload_buckets")
                .expirationAfterWrite(ExpirationAfterWriteStrategy.basedOnTimeForRefillingBucketUpToMax(Duration.ofMinutes(1)))
                .build();
        limit = BucketConfiguration.builder()
                .addLimit(bandwidth -> bandwidth.capacity(UPLOADS_PER_MINUTE)
                        .refillIntervally(UPLOADS_PER_MINUTE, Duration.ofMinutes(1)))
                .build();
    }

    void consume(UUID accountId) {
        var probe = buckets.getProxy(accountId, () -> limit).tryConsumeAndReturnRemaining(1);
        if (!probe.isConsumed()) {
            var headers = new HttpHeaders();
            long retryAfter = Math.max(1, Math.ceilDiv(probe.getNanosToWaitForRefill(), 1_000_000_000L));
            headers.set(HttpHeaders.RETRY_AFTER, Long.toString(retryAfter));
            throw new ApiFailure(HttpStatus.TOO_MANY_REQUESTS, "MEDIA_UPLOAD_RATE_LIMIT",
                    "Wait a moment before uploading another photo.", headers);
        }
    }

    @Scheduled(fixedDelay = 60_000, initialDelay = 60_000)
    void removeExpiredBuckets() {
        buckets.removeExpired(1_000);
    }
}
