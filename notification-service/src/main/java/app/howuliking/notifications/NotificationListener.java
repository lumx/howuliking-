package app.howuliking.notifications;

import java.nio.charset.StandardCharsets;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;

import app.howuliking.events.NotificationEvent;
import jakarta.annotation.PreDestroy;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.data.redis.connection.RedisConnectionFactory;
import org.springframework.data.redis.listener.ChannelTopic;
import org.springframework.data.redis.listener.RedisMessageListenerContainer;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

@Component
class NotificationListener {
    private static final Logger log = LoggerFactory.getLogger(NotificationListener.class);
    private final RedisMessageListenerContainer listener = new RedisMessageListenerContainer();
    private final ThreadPoolExecutor callbacks;
    private final SubscriptionCache cache;
    private final PushTelemetry telemetry;

    NotificationListener(RedisConnectionFactory connections, DispatchWorker worker, SubscriptionCache cache, PushTelemetry telemetry) {
        this.telemetry = telemetry;
        this.cache = cache;
        callbacks = new ThreadPoolExecutor(1, 1, 0, TimeUnit.SECONDS, new ArrayBlockingQueue<>(1),
                Thread.ofPlatform().name("notification-hint").factory(), (task, executor) -> {
                    if (!executor.isShutdown()) telemetry.wakeup("hint", "coalesced");
                });
        listener.setConnectionFactory(connections);
        listener.setTaskExecutor(callbacks);
        listener.setSubscriptionExecutor(command -> Thread.ofVirtual().name("notification-subscription").start(command));
        listener.addMessageListener((message, pattern) -> {
            if (message.getBody().length != 36) return;
            try {
                worker.wake(NotificationEvent.decode(new String(message.getBody(), StandardCharsets.US_ASCII)).batchId());
            } catch (IllegalArgumentException malformed) {
                log.debug("Invalid notification wake-up");
            }
        }, new ChannelTopic(NotificationEvent.CHANNEL));
        listener.afterPropertiesSet();
    }

    @Scheduled(fixedDelayString = "${NOTIFICATION_POLL_MS:15000}")
    void reconcile() {
        try {
            cache.refreshChanged();
        } catch (RuntimeException failure) {
            telemetry.failure("subscriptions", failure);
        }
        if (!listener.isRunning()) {
            try { listener.start(); }
            catch (RuntimeException unavailable) { log.debug("Redis subscriber will retry"); }
        }
    }

    @PreDestroy
    void close() throws Exception {
        listener.destroy();
        callbacks.shutdownNow();
    }
}
