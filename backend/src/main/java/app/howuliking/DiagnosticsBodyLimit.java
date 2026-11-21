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
class DiagnosticsBodyLimit extends RequestBodyAdviceAdapter {
    private static final int MAX_BYTES = 16 * 1024;

    @Override
    public boolean supports(MethodParameter parameter, Type target, Class<? extends HttpMessageConverter<?>> converter) {
        return target == MobileDiagnosticBatch.class;
    }

    @Override
    public HttpInputMessage beforeBodyRead(HttpInputMessage request, MethodParameter parameter, Type target,
                                          Class<? extends HttpMessageConverter<?>> converter) throws IOException {
        if (request.getHeaders().getContentLength() > MAX_BYTES) throw tooLarge();
        byte[] body = request.getBody().readNBytes(MAX_BYTES + 1);
        if (body.length > MAX_BYTES) throw tooLarge();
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

    private static ApiFailure tooLarge() {
        return new ApiFailure(HttpStatus.CONTENT_TOO_LARGE, "DIAGNOSTICS_TOO_LARGE", "Diagnostics limit reached.");
    }
}
