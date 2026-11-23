package app.howuliking;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.lang.reflect.Type;
import java.util.Set;

import app.howuliking.generated.model.MobileDiagnosticBatch;
import app.howuliking.generated.model.ProductEvent;
import org.springframework.core.MethodParameter;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpInputMessage;
import org.springframework.http.HttpStatus;
import org.springframework.http.converter.HttpMessageConverter;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.servlet.mvc.method.annotation.RequestBodyAdviceAdapter;
import tools.jackson.databind.ObjectMapper;

@RestControllerAdvice
class RequestBodyLimit extends RequestBodyAdviceAdapter {
    private static final int DIAGNOSTIC_BYTES = 16 * 1024;
    private static final int API_BYTES = 1024 * 1024;

    private static final Set<String> PRODUCT_FIELDS = Set.of("id", "revision", "occurredAt", "name", "platform", "build", "roundId", "visitId", "dispatchId", "notificationKind", "destinationId");
    private final ObjectMapper json;

    RequestBodyLimit(ObjectMapper json) {
        this.json = json;
    }

    @Override
    public boolean supports(MethodParameter parameter, Type target, Class<? extends HttpMessageConverter<?>> converter) {
        return true;
    }

    @Override
    public HttpInputMessage beforeBodyRead(HttpInputMessage request, MethodParameter parameter, Type target,
                                          Class<? extends HttpMessageConverter<?>> converter) throws IOException {
        boolean diagnostic = target == MobileDiagnosticBatch.class;
        int limit = target == ProductEvent.class ? 1024 : diagnostic ? DIAGNOSTIC_BYTES : API_BYTES;
        if (request.getHeaders().getContentLength() > limit) throw tooLarge(diagnostic);
        byte[] body = request.getBody().readNBytes(limit + 1);
        if (body.length > limit) throw tooLarge(diagnostic);
        if (target == ProductEvent.class) {
            try {
                var event = json.readTree(body);
                if (event == null || !event.isObject() || !PRODUCT_FIELDS.containsAll(event.propertyNames())) throw invalidProductEvent();
            } catch (tools.jackson.core.JacksonException invalid) {
                throw invalidProductEvent();
            }
        }
        return new HttpInputMessage() {
            @Override
            public InputStream getBody() {
                return new ByteArrayInputStream(body);
            }

            @Override
            public HttpHeaders getHeaders() {
                return request.getHeaders();
            }
        };
    }

    private static ApiFailure invalidProductEvent() {
        return new ApiFailure(HttpStatus.BAD_REQUEST, "INVALID_INPUT", "Invalid analytics event.");
    }

    private static ApiFailure tooLarge(boolean diagnostic) {
        if (!diagnostic) return new ApiFailure(HttpStatus.CONTENT_TOO_LARGE, "REQUEST_TOO_LARGE", "Request exceeds the size limit.");
        return new ApiFailure(HttpStatus.CONTENT_TOO_LARGE, "DIAGNOSTICS_TOO_LARGE", "Diagnostics limit reached.");
    }
}
