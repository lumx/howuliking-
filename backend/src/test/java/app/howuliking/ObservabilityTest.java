package app.howuliking;

import io.opentelemetry.api.trace.StatusCode;
import io.opentelemetry.sdk.trace.ReadableSpan;
import io.opentelemetry.sdk.trace.SdkTracerProvider;
import io.opentelemetry.sdk.trace.export.SimpleSpanProcessor;
import io.opentelemetry.sdk.trace.export.SpanExporter;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.dao.DataAccessResourceFailureException;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;

@ExtendWith(OutputCaptureExtension.class)
class ObservabilityTest {
    @Test
    void admissionRefusalMarksTraceWithoutLoggingEachRetry(CapturedOutput output) throws Exception {
        var processor = SimpleSpanProcessor.create(SpanExporter.composite());
        try (var provider = SdkTracerProvider.builder().addSpanProcessor(processor).build()) {
            var span = provider.get("test").spanBuilder("request").startSpan();
            try (var scope = span.makeCurrent()) {
                var request = new MockHttpServletRequest("GET", "/v2/me");
                var response = new MockHttpServletResponse();
                new RequestDiagnostics().doFilter(request, response, (req, res) -> {
                    req.setAttribute(ApiAdmissionFilter.REJECTED, true);
                    response.setStatus(503);
                });
            } finally {
                span.end();
            }
            assertThat(((ReadableSpan) span).toSpanData().getStatus().getStatusCode()).isEqualTo(StatusCode.ERROR);
            assertThat(output.getAll()).doesNotContain("API request completed");
        }
    }

    @Test
    void retentionReportsOnlyTheTableAndExceptionClass(CapturedOutput output) {
        var jdbc = mock(JdbcClient.class);
        var failure = new DataAccessResourceFailureException("private database detail");
        when(jdbc.sql(anyString())).thenThrow(failure);
        assertThatThrownBy(new ApiRetention(jdbc, 30)::purgeClosedCases).isSameAs(failure);
        assertThat(output.getAll()).contains("API retention failed (table=gdpr_support_cases, exception=DataAccessResourceFailureException)")
                .doesNotContain("private database detail");
    }
}
