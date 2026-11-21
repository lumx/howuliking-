package app.howuliking;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.lang.reflect.Type;

import app.howuliking.generated.model.MobileDiagnosticBatch;
import org.springframework.core.MethodParameter;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpInputMessage;
import org.springframework.http.HttpStatus;
import org.springframework.http.converter.HttpMessageConverter;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.servlet.mvc.method.annotation.RequestBodyAdviceAdapter;

@RestControllerAdvice
class RequestBodyLimit extends RequestBodyAdviceAdapter {
    private static final int DIAGNOSTIC_BYTES = 16 * 1024;
    private static final int API_BYTES = 1024 * 1024;

    @Override
    public boolean supports(MethodParameter parameter, Type target, Class<? extends HttpMessageConverter<?>> converter) {
        return true;
    }

    @Override
    public HttpInputMessage beforeBodyRead(HttpInputMessage request, MethodParameter parameter, Type target,
                                          Class<? extends HttpMessageConverter<?>> converter) throws IOException {
        boolean diagnostic = target == MobileDiagnosticBatch.class;
        int limit = diagnostic ? DIAGNOSTIC_BYTES : API_BYTES;
        if (request.getHeaders().getContentLength() > limit) throw tooLarge(diagnostic);
        byte[] body = request.getBody().readNBytes(limit + 1);
        if (body.length > limit) throw tooLarge(diagnostic);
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

    private static ApiFailure tooLarge(boolean diagnostic) {
        if (!diagnostic) return new ApiFailure(HttpStatus.CONTENT_TOO_LARGE, "REQUEST_TOO_LARGE", "Request exceeds the size limit.");
        return new ApiFailure(HttpStatus.CONTENT_TOO_LARGE, "DIAGNOSTICS_TOO_LARGE", "Diagnostics limit reached.");
    }
}
