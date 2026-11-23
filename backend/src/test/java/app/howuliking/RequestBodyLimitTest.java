package app.howuliking;

import java.io.ByteArrayInputStream;
import java.io.IOException;

import app.howuliking.generated.model.MobileDiagnosticBatch;
import org.junit.jupiter.api.Test;
import org.springframework.mock.http.MockHttpInputMessage;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class RequestBodyLimitTest {
    private final RequestBodyLimit limits = new RequestBodyLimit(new tools.jackson.databind.ObjectMapper());

    @Test
    void acceptsTheBoundaryAndEnforcesItWithOrWithoutADeclaredLength() throws IOException {
        for (Class<?> target : new Class<?>[] {MobileDiagnosticBatch.class, String.class}) {
            int limit = target == MobileDiagnosticBatch.class ? 16 * 1024 : 1024 * 1024;
            var accepted = new MockHttpInputMessage(new byte[limit]);
            assertThat(limits.beforeBodyRead(accepted, null, target, null).getBody().readAllBytes()).hasSize(limit);
            var streamed = new MockHttpInputMessage(new ByteArrayInputStream(new byte[limit + 1]));
            assertThatThrownBy(() -> limits.beforeBodyRead(streamed, null, target, null))
                    .isInstanceOfSatisfying(ApiFailure.class, problem -> assertThat(problem.status().value()).isEqualTo(413));
            var declared = new MockHttpInputMessage(new byte[0]);
            declared.getHeaders().setContentLength(limit + 1);
            assertThatThrownBy(() -> limits.beforeBodyRead(declared, null, target, null))
                    .isInstanceOfSatisfying(ApiFailure.class, problem -> assertThat(problem.status().value()).isEqualTo(413));
        }
    }
}
