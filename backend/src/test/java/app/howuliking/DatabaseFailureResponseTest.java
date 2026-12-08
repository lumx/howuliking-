package app.howuliking;

import org.junit.jupiter.api.Test;
import org.springframework.jdbc.CannotGetJdbcConnectionException;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;
import tools.jackson.databind.ObjectMapper;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

class DatabaseFailureResponseTest {
    @Test
    void databaseOutageUsesCorrelatedProblemWithoutInternalDetail() throws Exception {
        var failing = MockMvcBuilders.standaloneSetup(new FailingController())
                .setControllerAdvice(new ApiErrors()).addFilters(new RequestDiagnostics()).build();
        var result = failing.perform(get("/v1/test-unavailable")).andExpect(status().isServiceUnavailable())
                .andExpect(jsonPath("$.code").value("SERVER_ERROR")).andReturn();
        assertThat(result.getResponse().getHeader("X-Request-ID"))
                .isNotNull().isEqualTo(new ObjectMapper().readTree(result.getResponse().getContentAsString())
                        .path("requestId").asString());
        assertThat(result.getResponse().getContentAsString()).doesNotContain("internal database detail");
    }

    @RestController
    static class FailingController {
        @GetMapping("/v1/test-unavailable")
        void fail() {
            throw new CannotGetJdbcConnectionException("internal database detail");
        }
    }
}
