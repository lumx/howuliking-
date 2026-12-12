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
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Component;

@Component
@Profile("!subscriptions-only")
class NotificationListener {
    private static final Logger log = LoggerFactory.getLogger(NotificationListener.class);
    private final RedisMessageListenerContainer listener = new RedisMessageListenerContainer();
    private final ThreadPoolExecutor callbacks;
    private final RedisConnectionFactory connections;
    private final DispatchWorker worker;

    NotificationListener(RedisConnectionFactory connections, DispatchWorker worker, PushTelemetry telemetry) {
        this.connections = connections;
        this.worker = worker;
        callbacks = new ThreadPoolExecutor(1, 1, 0, TimeUnit.SECONDS, new ArrayBlockingQueue<>(1),
                Thread.ofPlatform().name("notification-hint").factory(), (task, executor) -> {
                    if (!executor.isShutdown()) {
                        telemetry.wakeup("hint", "coalesced");
                        worker.requestRescan();
                    }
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
        if (!listener.isRunning()) {
            try { listener.start(); }
            catch (RuntimeException unavailable) { log.debug("Redis subscriber will retry"); }
        }
    }

    @Scheduled(fixedDelayString = "${NOTIFICATION_OUTAGE_POLL_MS:2000}")
    void checkSubscription() {
        // A paused Redis can leave the subscription locally marked as listening.
        if (listener.isListening()) {
            try (var connection = connections.getConnection()) {
                if ("PONG".equals(connection.ping())) return;
            } catch (RuntimeException unavailable) {
                log.debug("Redis unavailable, requesting push recovery");
            }
        }
        worker.requestRescan();
    }

    @PreDestroy
    void close() throws Exception {
        listener.destroy();
        callbacks.shutdownNow();
    }
}
