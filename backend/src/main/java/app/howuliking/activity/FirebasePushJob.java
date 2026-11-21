package app.howuliking.activity;

import java.io.IOException;
import java.util.List;
import java.util.UUID;

import com.google.auth.oauth2.GoogleCredentials;
import com.google.firebase.FirebaseApp;
import com.google.firebase.FirebaseOptions;
import com.google.firebase.messaging.FirebaseMessaging;
import com.google.firebase.messaging.FirebaseMessagingException;
import com.google.firebase.messaging.Message;
import com.google.firebase.messaging.MessagingErrorCode;
import app.howuliking.activity.PushQueue.Delivery;
import com.google.firebase.messaging.Notification;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Profile;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.util.Assert;

@Component
@Profile("deployed")
@ConditionalOnProperty(name = {"rating.push-enabled", "rating.push-worker-enabled"}, havingValue = "true")
class FirebasePushJob {
    private static final Logger log = LoggerFactory.getLogger(FirebasePushJob.class);
    private final PushQueue queue;
    private final FirebaseMessaging messaging;

    FirebasePushJob(PushQueue queue, FirebaseApp firebase) {
        this.queue = queue;
        this.messaging = FirebaseMessaging.getInstance(firebase);
    }

    @Scheduled(fixedDelay = 15_000)
    public void deliver() {
        UUID claim = UUID.randomUUID();
        var deliveries = queue.claim(claim);
        deliveries.stream().filter(job -> !job.eligible()).forEach(job -> queue.complete(claim, job));
        send(claim, deliveries.stream().filter(Delivery::eligible).toList());
    }

    private void send(UUID claim, List<Delivery> jobs) {
        if (jobs.isEmpty()) {
            return;
        }
        try {
            var responses = messaging.sendEach(jobs.stream().map(FirebasePushJob::message).toList()).getResponses();
            for (int i = 0; i < jobs.size(); i++) {
                var response = responses.get(i);
                var job = jobs.get(i);
                if (response.isSuccessful()) {
                    queue.complete(claim, job);
                } else {
                    failed(claim, job, response.getException());
                }
            }
        } catch (FirebaseMessagingException failure) {
            log.error("Firebase push batch failed (count={}, code={})", jobs.size(), failure.getErrorCode());
            jobs.forEach(job -> queue.retry(claim, job));
        }
    }

    private void failed(UUID claim, Delivery job, FirebaseMessagingException failure) {
        var code = failure.getMessagingErrorCode();
        if (code == MessagingErrorCode.UNREGISTERED || code == MessagingErrorCode.SENDER_ID_MISMATCH) {
            queue.removeInvalidDevice(claim, job);
        } else if (code == MessagingErrorCode.INVALID_ARGUMENT) {
            log.warn("Firebase rejected a push (code={})", code);
            queue.complete(claim, job);
        } else {
            log.error("Firebase push failed (code={}, status={})", code, failure.getErrorCode());
            queue.retry(claim, job);
        }
    }

    private static Message message(Delivery job) {
        String text = switch (job.kind()) {
            case "FRIEND_REQUEST" -> "You have a friend request.";
            case "FRIEND_ACCEPTED" -> "A friend accepted your request.";
            case "ROUND_INVITE" -> "You have a round to rate.";
            case "FIRST_BALLOT" -> "Your round has its first vote.";
            default -> "Voting has ended.";
        };
        return Message.builder().setToken(job.token())
                .setNotification(Notification.builder().setTitle("how u liking?").setBody(text).build())
                .putData("kind", job.kind()).putData("entityId", job.entityId().toString()).build();
    }
}

@Configuration(proxyBeanMethods = false)
@Profile("deployed")
@ConditionalOnProperty(name = {"rating.push-enabled", "rating.push-worker-enabled"}, havingValue = "true")
class FirebasePushConfiguration {
    @Bean(destroyMethod = "delete")
    FirebaseApp firebaseApp(@Value("${rating.firebase-project-id}") String projectId) throws IOException {
        Assert.hasText(projectId, "Set RATING_FIREBASE_PROJECT_ID to enable push delivery.");
        return FirebaseApp.initializeApp(FirebaseOptions.builder().setProjectId(projectId)
                .setCredentials(GoogleCredentials.getApplicationDefault())
                .setConnectTimeout(4_000).setReadTimeout(6_000).build(), "how-u-liking-push");
    }
}
