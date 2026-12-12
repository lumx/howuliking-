package app.howuliking.media;

import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.ObjectMapper;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.mockStatic;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoMoreInteractions;
import static org.mockito.Mockito.when;
import static org.mockito.Mockito.spy;
import static org.assertj.core.data.Offset.offset;

class VisualShadowTest {
    @Test
    void allThreeProvidersStartBeforeAnyOneFinishes() {
        var started = new CountDownLatch(3);
        var image = new byte[] {1};
        var shadow = spy(new VisualShadow(new ObjectMapper(), new SimpleMeterRegistry(), "10.1.2.3", "fixture", true));
        doAnswer(call -> {
            started.countDown();
            if (!started.await(2, TimeUnit.SECONDS)) return "ocr_failed";
            return "read";
        }).when(shadow).checkOcr("main", image);
        doAnswer(call -> {
            started.countDown();
            assertThat(started.await(2, TimeUnit.SECONDS)).isTrue();
            return new VisualShadow.SingGuardResult("allow", 0.9);
        }).when(shadow).checkSingGuard("main", image);

        var result = PhotoChecks.run("main", image, () -> {
            started.countDown();
            try {
                return new ImageObservation(true, started.await(2, TimeUnit.SECONDS), List.of());
            } catch (InterruptedException stopped) {
                throw new IllegalStateException(stopped);
            }
        }, "unavailable", shadow, null);
        assertThat(result.getOpenModerate().getOutcome()).isEqualTo("allow");
        assertThat(result.getSingGuardVerdictScore()).isEqualTo(0.9);
        assertThat(result.getOcr()).isEqualTo("read");
    }

    @Test void aGuardOutageDoesNotDiscardSuccessfulOcrOrTheImageFlag() {
        var shadow = mock(VisualShadow.class);
        var bytes = new byte[]{1};
        var json = new ObjectMapper();
        when(shadow.checkOcr("main", bytes)).thenReturn("empty");
        when(shadow.checkSingGuard("main", bytes)).thenThrow(new IllegalStateException())
                .thenReturn(new VisualShadow.SingGuardResult("allow", 0.9));
        var first = PhotoChecks.run("main", bytes, () -> new ImageObservation(false, true, List.of("gore")),
                "unavailable", shadow, null);
        assertThat(first.getSingGuard()).isEqualTo("incomplete");
        var snapshot = PhotoObservationJob.pending(true);
        snapshot.getVariants().put("main", first);
        var prior = PhotoChecks.previous(json, json.writeValueAsString(snapshot));
        var result = PhotoChecks.run("main", bytes, () -> { throw new AssertionError("Repeated OpenModerate"); },
                "unavailable", shadow, prior.get("main"));
        assertThat(result.getOpenModerate().getOutcome()).isEqualTo("flag");
        assertThat(result.getOpenModerate().getCategories()).containsExactly("gore");
        assertThat(result.getOcr()).isEqualTo("empty");
        assertThat(result.getSingGuard()).isEqualTo("allow");
        verify(shadow).checkOcr("main", bytes);
        assertThat(PhotoChecks.previous(json, json.writeValueAsString(snapshot.version(2)))).isEmpty();
    }

    @Test void aCompletedVariantDoesNotRepeatInference() {
        var shadow = mock(VisualShadow.class);
        var bytes = new byte[]{1};
        var old = PhotoObservationJob.pending(false).getVariants().get("main");
        old.getOpenModerate().outcome("allow");
        old.singGuard("allow").singGuardVerdictScore(0.94).ocr("read");
        var result = PhotoChecks.run("main", bytes, () -> { throw new AssertionError("Repeated OpenModerate"); },
                "unavailable", shadow, old);
        assertThat(result).isEqualTo(old);
        assertThat(PhotoChecks.complete(old)).isTrue();
        assertThat(PhotoChecks.complete(old.ocr("ocr_failed"))).isFalse();
        assertThat(PhotoChecks.complete(old.ocr("read").singGuard("incomplete"))).isFalse();
        assertThat(PhotoChecks.complete(old.singGuard("allow").openModerate(null))).isFalse();
        verifyNoMoreInteractions(shadow);
    }

    @Test void activeProviderGaugesReturnToZeroAfterFailure() {
        var meters = new SimpleMeterRegistry();
        var json = mock(ObjectMapper.class);
        var shadow = new VisualShadow(json, meters, "10.1.2.3", "fixture", true);
        var guard = meters.get("rating.visual.inference.active").tag("provider", "singguard").gauge();
        var ocr = meters.get("rating.visual.inference.active").tag("provider", "ocr").gauge();
        when(json.writeValueAsBytes(org.mockito.ArgumentMatchers.any())).thenAnswer(call -> {
            assertThat(guard.value()).isEqualTo(1);
            throw new IllegalStateException();
        });
        assertThat(shadow.checkSingGuard("main", new byte[]{1}).verdict()).isEqualTo("incomplete");
        assertThat(guard.value()).isZero();
        try (var client = mockStatic(ShadowModeration.PpOcr.class)) {
            client.when(() -> ShadowModeration.PpOcr.read(org.mockito.ArgumentMatchers.any(
                    java.net.http.HttpRequest.BodyPublisher.class))).thenAnswer(call -> {
                assertThat(ocr.value()).isEqualTo(1);
                return new ShadowModeration.Ocr("", "ocr_timeout");
            });
            assertThat(shadow.checkOcr("main", new byte[]{1})).isEqualTo("ocr_timeout");
        }
        assertThat(ocr.value()).isZero();
    }

    @Test void recordsOnlyValidOptionalInferenceMeasurements() {
        var meters = new SimpleMeterRegistry();
        var json = new ObjectMapper();
        var shadow = new VisualShadow(json, meters, "", "", false);
        shadow.recordTimings(json.readTree("""
                {"prompt_n":101,"cache_n":27,"predicted_n":-1,"prompt_ms":12.5,"predicted_ms":"oops"}
                """));
        assertThat(meters.get("rating.visual.shadow.tokens").tag("kind","cache_n").summary().totalAmount()).isEqualTo(27);
        assertThat(meters.get("rating.visual.shadow.inference").timer().totalTime(TimeUnit.MICROSECONDS)).isEqualTo(12500);
        assertThat(meters.find("rating.visual.shadow.tokens").tag("kind", "predicted_n").summary()).isNull();
        assertThat(meters.find("rating.visual.shadow.inference").tag("stage", "predicted_ms").timer()).isNull();
        shadow.recordTimings(json.readTree("{\"cache_n\":0,\"predicted_n\":12,\"predicted_ms\":42}"));
        for (String invalid : List.of("{}", "{\"cache_n\":-1}", "{\"cache_n\":0.5}", "{\"cache_n\":18446744073709551616}")) {
            shadow.recordTimings(json.readTree(invalid));
        }
        assertThat(meters.get("rating.visual.shadow.cache").tag("outcome", "hit").counter().count()).isEqualTo(1);
        assertThat(meters.get("rating.visual.shadow.cache").tag("outcome", "miss").counter().count()).isEqualTo(1);
        assertThat(meters.get("rating.visual.shadow.cache").tag("outcome", "unknown").counter().count()).isEqualTo(4);
        assertThat(meters.get("rating.visual.shadow.tokens").tag("kind", "cache_n").summary().count()).isEqualTo(2);
        assertThat(meters.get("rating.visual.shadow.tokens").tag("kind", "predicted_n").summary().totalAmount()).isEqualTo(12);
        assertThat(meters.get("rating.visual.shadow.inference").tag("stage", "predicted_ms").timer()
                .totalTime(TimeUnit.MILLISECONDS)).isEqualTo(42);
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
