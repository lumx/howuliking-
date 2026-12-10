package app.howuliking.activity;

import app.howuliking.events.NotificationEvent;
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
@ConditionalOnProperty(name = "rating.push-enabled", havingValue = "true")
public class NotificationPublisher {
    private static final Logger log = LoggerFactory.getLogger(NotificationPublisher.class);
    private final StringRedisTemplate redis;
    private final MeterRegistry meters;
    private final ThreadPoolExecutor publisher;

    NotificationPublisher(StringRedisTemplate redis, MeterRegistry meters) {
        this.redis = redis;
        this.meters = meters;
        for (String result : java.util.List.of("published", "no_subscribers", "unavailable", "discarded"))
            meters.counter("push.hints", "result", result);
        // Dropped hints leave durable work for the recovery poll.
        this.publisher = new ThreadPoolExecutor(0, 1, 30, TimeUnit.SECONDS, new ArrayBlockingQueue<>(32),
                Thread.ofPlatform().name("notification-publisher").factory(),
                (task, pool) -> meters.counter("push.hints", "result", "discarded").increment());
    }

    @TransactionalEventListener
    void committed(NotificationEvent event) {
        publisher.execute(() -> {
            try {
                Long subscribers = redis.convertAndSend(NotificationEvent.CHANNEL, event.encode());
                meters.counter("push.hints", "result", subscribers != null && subscribers > 0 ? "published" : "no_subscribers").increment();
            } catch (DataAccessException unavailable) {
                meters.counter("push.hints", "result", "unavailable").increment();
                log.debug("Redis hint unavailable; delivery remains pending");
            }
        });
    }

    @PreDestroy
    void close() { publisher.shutdownNow(); }
}
