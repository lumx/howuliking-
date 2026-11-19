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
import com.google.firebase.messaging.Notification;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Profile;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.util.Assert;

@Component
@Profile("deployed")
@ConditionalOnProperty(name = "rating.push-enabled", havingValue = "true")
class FirebasePushJob {
    private static final Logger log = LoggerFactory.getLogger(FirebasePushJob.class);
    private final JdbcClient jdbc;
    private final FirebaseMessaging messaging;

    FirebasePushJob(JdbcClient jdbc, FirebaseApp firebase) {
        this.jdbc = jdbc;
        this.messaging = FirebaseMessaging.getInstance(firebase);
    }

    @Scheduled(fixedDelay = 15_000)
    @Transactional
    public void deliver() {
        jdbc.sql("""
                delete from push_deliveries d using activity_items a
                where a.id = d.activity_id and (d.attempts >= 6 or a.created_at < now() - interval '24 hours')
                """).update();

        var deliveries = jdbc.sql("""
                select d.activity_id, d.device_id, p.token, a.kind, a.entity_id,
                    v.id is not null and coalesce(case a.kind
                        when 'FRIEND_REQUEST' then v.pending and coalesce(n.friend_activity, true)
                        when 'FRIEND_ACCEPTED' then coalesce(n.friend_activity, true)
                        when 'ROUND_INVITE' then v.pending and coalesce(n.round_invites, true)
                        else coalesce(n.round_updates, true)
                    end, false) and p.user_id = a.user_id as eligible
                from push_deliveries d join activity_items a on a.id = d.activity_id
                join push_devices p on p.id = d.device_id
                left join visible_activity v on v.id = a.id
                left join notification_preferences n on n.user_id = a.user_id
                where d.next_attempt_at <= now()
                order by d.next_attempt_at, d.activity_id, d.device_id
                limit 25 for update of d skip locked
                """).query((rs, row) -> new Delivery(rs.getObject(1, UUID.class), rs.getObject(2, UUID.class),
                        rs.getString(3), rs.getString(4), rs.getObject(5, UUID.class), rs.getBoolean(6))).list();
        deliveries.stream().filter(job -> !job.eligible()).forEach(this::complete);
        send(deliveries.stream().filter(Delivery::eligible).toList());
    }

    private void send(List<Delivery> jobs) {
        if (jobs.isEmpty()) {
            return;
        }
        try {
            var responses = messaging.sendEach(jobs.stream().map(Delivery::message).toList()).getResponses();
            for (int i = 0; i < jobs.size(); i++) {
                var response = responses.get(i);
                var job = jobs.get(i);
                if (response.isSuccessful()) {
                    complete(job);
                } else {
                    failed(job, response.getException());
                }
            }
        } catch (FirebaseMessagingException failure) {
            log.error("Firebase push batch failed (count={}, code={})", jobs.size(), failure.getErrorCode());
            jobs.forEach(this::retry);
        }
    }

    private void failed(Delivery job, FirebaseMessagingException failure) {
        var code = failure.getMessagingErrorCode();
        if (code == MessagingErrorCode.UNREGISTERED || code == MessagingErrorCode.SENDER_ID_MISMATCH) {
            jdbc.sql("delete from push_devices where id = :id and token = :token")
                    .param("id", job.deviceId()).param("token", job.token()).update();
            complete(job);
        } else if (code == MessagingErrorCode.INVALID_ARGUMENT) {
            log.warn("Firebase rejected a push (code={})", code);
            complete(job);
        } else {
            log.error("Firebase push failed (code={}, status={})", code, failure.getErrorCode());
            retry(job);
        }
    }

    private void complete(Delivery job) {
        jdbc.sql("delete from push_deliveries where activity_id = :activity and device_id = :device")
                .param("activity", job.activityId()).param("device", job.deviceId()).update();
    }

    private void retry(Delivery job) {
        jdbc.sql("""
                update push_deliveries set attempts = attempts + 1,
                    next_attempt_at = now() + (interval '1 minute' * power(2, attempts))
                where activity_id = :activity and device_id = :device
                """).param("activity", job.activityId()).param("device", job.deviceId()).update();
    }

    private record Delivery(UUID activityId, UUID deviceId, String token, String kind, UUID entityId, boolean eligible) {
        Message message() {
            String text = switch (kind) {
                case "FRIEND_REQUEST" -> "You have a friend request.";
                case "FRIEND_ACCEPTED" -> "A friend accepted your request.";
                case "ROUND_INVITE" -> "You have a round to rate.";
                case "FIRST_BALLOT" -> "Your round has its first vote.";
                default -> "Voting has ended.";
            };
            return Message.builder().setToken(token)
                    .setNotification(Notification.builder().setTitle("how u liking?").setBody(text).build())
                    .putData("kind", kind).putData("entityId", entityId.toString()).build();
        }
    }
}

@Configuration(proxyBeanMethods = false)
@Profile("deployed")
@ConditionalOnProperty(name = "rating.push-enabled", havingValue = "true")
class FirebasePushConfiguration {
    @Bean(destroyMethod = "delete")
    FirebaseApp firebaseApp(@Value("${rating.firebase-project-id}") String projectId) throws IOException {
        Assert.hasText(projectId, "Set RATING_FIREBASE_PROJECT_ID to enable push delivery.");
        return FirebaseApp.initializeApp(FirebaseOptions.builder().setProjectId(projectId)
                .setCredentials(GoogleCredentials.getApplicationDefault())
                .setConnectTimeout(4_000).setReadTimeout(6_000).build(), "how-u-liking-push");
    }
}
