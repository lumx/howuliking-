package app.howuliking.rounds;

import java.time.OffsetDateTime;
import java.util.UUID;

import app.howuliking.WriteReplay;

public record PublishRound(RoundText text, UUID assetId, Audience recipients, boolean audienceConfirmed,
        UUID sourceEditionId, UUID measurementRevision, OffsetDateTime closesAt, Integer votingDurationMinutes) {
    // Append only supplied options so older requests still match their stored receipts.
    String fingerprint(WriteReplay replay) {
        String key = replay.fingerprint(text.title(), assetId, text.questions(), recipients.friendIds(), recipients.groupIds());
        if (sourceEditionId != null || measurementRevision != null)
            key = replay.fingerprint(key, sourceEditionId, measurementRevision);
        if (closesAt != null) key = replay.fingerprint(key, closesAt.toInstant().toString());
        if (votingDurationMinutes != null) key = replay.fingerprint(key, "votingDurationMinutes", votingDurationMinutes);
        return key;
    }
}
