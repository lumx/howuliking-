package app.howuliking.notifications;

import java.io.IOException;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.function.Function;

import app.howuliking.events.NotificationEvent;
import app.howuliking.notifications.PushQueue.Delivery;
import com.google.auth.oauth2.GoogleCredentials;
import com.google.firebase.ErrorCode;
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
import com.google.firebase.messaging.SendResponse;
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
    private static final String TITLE = "how u liking?";
    private final FirebaseMessaging messaging;

    FirebasePushGateway(FirebaseApp firebase) { this.messaging = FirebaseMessaging.getInstance(firebase); }

    public PreparedBatch prepare(List<Delivery> jobs) {
        return () -> sendUnexpired(jobs, Instant.now(), this::send);
    }

    static SendResult sendUnexpired(List<Delivery> jobs, Instant now, Function<List<Message>, SendResult> send) {
        // TTL zero still permits immediate delivery. Filter at handoff and preserve per-job result positions.
        var messages = new ArrayList<Message>();
        var positions = new ArrayList<Integer>();
        for (int i = 0; i < jobs.size(); i++) {
            var job = jobs.get(i);
            long remaining = Duration.between(now, job.expiresAt()).toMillis();
            if (remaining <= 0) continue;
            messages.add(message(job, remaining));
            positions.add(i);
        }
        if (messages.isEmpty()) return new SendResult(Collections.nCopies(jobs.size(), Outcome.EXPIRED));
        var result = send.apply(messages);
        if (messages.size() == jobs.size()) return result;
        var outcomes = new ArrayList<>(Collections.nCopies(jobs.size(), Outcome.EXPIRED));
        var deadlines = new HashMap<Integer, Instant>();
        for (int i = 0; i < positions.size(); i++) {
            outcomes.set(positions.get(i), result.outcomes().get(i));
            var deadline = result.retryDeadlines().get(i);
            if (deadline != null) deadlines.put(positions.get(i), deadline);
        }
        return new SendResult(outcomes, deadlines, result.cooldownUntil());
    }

    private SendResult send(List<Message> messages) {
        try {
            return outcomes(messaging.sendEach(messages).getResponses(), Instant.now());
        } catch (FirebaseMessagingException failure) {
            log.atWarn().addKeyValue("code", failure.getErrorCode()).addKeyValue("affected", messages.size()).log("Push provider failure");
            var now = Instant.now();
            var until = FirebaseRetryPolicy.cooldown(now, FirebaseRetryPolicy.retryAfter(failure.getHttpResponse(), now));
            return new SendResult(Collections.nCopies(messages.size(), Outcome.RETRY), Map.of(), until);
        }
    }

    static SendResult outcomes(List<SendResponse> responses, Instant now) {
        int mismatches = 0;
        int throttled = 0;
        boolean outage = !responses.isEmpty();
        Instant outageRetryAfter = null;
        Instant cooldownUntil = null;
        var outcomes = new ArrayList<Outcome>(responses.size());
        var retries = new HashMap<Integer, Instant>();
        for (var response : responses) {
            if (response.isSuccessful()) {
                outage = false;
                outcomes.add(Outcome.ACCEPTED);
                continue;
            }

            var failure = response.getException();
            var code = failure.getMessagingErrorCode();
            var http = failure.getHttpResponse();
            var outcome = failureOutcome(code);
            var retryAfter = outcome == Outcome.RETRY ? FirebaseRetryPolicy.retryAfter(http, now) : null;
            boolean unavailable = indicatesProviderFailure(code, failure.getErrorCode());
            outage &= unavailable;
            if (unavailable) outageRetryAfter = FirebaseRetryPolicy.later(outageRetryAfter, retryAfter);
            if (code == MessagingErrorCode.SENDER_ID_MISMATCH) mismatches++;
            if (code == MessagingErrorCode.QUOTA_EXCEEDED || failure.getErrorCode() == ErrorCode.RESOURCE_EXHAUSTED
                    || http != null && http.getStatusCode() == 429) {
                throttled++;
                retryAfter = FirebaseRetryPolicy.cooldown(now, retryAfter);
                if (!FirebaseRetryPolicy.isTargetQuota(http)) {
                    cooldownUntil = FirebaseRetryPolicy.later(cooldownUntil, retryAfter);
                }
            }
            if (retryAfter != null) retries.put(outcomes.size(), retryAfter);
            outcomes.add(outcome);
        }
        if (outage) cooldownUntil = FirebaseRetryPolicy.later(cooldownUntil, FirebaseRetryPolicy.cooldown(now, outageRetryAfter));
        if (mismatches > 0) log.atWarn().addKeyValue("code", "SENDER_ID_MISMATCH").addKeyValue("affected", mismatches).log("Push provider failure");
        if (throttled > 0) log.atWarn().addKeyValue("code", "QUOTA_EXCEEDED").addKeyValue("affected", throttled).log("Push provider failure");
        return new SendResult(outcomes, retries, cooldownUntil);
    }

    static boolean indicatesProviderFailure(MessagingErrorCode code, ErrorCode error) {
        return code == MessagingErrorCode.UNAVAILABLE || code == MessagingErrorCode.INTERNAL
                || code == null && (error == ErrorCode.UNAVAILABLE || error == ErrorCode.INTERNAL
                        || error == ErrorCode.DEADLINE_EXCEEDED);
    }

    static Outcome failureOutcome(MessagingErrorCode code) {
        return switch (code) {
            case UNREGISTERED -> Outcome.INVALID_DEVICE;
            case INVALID_ARGUMENT -> Outcome.REJECTED;
            case null, default -> Outcome.RETRY;
        };
    }

    private static Message message(Delivery job, long remaining) {
        String text = switch (NotificationEvent.Kind.valueOf(job.kind())) {
            case FRIEND_REQUEST -> "You have a friend request.";
            case FRIEND_ACCEPTED -> "Your friend request was accepted.";
            case ROUND_INVITE -> "You're invited to vote in a round.";
            case FIRST_BALLOT -> "Your round has its first vote.";
            case ALL_VOTES_IN -> "All votes are in for your round.";
            case ROUND_CLOSED -> "Voting on your round has ended.";
            case ROUND_APPROVED -> "Your round was approved.";
            case MODERATION_DECISION -> "A moderation decision is available.";
            case MODERATION_APPEAL_RESULT -> "Your appeal has been reviewed.";
            case ROUND_SENT -> "Your round was sent.";
            case ROUND_REMINDER -> "You still have time to vote on a round.";
        };
        String dispatch = job.dispatchId().toString();
        boolean completion = job.kind().equals("ROUND_SENT");
        var android = AndroidNotification.builder().setTag(dispatch);
        var ios = Aps.builder().setAlert(ApsAlert.builder().setTitle(TITLE).setBody(text).build());
        if (completion) {
            android.setChannelId("round-send-completions").setPriority(AndroidNotification.Priority.LOW);
        } else {
            android.setDefaultVibrateTimings(true);
            ios.setSound("default");
        }
        return Message.builder().setToken(job.token())
                .setAndroidConfig(AndroidConfig.builder().setTtl(remaining)
                        .setNotification(android.build()).build())
                .setApnsConfig(ApnsConfig.builder()
                        .setAps(ios.build())
                        .putHeader("apns-collapse-id", dispatch)
                        .putHeader("apns-expiration", Long.toString(job.expiresAt().getEpochSecond())).build())
                .putData("dispatchId", dispatch)
                .putData("activityId", job.activityId().toString())
                .setNotification(Notification.builder().setTitle(TITLE).setBody(text).build())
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
