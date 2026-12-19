package app.howuliking.media;

import org.junit.jupiter.api.Test;
import org.springframework.mock.env.MockEnvironment;

import static app.howuliking.media.ModerationMode.*;
import static org.assertj.core.api.Assertions.assertThat;

class ModerationModeTest {
    @Test void eachProfileHasOneOwnerForImageAndTextChecks() {
        var env = new MockEnvironment();
        assertThat(from(env)).isEqualTo(SYNCHRONOUS);
        env.setProperty("rating.moderation.pre-publish", "true");
        assertThat(from(env)).isEqualTo(PRE_PUBLISH);
        env.setProperty("rating.moderation.pre-publish", "false");
        env.setProperty("rating.moderation.observe-only", "true");
        assertThat(from(env)).isEqualTo(OBSERVE);
        env.setProperty("rating.moderation.async", "true");
        assertThat(from(env)).isEqualTo(ASYNC);
        env.setProperty("rating.moderation.observe-only", "false");
        assertThat(from(env)).isEqualTo(ASYNC);
        assertThat(values()).filteredOn(ModerationMode::deferred).containsExactlyInAnyOrder(OBSERVE, ASYNC);
        assertThat(values()).filteredOn(ModerationMode::recordsText).containsExactlyInAnyOrder(PRE_PUBLISH, OBSERVE);
    }
}
