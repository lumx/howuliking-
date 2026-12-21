package app.howuliking.media;

import java.util.List;
import app.howuliking.BetaTelemetry;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import io.micrometer.prometheusmetrics.PrometheusConfig;
import io.micrometer.prometheusmetrics.PrometheusMeterRegistry;
import io.opentelemetry.api.OpenTelemetry;
import io.opentelemetry.context.Context;
import io.opentelemetry.context.ContextKey;
import org.junit.jupiter.api.Test;
import org.springframework.context.annotation.AnnotationConfigApplicationContext;
import org.springframework.jdbc.core.simple.JdbcClient;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.*;

class PhotoChecksTelemetryTest {
    @Test
    void reviewFailureLogsOnlyTheFixedEventInsideTheTrace() {
        var jdbc = mock(JdbcClient.class);
        var sql = mock(JdbcClient.StatementSpec.class, RETURNS_SELF);
        when(jdbc.sql(anyString())).thenReturn(sql);
        var job = mock(ReviewEvaluator.Job.class);
        var rows = mock(JdbcClient.MappedQuerySpec.class);
        when(sql.query(any(org.springframework.jdbc.core.RowMapper.class))).thenReturn(rows);
        when(rows.optional()).thenReturn(java.util.Optional.of(job));
        var evaluator = mock(ReviewEvaluator.class);
        when(evaluator.evaluate(job)).thenThrow(new IllegalStateException("private provider detail"));
        var logger = (ch.qos.logback.classic.Logger) org.slf4j.LoggerFactory.getLogger(ReviewWorker.class);
        var captured = new ch.qos.logback.core.read.ListAppender<ch.qos.logback.classic.spi.ILoggingEvent>() {
            @Override protected void append(ch.qos.logback.classic.spi.ILoggingEvent event) {
                event.prepareForDeferredProcessing();
                super.append(event);
            }
        };
        captured.start();
        logger.addAppender(captured);
        try (var context = new AnnotationConfigApplicationContext()) {
            context.registerBean(OpenTelemetry.class, OpenTelemetry::noop);
            context.registerBean(SimpleMeterRegistry.class, () -> new SimpleMeterRegistry());
            context.registerBean(BetaTelemetry.class);
            context.refresh();
            var worker = new ReviewWorker(jdbc, null, null, evaluator, context.getBean(SimpleMeterRegistry.class),
                    context.getBean(BetaTelemetry.class), false, false, true);
            assertThat(worker.processNext()).isTrue();
            verify(sql).update();
            assertThat(captured.list).singleElement().satisfies(event -> {
                assertThat(event.getFormattedMessage()).isEqualTo("Moderation review failed");
                assertThat(event.getThrowableProxy()).isNull();
                assertThat(event.getMDCPropertyMap()).containsKeys("traceId", "spanId");
            });
        } finally {
            logger.detachAppender(captured);
            captured.stop();
        }
    }

    @Test
    void idleWorkerScrapeIncludesAllReviewMetrics() {
        var jdbc = mock(JdbcClient.class, RETURNS_DEEP_STUBS);
        when(jdbc.sql(anyString()).query(Double.class).single()).thenReturn(0.0);
        when(jdbc.sql(anyString()).query(Long.class).single()).thenReturn(0L);
        var meters = new PrometheusMeterRegistry(PrometheusConfig.DEFAULT);
        try {
            new ReviewManagement().moderationPrimary(jdbc, meters);
            var scrape = meters.scrape();
            assertThat(scrape).contains("rating_visual_inference_queued{path=\"review\"} 0",
                    "rating_moderation_exhausted 0", "rating_moderation_appeals_pending 0",
                    "rating_moderation_oldest_appeal_seconds 0", "rating_moderation_oldest_exhausted_seconds 0");
            assertThat(scrape.lines().filter(line -> line.startsWith("rating_moderation_reviews_total{"))).hasSize(4);
            assertThat(scrape.lines().filter(line -> line.startsWith("rating_photo_image_checks_total{"))).hasSize(3);
        } finally {
            meters.close();
        }
    }

    @Test
    void parallelProvidersShareTheReviewContext() {
        var key = ContextKey.<String>named("review");
        var visual = mock(VisualShadow.class);
        var bytes = new byte[0];
        when(visual.checkSingGuard("main", bytes)).thenReturn(new VisualShadow.SingGuardResult("allow", null));
        when(visual.checkOcr("main", bytes)).thenAnswer(invocation -> Context.current().get(key));
        try (var scope = Context.current().with(key, "read").makeCurrent()) {
            var result = PhotoChecks.run("main", bytes, () -> {
                assertThat(Context.current().get(key)).isEqualTo("read");
                return new ImageObservation(true, true, List.of());
            }, "unavailable", visual, null);
            assertThat(result.getOcr()).isEqualTo("read");
        }
        assertThat(Context.current().get(key)).isNull();
    }

    @Test
    void countsOnlyActualProviderCallsAndPreservesFailureAndReuseSemantics() {
        try (var context = new AnnotationConfigApplicationContext()) {
            context.registerBean(OpenTelemetry.class, OpenTelemetry::noop);
            context.registerBean(SimpleMeterRegistry.class, () -> new SimpleMeterRegistry());
            context.registerBean(BetaTelemetry.class);
            context.refresh();
            var telemetry = context.getBean(BetaTelemetry.class);
            var meters = context.getBean(SimpleMeterRegistry.class);
            var images = mock(OpenModerateClient.class);
            var bytes = new byte[0];
            var visual = mock(VisualShadow.class);
            when(visual.checkSingGuard("main", bytes)).thenReturn(new VisualShadow.SingGuardResult("allow", null));
            when(visual.checkOcr("main", bytes)).thenReturn("empty");
            when(images.observeBytes(bytes)).thenReturn(new ImageObservation(true, false, List.of()))
                    .thenThrow(new IllegalStateException("private provider detail"))
                    .thenReturn(new ImageObservation(false, true, List.of("gore")))
                    .thenReturn(new ImageObservation(true, true, List.of()));
            assertThat(PhotoChecks.observe(images, bytes, telemetry).checked()).isFalse();
            assertThat(meters.getMeters()).isEmpty();
            when(images.configured()).thenReturn(true);
            var failed = PhotoChecks.run("main", bytes, () -> PhotoChecks.observe(images, bytes, telemetry),
                    "unavailable", visual, null);
            assertThat(failed.getOpenModerate().getOutcome()).isEqualTo("unavailable");
            var flagged = PhotoChecks.run("main", bytes, () -> PhotoChecks.observe(images, bytes, telemetry),
                    "unavailable", visual, failed);
            assertThat(flagged.getOpenModerate().getOutcome()).isEqualTo("flag");
            PhotoChecks.run("main", bytes, () -> PhotoChecks.observe(images, bytes, telemetry),
                    "unavailable", visual, flagged);
            assertThat(PhotoChecks.observe(images, bytes, telemetry).safe()).isTrue();
            verify(images, times(4)).observeBytes(bytes);
            for (String outcome : List.of("allow", "flag", "unavailable")) {
                assertThat(meters.get("rating.photo.image.checks").tag("outcome", outcome).counter().count()).isEqualTo(1);
            }
            assertThat(meters.get("rating.operation").tags("operation", "photo.moderate", "outcome", "error")
                    .timer().count()).isEqualTo(1);
            assertThat(meters.get("rating.operation").tags("operation", "photo.moderate", "outcome", "success")
                    .timer().count()).isEqualTo(2);
        }
    }
}
