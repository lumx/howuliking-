package app.howuliking.media;

import java.nio.charset.StandardCharsets;

import jakarta.annotation.PreDestroy;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.autoconfigure.condition.ConditionalOnExpression;
import org.springframework.context.SmartLifecycle;
import org.springframework.dao.DataAccessException;
import org.springframework.data.redis.connection.RedisConnectionFactory;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.listener.ChannelTopic;
import org.springframework.data.redis.listener.RedisMessageListenerContainer;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.transaction.event.TransactionalEventListener;

@Component
@ConditionalOnExpression("${rating.moderation.single-owner:false} && "
        + "(${rating.moderation.observe-only:false} || ${rating.moderation.pre-publish:false})")
class ModerationRuleInvalidation implements SmartLifecycle {
    private static final Logger log = LoggerFactory.getLogger(ModerationRuleInvalidation.class);
    static final String CHANNEL = "howuliking:moderation:text-rules";
    private final ModerationTextRules rules;
    private final StringRedisTemplate redis;
    private final RedisMessageListenerContainer listener = new RedisMessageListenerContainer();

    ModerationRuleInvalidation(ModerationTextRules rules, StringRedisTemplate redis, RedisConnectionFactory connections) {
        this.rules = rules;
        this.redis = redis;
        listener.setConnectionFactory(connections);
        listener.setSubscriptionExecutor(task -> Thread.ofVirtual().name("moderation-rule-subscription").start(task));
        listener.setTaskExecutor(Runnable::run);
        listener.addMessageListener((message, pattern) -> {
            byte[] body = message.getBody();
            if (body.length == 0 || body.length > 19) return;
            try {
                rules.invalidate(Long.parseLong(new String(body, StandardCharsets.US_ASCII)));
            } catch (NumberFormatException malformed) {
                log.debug("Invalid moderation rule revision received");
            }
        }, new ChannelTopic(CHANNEL));
        listener.afterPropertiesSet();
    }

    @TransactionalEventListener
    void committed(ModerationTextRules.Activated activation) {
        rules.invalidate(activation.revision());
        try {
            redis.convertAndSend(CHANNEL, Long.toString(activation.revision()));
        } catch (DataAccessException unavailable) {
            log.debug("Moderation rule invalidation will use the normal refresh interval");
        }
    }

    @Scheduled(fixedDelay = 5000)
    void reconcile() {
        if (!isRunning()) {
            try {
                start();
            } catch (RuntimeException unavailable) {
                log.debug("Moderation rule subscriber will retry");
            }
        }
    }

    @Override public boolean isAutoStartup() { return false; }
    @Override public boolean isRunning() { return listener.isRunning(); }
    @Override public void start() { listener.start(); }
    @Override public void stop() { listener.stop(); }

    @PreDestroy
    void close() throws Exception {
        listener.destroy();
    }
}
