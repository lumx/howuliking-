package app.howuliking;

import java.io.IOException;
import java.net.URI;
import java.sql.SQLException;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.dao.DataAccessResourceFailureException;
import org.springframework.dao.TransientDataAccessException;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.HttpStatusCode;
import org.springframework.http.MediaType;
import org.springframework.http.ProblemDetail;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.transaction.CannotCreateTransactionException;
import org.springframework.transaction.TransactionSystemException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.context.request.ServletWebRequest;
import org.springframework.web.context.request.WebRequest;
import org.springframework.web.servlet.mvc.method.annotation.ResponseEntityExceptionHandler;
import tools.jackson.databind.ObjectMapper;

@RestControllerAdvice(annotations = RestController.class)
public class ApiErrors extends ResponseEntityExceptionHandler {
    private static final String[] PRIVATE_LINK_ROOTS = {"/v1/friend-links", "/v1/public/templates", "/v2/public/templates"};
    private static final Logger log = LoggerFactory.getLogger(ApiErrors.class);

    @ExceptionHandler(ApiFailure.class)
    ResponseEntity<ProblemDetail> domainFailure(ApiFailure failure, HttpServletRequest request) {
        if (failure.status().is5xxServerError()) {
            log.error("API request failed (status={}, code={})", failure.status().value(), failure.code());
        }
        return ResponseEntity.status(failure.status()).headers(failure.headers())
                .body(withRequest(problem(failure.status(), failure.code(), failure.getMessage()), request));
    }

    @ExceptionHandler(AccessDeniedException.class)
    ProblemDetail denied(HttpServletRequest request) {
        return forRequest(HttpStatus.FORBIDDEN, "ACCESS_DENIED", "This action is unavailable.", request);
    }

    @ExceptionHandler(Exception.class)
    ProblemDetail unexpectedFailure(Exception failure, HttpServletRequest request) {
        var status = failure instanceof TransientDataAccessException
                || failure instanceof DataAccessResourceFailureException
                || failure instanceof TransactionSystemException tx && disconnected(tx)
                || failure instanceof CannotCreateTransactionException
                ? HttpStatus.SERVICE_UNAVAILABLE : HttpStatus.INTERNAL_SERVER_ERROR;
        return serverFailure(status, failure, request);
    }

    private static boolean disconnected(TransactionSystemException tx) {
        // A failed rollback can mask the connection failure that triggered it.
        if (tx.getApplicationException() instanceof DataAccessResourceFailureException) return true;
        if (!(tx.getCause() instanceof SQLException sql) || sql.getSQLState() == null) return false;
        return sql.getSQLState().startsWith("08") || sql.getSQLState().equals("57P01");
    }

    static ProblemDetail serverFailure(HttpStatus status, Exception failure, HttpServletRequest request) {
        log.error("API request failed (status={}, exception={}, location={})",
                status.value(), failure.getClass().getSimpleName(), location(failure));
        return forRequest(status, "SERVER_ERROR", "Something went wrong. Try again.", request);
    }

    static ProblemDetail forRequest(HttpStatus status, String code, String message, HttpServletRequest request) {
        return withRequest(problem(status, code, message), request);
    }

    @Override
    protected ResponseEntity<Object> handleExceptionInternal(Exception failure, Object body, HttpHeaders headers,
                                                             HttpStatusCode status, WebRequest request) {
        ProblemDetail detail = switch (status.value()) {
            case 400 -> problem(status, "INVALID_INPUT", "Check the fields and try again.");
            case 413 -> problem(status, "IMAGE_TOO_LARGE", "Choose a smaller image.");
            case 415 -> problem(status, "UNSUPPORTED_FORMAT", "Check the content format.");
            default -> problem(status, "REQUEST_UNAVAILABLE", status.is5xxServerError()
                    ? "Something went wrong. Try again." : "The request could not be completed.");
        };
        if (status.is5xxServerError()) {
            log.error("API request failed (status={}, exception={}, location={})",
                    status.value(), failure.getClass().getSimpleName(), location(failure));
        }
        return super.handleExceptionInternal(failure, withRequest(detail, ((ServletWebRequest) request).getRequest()),
                headers, status, request);
    }

    static void writeProblem(ObjectMapper json, HttpServletResponse response, ProblemDetail problem) throws IOException {
        response.setStatus(problem.getStatus());
        response.setContentType(MediaType.APPLICATION_PROBLEM_JSON_VALUE);
        json.writeValue(response.getOutputStream(), problem);
    }

    private static String location(Throwable failure) {
        for (var frame : failure.getStackTrace()) {
            if (frame.getClassName().startsWith("app.howuliking.")) {
                return frame.toString();
            }
        }
        return "framework";
    }

    private static ProblemDetail problem(HttpStatusCode status, String code, String message) {
        var problem = ProblemDetail.forStatusAndDetail(status, message);
        problem.setProperty("code", code);
        return problem;
    }

    private static ProblemDetail withRequest(ProblemDetail detail, HttpServletRequest request) {
        // Never echo a link credential in a framework-generated problem instance.
        String path = request.getRequestURI().substring(request.getContextPath().length());
        for (String root : PRIVATE_LINK_ROOTS) {
            if (path.startsWith(root + "/")) {
                detail.setInstance(URI.create(root));
                break;
            }
        }
        detail.setProperty("requestId", request.getAttribute(RequestDiagnostics.ATTRIBUTE));
        return detail;
    }
}
