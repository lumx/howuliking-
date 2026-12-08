package app.howuliking.media;

import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.ObjectMapper;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.spy;
import static org.assertj.core.data.Offset.offset;

class VisualShadowTest {
    @Test
    void startsOcrAndSingGuardBeforeWaitingForBothResults() {
        var ocrStarted = new CountDownLatch(1);
        var singGuardStarted = new CountDownLatch(1);
        var image = new byte[] {1};
        var gate = new ImageObservation(true, true, List.of());
        var shadow = spy(new VisualShadow(new ObjectMapper(), new SimpleMeterRegistry(), "10.1.2.3", "fixture", true));
        doAnswer(call -> {
            ocrStarted.countDown();
            assertThat(singGuardStarted.await(2, TimeUnit.SECONDS)).isTrue();
            return "read";
        }).when(shadow).checkOcr("main", image);
        doAnswer(call -> {
            singGuardStarted.countDown();
            assertThat(ocrStarted.await(2, TimeUnit.SECONDS)).isTrue();
            return new VisualShadow.SingGuardResult("allow", 0.9);
        }).when(shadow).checkSingGuard("main", image, gate);

        assertThat(shadow.check("main", image, gate))
                .isEqualTo(new VisualShadow.Result(new VisualShadow.SingGuardResult("allow", 0.9), "read"));
    }

    @Test
    void scoresTheEmittedSafetyTokenOnlyForACompleteVerdict() {
        var json = new ObjectMapper();
        String response = """
                {"finish_reason":"stop","message":{"content":"unsafe<answer>B. Graphic injury</answer>"},
                 "logprobs":{"content":[{"token":" "},{"token":"unsafe","logprob":-0.22314355131420976}]}}
                """;
        var scored = VisualShadow.singGuardResult(json.readTree(response));
        assertThat(scored.verdict()).isEqualTo("gore");
        assertThat(scored.score()).isCloseTo(0.8, offset(1e-12));
        assertThat(VisualShadow.singGuardResult(json.readTree(response.replace("stop", "length"))))
                .isEqualTo(new VisualShadow.SingGuardResult("incomplete", null));
        assertThat(VisualShadow.singGuardResult(json.readTree(response.replace("\"token\":\"unsafe\"", "\"token\":\"un\""))))
                .isEqualTo(new VisualShadow.SingGuardResult("gore", null));
        assertThat(VisualShadow.singGuardResult(json.readTree(response.replace("-0.22314355131420976", "0.2"))))
                .isEqualTo(new VisualShadow.SingGuardResult("gore", null));
    }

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
