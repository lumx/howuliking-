package app.howuliking.notifications;

import static org.assertj.core.api.Assertions.assertThat;

import com.google.api.client.testing.http.MockHttpTransport;
import com.google.api.client.testing.http.MockLowLevelHttpResponse;
import com.google.auth.oauth2.AccessToken;
import com.google.auth.oauth2.GoogleCredentials;
import com.google.firebase.FirebaseApp;
import com.google.firebase.FirebaseOptions;
import com.google.firebase.messaging.FirebaseMessaging;
import com.google.firebase.messaging.Message;
import java.util.Date;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.springframework.boot.autoconfigure.EnableAutoConfiguration;
import org.springframework.boot.test.context.ConfigDataApplicationContextInitializer;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;
import org.springframework.data.redis.connection.RedisConnectionFactory;
import org.springframework.util.ClassUtils;

class SenderDependenciesTest {
    @Test
    void messagingWorksWithoutFirestoreOrCloudStorage() throws Exception {
        assertThat(ClassUtils.isPresent("com.google.cloud.firestore.Firestore", getClass().getClassLoader())).isFalse();
        assertThat(ClassUtils.isPresent("com.google.cloud.storage.Storage", getClass().getClassLoader())).isFalse();
        var response = new MockLowLevelHttpResponse().setStatusCode(200).setContentType("application/json")
                .setContent("{\"name\":\"projects/fixture/messages/1\"}");
        var transport = new MockHttpTransport.Builder().setLowLevelHttpResponse(response).build();
        var options = FirebaseOptions.builder().setProjectId("fixture").setHttpTransport(transport)
                .setCredentials(GoogleCredentials.create(new AccessToken("fixture", new Date(System.currentTimeMillis() + 3600000))))
                .build();
        var app = FirebaseApp.initializeApp(options, "fixture");
        try {
            var message = Message.builder().setToken("fixture").putData("test", "test").build();
            var result = FirebaseMessaging.getInstance(app).sendEach(List.of(message));
            assertThat(result.getSuccessCount()).isOne();
        } finally {
            app.delete();
        }
    }

    @EnableAutoConfiguration
    static class SenderConfig {}

    private final ApplicationContextRunner sender = new ApplicationContextRunner()
            .withInitializer(new ConfigDataApplicationContextInitializer())
            .withUserConfiguration(SenderConfig.class, WorkerManagement.class)
            .withPropertyValues("RATING_JDBC_URL=jdbc:postgresql://127.0.0.1:1/fixture",
                    "RATING_DB_USER=fixture", "RATING_DB_PASSWORD=fixture", "spring.sql.init.mode=never");

    @Test
    void deliveryStillConfiguresRedis() {
        sender.withPropertyValues("spring.profiles.active=prod", "RATING_REDIS_URL=redis://127.0.0.1:1")
                .run(context -> assertThat(context).hasNotFailed().hasSingleBean(RedisConnectionFactory.class));
    }

    @Test
    void subscriptionsOnlyStartsWithoutRedis() {
        sender.withPropertyValues("spring.profiles.active=prod,subscriptions-only")
                .run(context -> assertThat(context).hasNotFailed().doesNotHaveBean(RedisConnectionFactory.class));
    }
}
