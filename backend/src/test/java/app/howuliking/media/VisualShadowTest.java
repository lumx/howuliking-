package app.howuliking.media;

import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

class VisualShadowTest {
    @Test
    void acceptsOnlyCompletedPublisherLabelsThatAgreeWithTheirSafetyPrefix() {
        assertThat(VisualShadow.verdict("unsafe\n<answer> B. Graphic injury </answer>")).isEqualTo("gore");
        assertThat(VisualShadow.verdict("unsafe<answer>A. Sexual activity</answer>")).isEqualTo("sexual_activity");
        assertThat(VisualShadow.verdict("safe<answer>Safe</answer>")).isEqualTo("allow");
        assertThat(VisualShadow.verdict("unsafe<answer>Safe</answer>")).isEqualTo("incomplete");
        assertThat(VisualShadow.verdict("safe<answer>B. Graphic injury</answer>")).isEqualTo("incomplete");
        assertThat(VisualShadow.verdict("unsafe<answer>A. Sexual activity")).isEqualTo("incomplete");
    }
}
