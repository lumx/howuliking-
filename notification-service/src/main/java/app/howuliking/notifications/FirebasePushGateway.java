package app.howuliking.notifications;

import java.io.IOException;
import java.time.Duration;
import java.time.Instant;
import java.util.List;

import app.howuliking.events.NotificationEvent;
import app.howuliking.notifications.PushQueue.Delivery;
import com.google.auth.oauth2.GoogleCredentials;
import com.google.firebase.FirebaseApp;
import com.google.firebase.FirebaseOptions;
import com.google.firebase.messaging.AndroidConfig;
import com.google.firebase.messaging.AndroidNotification;
import com.google.firebase.messaging.ApnsConfig;
import com.google.firebase.messaging.Aps;
import com.google.firebase.messaging.ApsAlert;
import com.google.firebase.messaging.FirebaseMessaging;
import com.google.firebase.messaging.FirebaseMessagingException;
import com.google.firebase.messaging.Message;
import com.google.firebase.messaging.MessagingErrorCode;
import com.google.firebase.messaging.Notification;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Component;
import org.springframework.util.Assert;

@Component
@Profile({"dev & !prod & !local & !subscriptions-only", "prod & !dev & !local & !subscriptions-only"})
class FirebasePushGateway implements PushGateway {
    private static final Logger log = LoggerFactory.getLogger(FirebasePushGateway.class);
    private final FirebaseMessaging messaging;

    FirebasePushGateway(FirebaseApp firebase) { this.messaging = FirebaseMessaging.getInstance(firebase); }

    public PreparedBatch prepare(List<Delivery> jobs) {
        var messages = jobs.stream().map(FirebasePushGateway::message).toList();
        return () -> send(messages);
    }

    private List<Outcome> send(List<Message> messages) {
        try {
            var batch = messaging.sendEach(messages);
            int mismatches = 0;
            var outcomes = new java.util.ArrayList<Outcome>(messages.size());
            for (var result : batch.getResponses()) {
                if (result.isSuccessful()) {
                    outcomes.add(Outcome.ACCEPTED);
                } else {
                    var code = result.getException().getMessagingErrorCode();
                    if (code == MessagingErrorCode.SENDER_ID_MISMATCH) mismatches++;
                    outcomes.add(failureOutcome(code));
                }
            }
            if (mismatches > 0) log.atWarn().addKeyValue("code", "SENDER_ID_MISMATCH").addKeyValue("affected", mismatches).log("Push provider failure");
            return outcomes;
        } catch (FirebaseMessagingException failure) {
            log.atWarn().addKeyValue("code", failure.getErrorCode()).addKeyValue("affected", messages.size()).log("Push provider failure");
            return java.util.Collections.nCopies(messages.size(), Outcome.RETRY);
        }
    }

    static Outcome failureOutcome(MessagingErrorCode code) {
        if (code == MessagingErrorCode.UNREGISTERED) return Outcome.INVALID_DEVICE;
        if (code == MessagingErrorCode.INVALID_ARGUMENT) return Outcome.REJECTED;
        return Outcome.RETRY;
    }

    static Message message(Delivery job) {
        String text = switch (NotificationEvent.Kind.valueOf(job.kind())) {
            case FRIEND_REQUEST -> "You have a friend request.";
            case FRIEND_ACCEPTED -> "A friend accepted your request.";
            case ROUND_INVITE -> "You have a round to rate.";
            case FIRST_BALLOT -> "Your round has its first vote.";
            case ROUND_CLOSED -> "Voting has ended.";
        };
        String dispatch = job.dispatchId().toString();
        long remaining = Math.max(0, Duration.between(Instant.now(), job.expiresAt()).toMillis());
        return Message.builder().setToken(job.token())
                .setAndroidConfig(AndroidConfig.builder().setTtl(remaining)
                        .setNotification(AndroidNotification.builder().setTag(dispatch).build()).build())
                .setApnsConfig(ApnsConfig.builder()
                        .setAps(Aps.builder().setAlert(ApsAlert.builder().setTitle("how u liking?").setBody(text).build()).build())
                        .putHeader("apns-collapse-id", dispatch)
                        .putHeader("apns-expiration", Long.toString(job.expiresAt().getEpochSecond())).build())
                .putData("dispatchId", dispatch)
                .setNotification(Notification.builder().setTitle("how u liking?").setBody(text).build())
                .putData("kind", job.kind()).putData("entityId", job.entityId().toString()).build();
    }
}

@Configuration(proxyBeanMethods = false)
@Profile({"dev & !prod & !local & !subscriptions-only", "prod & !dev & !local & !subscriptions-only"})
class FirebasePushConfiguration {
    @Bean(destroyMethod = "delete")
    FirebaseApp firebaseApp(@Value("${RATING_PUSH_WORKER_ENABLED:false}") boolean enabled,
            @Value("${RATING_FIREBASE_PROJECT_ID:}") String projectId,
            @Value("${RATING_PUSH_CONNECT_MS:4000}") int connectMs, @Value("${RATING_PUSH_READ_MS:6000}") int readMs) throws IOException {
        Assert.isTrue(enabled, "Enable RATING_PUSH_WORKER_ENABLED to start a hosted notification service.");
        Assert.isTrue(connectMs > 0 && readMs > 0, "Firebase connection and read timeouts must be positive.");
        Assert.hasText(projectId, "Set RATING_FIREBASE_PROJECT_ID to enable push delivery.");
        return FirebaseApp.initializeApp(FirebaseOptions.builder().setProjectId(projectId)
                .setCredentials(GoogleCredentials.getApplicationDefault())
                .setConnectTimeout(connectMs).setReadTimeout(readMs).build(), "how-u-liking-push");
    }
}
