package app.howuliking.media;

import java.net.InetSocketAddress;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicReference;

import app.howuliking.BetaTestImages;
import app.howuliking.media.ContentScreeningService.TextSurface;
import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.scheduling.TaskScheduler;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.postgresql.PostgreSQLContainer;
import tools.jackson.databind.ObjectMapper;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

@Testcontainers
@ActiveProfiles("local")
@SpringBootTest(properties = {
        "rating.moderation-shadow.enabled=false",
        "rating.moderation-enforcement.enabled=true",
        "logging.file.name="
})
class PublicationModerationEnforcementTest {
    @Container static final PostgreSQLContainer postgres = BetaTestImages.postgres();
    private static final ObjectMapper JSON = new ObjectMapper();
    private static final AtomicReference<String> REPLY = new AtomicReference<>("allow");
    private static HttpServer model;

    @Autowired JdbcClient jdbc;
    @Autowired PublicationModerationService publication;
    @MockitoBean MediaStorageConfiguration.ObjectStore storage;
    @MockitoBean OpenModerateClient images;
    @MockitoBean TaskScheduler scheduler;

    @DynamicPropertySource
    static void configure(DynamicPropertyRegistry properties) throws Exception {
        model = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        model.createContext("/api/chat", exchange -> {
            try (exchange) {
                if (REPLY.get().equals("offline")) {
                    exchange.sendResponseHeaders(503, -1);
                    return;
                }
                var payload = JSON.readTree(exchange.getRequestBody());
                if (!payload.path("messages").isArray()) {
                    exchange.sendResponseHeaders(400, -1);
                    return;
                }
                byte[] body = JSON.writeValueAsBytes(Map.of("done", true, "message",
                        Map.of("content", JSON.writeValueAsString(Map.of("reason", REPLY.get())))));
                exchange.sendResponseHeaders(200, body.length);
                exchange.getResponseBody().write(body);
            }
        });
        model.start();
        properties.add("rating.moderation-shadow.text-url",
                () -> "http://127.0.0.1:" + model.getAddress().getPort());
        properties.add("spring.datasource.url", postgres::getJdbcUrl);
        properties.add("spring.datasource.username", postgres::getUsername);
        properties.add("spring.datasource.password", postgres::getPassword);
        properties.add("spring.flyway.url", postgres::getJdbcUrl);
        properties.add("spring.flyway.user", postgres::getUsername);
        properties.add("spring.flyway.password", postgres::getPassword);
    }

    @AfterAll
    static void stop() {
        if (model != null) model.stop(0);
    }

    @BeforeEach
    void clean() {
        jdbc.sql("truncate accounts cascade").update();
        jdbc.sql("delete from moderation_enforcement_decisions").update();
        REPLY.set("allow");
    }

    @Test
    void routineTeasingIsAllowedWhenThePublicationGateIsEnabled() {
        var fields = Map.of("title", "Who has the worst face?",
                "questions", List.of("Who has the worst face?"));

        publication.prepareText(TextSurface.ROUND, fields);

        assertThat(jdbc.sql("select decision from moderation_enforcement_decisions")
                .query(String.class).single()).isEqualTo("would_allow");
        publication.requireTextAllowed(TextSurface.ROUND, fields);
    }

    @Test
    void incompleteChecksWithholdPublicationAndRecoverOnRetry() {
        var fields = Map.of("title", "Fixture round", "questions", List.of("Fixture question"));
        REPLY.set("offline");
        publication.prepareText(TextSurface.ROUND, fields);
        assertThatThrownBy(() -> publication.requireTextAllowed(TextSurface.ROUND, fields))
                .isInstanceOfSatisfying(app.howuliking.ApiFailure.class,
                        failure -> assertThat(failure.code()).isEqualTo("CONTENT_MODERATION_UNAVAILABLE"));
        assertThat(jdbc.sql("select reason from moderation_enforcement_decisions").query(String.class).single())
                .isEqualTo("model_unavailable");
        REPLY.set("allow");
        publication.prepareText(TextSurface.ROUND, fields);
        publication.requireTextAllowed(TextSurface.ROUND, fields);
        assertThat(jdbc.sql("select count(*) from moderation_enforcement_decisions").query(Integer.class).single()).isOne();
    }

    @Test
    void aMissingPhotoReceiptWithholdsPreviouslyApprovedAssets() {
        assertThatThrownBy(() -> publication.requirePhotoAsset(UUID.randomUUID(), null))
                .isInstanceOfSatisfying(app.howuliking.ApiFailure.class,
                        failure -> assertThat(failure.code()).isEqualTo("CONTENT_MODERATION_UNAVAILABLE"));
    }

    @Test
    void severeTextIsBlockedBeforePublication() {
        REPLY.set("coercion");
        var fields = Map.of("name", "Fixture template", "description", "Fixture description",
                "questions", List.of("Fixture question"));

        publication.prepareText(TextSurface.TEMPLATE, fields);

        assertThatThrownBy(() -> publication.requireTextAllowed(TextSurface.TEMPLATE, fields))
                .isInstanceOfSatisfying(app.howuliking.ApiFailure.class,
                        failure -> assertThat(failure.code()).isEqualTo("CONTENT_MODERATION_BLOCKED"));
        assertThat(jdbc.sql("select reason from moderation_enforcement_decisions")
                .query(String.class).single()).isEqualTo("coercion");
    }
}
