package app.howuliking.media;

import io.micrometer.core.instrument.MeterRegistry;
import jakarta.annotation.PreDestroy;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.dao.DataAccessException;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.stereotype.Component;
import org.springframework.transaction.event.TransactionalEventListener;

@Component
@ConditionalOnProperty(name = "rating.moderation.async", havingValue = "true")
class ReviewPublisher {
    private static final Logger log = LoggerFactory.getLogger(ReviewPublisher.class);
    private final StringRedisTemplate redis;
    private final MeterRegistry meters;
    private final ThreadPoolExecutor publisher;

    ReviewPublisher(StringRedisTemplate redis, MeterRegistry meters) {
        this.redis = redis;
        this.meters = meters;
        for (String result : java.util.List.of("published", "no_subscribers", "unavailable", "discarded"))
            meters.counter("rating.moderation.hints", "result", result);
        // Dropped hints leave durable work for the recovery poll.
        this.publisher = new ThreadPoolExecutor(0, 1, 30, TimeUnit.SECONDS, new ArrayBlockingQueue<>(32),
                Thread.ofPlatform().name("moderation-publisher").factory(),
                (task, pool) -> meters.counter("rating.moderation.hints", "result", "discarded").increment());
    }

    @TransactionalEventListener
    void committed(ReviewEvents.Ready event) {
        publisher.execute(() -> {
            try {
                Long subscribers = redis.convertAndSend(ReviewEvents.CHANNEL, event.id().toString());
                meters.counter("rating.moderation.hints", "result", subscribers != null && subscribers > 0 ? "published" : "no_subscribers").increment();
            } catch (DataAccessException unavailable) {
                meters.counter("rating.moderation.hints", "result", "unavailable").increment();
                log.debug("Redis hint unavailable; delivery remains pending");
            }
        });
    }

    @PreDestroy
    void close() { publisher.shutdownNow(); }
}
