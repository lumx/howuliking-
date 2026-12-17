package app.howuliking.rounds;

import java.time.OffsetDateTime;
import java.util.UUID;

public record PublishRound(RoundText text, UUID assetId, Audience recipients, boolean audienceConfirmed,
        UUID sourceEditionId, UUID measurementRevision, OffsetDateTime closesAt, Integer votingDurationMinutes) {}
