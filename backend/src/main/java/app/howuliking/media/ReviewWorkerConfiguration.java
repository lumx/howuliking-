package app.howuliking.media;

import app.howuliking.BetaTelemetry;
import app.howuliking.activity.ActivityWriter;
import app.howuliking.activity.NotificationPublisher;
import app.howuliking.OutboundTimeouts;
import org.springframework.boot.autoconfigure.EnableAutoConfiguration;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Import;
import org.springframework.scheduling.annotation.EnableScheduling;

/** Explicit imports keep API controllers and publication schedulers out of the worker. */
@EnableAutoConfiguration
@EnableScheduling
@EnableConfigurationProperties(OutboundTimeouts.class)
@Import({ActivityWriter.class, NotificationPublisher.class, ReviewWorker.class, ReviewEvaluator.class, ReviewListener.class, ReviewManagement.class, MediaStorageConfiguration.class,
        BetaTelemetry.class, OpenModerateClient.class, VisualShadow.class, ShadowTextClient.class, ModerationTextRules.class})
@org.springframework.context.annotation.Profile("moderation-worker")
public class ReviewWorkerConfiguration {}
