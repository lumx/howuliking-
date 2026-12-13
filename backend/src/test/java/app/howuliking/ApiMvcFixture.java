package app.howuliking;

import java.util.Map;
import java.util.UUID;

import jakarta.servlet.Filter;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.test.web.servlet.request.RequestPostProcessor;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.context.WebApplicationContext;
import tools.jackson.databind.ObjectMapper;

import static org.springframework.security.test.web.servlet.setup.SecurityMockMvcConfigurers.springSecurity;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

abstract class ApiMvcFixture {
    @Autowired WebApplicationContext context;
    @Autowired JdbcClient jdbc;
    @Autowired ObjectMapper json;
    MockMvc http;

    void configureHttp(Filter... filters) {
        http = MockMvcBuilders.webAppContextSetup(context).addFilters(filters).apply(springSecurity()).build();
    }

    ResultActions performJson(MockHttpServletRequestBuilder request, Object body) throws Exception {
        return performJson(request, json.writeValueAsString(body));
    }

    ResultActions performJson(MockHttpServletRequestBuilder request, String body) throws Exception {
        return http.perform(request.contentType(MediaType.APPLICATION_JSON).content(body));
    }

    UUID createProfile(UUID id, String username, RequestPostProcessor actor) throws Exception {
        acceptTerms(actor);
        performJson(patch("/v1/me").with(actor), Map.of("displayName", username, "username", username))
                .andExpect(status().isOk());
        return id;
    }

    void acceptTerms(RequestPostProcessor actor) throws Exception {
        performJson(put("/v1/me/terms").with(actor), Map.of("version", app.howuliking.accounts.AccountService.TERMS_VERSION)).andExpect(status().isNoContent());
    }
}
