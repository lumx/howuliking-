package app.howuliking.rounds;

import java.util.UUID;

import app.howuliking.generated.model.PublishRoundRequest;
import app.howuliking.generated.model.QueuedRoundInput;
import app.howuliking.generated.model.RecipientSelection;

public final class RoundMapper {
    private RoundMapper() {}

    public static Audience audience(RecipientSelection input) {
        if (input == null) throw Audience.recipientsRequired();
        return new Audience(input.getFriendIds(), input.getGroupIds());
    }

    public static PublishRound publish(PublishRoundRequest input) {
        return new PublishRound(new RoundText(input.getTitle(), input.getQuestions()), input.getAssetId(),
                audience(input.getRecipients()), Boolean.TRUE.equals(input.getAudienceConfirmed()),
                input.getSourceEditionId(), input.getMeasurementRevision(), input.getClosesAt(), input.getVotingDurationMinutes());
    }

    public static PublishRound queued(QueuedRoundInput input, UUID assetId) {
        return new PublishRound(new RoundText(input.getTitle(), input.getQuestions()), assetId,
                audience(input.getRecipients()), Boolean.TRUE.equals(input.getAudienceConfirmed()),
                input.getSourceEditionId(), input.getMeasurementRevision(), input.getClosesAt(), input.getVotingDurationMinutes());
    }
}
