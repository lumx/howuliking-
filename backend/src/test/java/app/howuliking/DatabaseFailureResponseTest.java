package app.howuliking;

import java.sql.SQLException;
import java.util.stream.Stream;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.MethodSource;
import org.springframework.dao.DataAccessResourceFailureException;
import org.springframework.jdbc.CannotGetJdbcConnectionException;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.transaction.TransactionSystemException;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;
import tools.jackson.databind.ObjectMapper;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

class DatabaseFailureResponseTest {
    static Stream<RuntimeException> outages() {
        var disconnected = new DataAccessResourceFailureException("internal database detail");
        var rollback = new TransactionSystemException("rollback", new SQLException("closed"));
        rollback.initApplicationException(disconnected);
        return Stream.of(new CannotGetJdbcConnectionException("internal database detail"), disconnected,
                rollback, new TransactionSystemException("commit", new SQLException("internal database detail", "08006")),
                new TransactionSystemException("commit", new SQLException("internal database detail", "57P01")));
    }

    @ParameterizedTest
    @MethodSource("outages")
    void databaseOutageUsesCorrelatedProblemWithoutInternalDetail(RuntimeException failure) throws Exception {
        var failing = MockMvcBuilders.standaloneSetup(new FailingController(failure))
                .setControllerAdvice(new ApiErrors()).addFilters(new RequestDiagnostics()).build();
        var result = failing.perform(get("/v1/test-unavailable")).andExpect(status().isServiceUnavailable())
                .andExpect(header().doesNotExist("Retry-After"))
                .andExpect(jsonPath("$.code").value("SERVER_ERROR")).andReturn();
        assertThat(result.getResponse().getHeader("X-Request-ID"))
                .isNotNull().isEqualTo(new ObjectMapper().readTree(result.getResponse().getContentAsString())
                        .path("requestId").asString());
        assertThat(result.getResponse().getContentAsString()).doesNotContain("internal database detail");
    }

    @Test
    void unrelatedTransactionFailuresRemainInternalErrors() throws Exception {
        var failure = new TransactionSystemException("commit", new SQLException("constraint", "23505"));
        MockMvcBuilders.standaloneSetup(new FailingController(failure)).setControllerAdvice(new ApiErrors()).build()
                .perform(get("/v1/test-unavailable")).andExpect(status().isInternalServerError());
    }

    @RestController
    record FailingController(RuntimeException failure) {
        @GetMapping("/v1/test-unavailable")
        void fail() {
            throw failure;
        }
    }
}
