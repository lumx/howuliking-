package app.howuliking.media;

import java.nio.charset.StandardCharsets;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;

import java.util.UUID;
import jakarta.annotation.PreDestroy;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.data.redis.connection.RedisConnectionFactory;
import org.springframework.data.redis.listener.ChannelTopic;
import org.springframework.data.redis.listener.RedisMessageListenerContainer;
import org.springframework.scheduling.annotation.Scheduled;

class ReviewListener {
    private static final Logger log = LoggerFactory.getLogger(ReviewListener.class);
    private final RedisMessageListenerContainer listener = new RedisMessageListenerContainer();
    private final ThreadPoolExecutor callbacks;

    ReviewListener(RedisConnectionFactory connections, ReviewWorker worker) {
        callbacks = new ThreadPoolExecutor(1, 1, 0, TimeUnit.SECONDS, new ArrayBlockingQueue<>(1),
                Thread.ofPlatform().name("moderation-hint").factory(), new ThreadPoolExecutor.DiscardPolicy());
        listener.setConnectionFactory(connections);
        listener.setTaskExecutor(callbacks);
        listener.setSubscriptionExecutor(command -> Thread.ofVirtual().name("moderation-subscription").start(command));
        listener.addMessageListener((message, pattern) -> {
            if (message.getBody().length != 36) return;
            try {
                UUID.fromString(new String(message.getBody(), StandardCharsets.US_ASCII));
                worker.wake();
            } catch (IllegalArgumentException malformed) {
                log.debug("Invalid moderation wake-up");
            }
        }, new ChannelTopic(ReviewEvents.CHANNEL));
        listener.afterPropertiesSet();
    }

    @Scheduled(fixedDelayString = "${MODERATION_REDIS_RECONNECT_MS:15000}")
    void reconcile() {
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
