package app.howuliking;

import jakarta.validation.constraints.Positive;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.validation.annotation.Validated;

/** Per-call limits for external services. All values are in milliseconds. */
@Validated
@ConfigurationProperties("rating.outbound")
public record OutboundTimeouts(
        @Positive int storageCallMs,
        @Positive int moderationConnectMs,
        @Positive int moderationReadMs,
        @Positive int authAdminConnectMs,
        @Positive int authAdminReadMs) {}
