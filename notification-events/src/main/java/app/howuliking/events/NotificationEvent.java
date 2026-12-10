package app.howuliking.events;

import java.util.UUID;

/** A committed group of notification intents. PostgreSQL retains the recipient-specific work. */
public record NotificationEvent(UUID batchId) {
    public enum Kind { FRIEND_REQUEST, FRIEND_ACCEPTED, ROUND_INVITE, FIRST_BALLOT, ALL_VOTES_IN, ROUND_CLOSED, ROUND_SENT, ROUND_REMINDER, ROUND_APPROVED, MODERATION_DECISION, MODERATION_APPEAL_RESULT }

    public static final String CHANNEL = "howuliking.notification.ready.v1";

    public String encode() {
        return batchId.toString();
    }

    public static NotificationEvent decode(String payload) {
        return new NotificationEvent(UUID.fromString(payload));
    }
}
