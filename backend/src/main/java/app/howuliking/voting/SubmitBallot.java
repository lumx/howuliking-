package app.howuliking.voting;

import java.util.HashSet;
import java.util.List;
import java.util.UUID;

import app.howuliking.generated.model.BallotInput;
import app.howuliking.generated.model.Score;

record SubmitBallot(List<Answer> scores, Attribution notificationAttribution) {
    record Answer(UUID questionId, Integer score) {
        // Keep unanswered values distinct from zero until the service checks access and completeness.
        static Answer from(Score value) {
            return value == null ? new Answer(null, null) : new Answer(value.getQuestionId(), value.getScore());
        }
    }

    record Attribution(UUID revision, UUID dispatchId) {}

    SubmitBallot {
        scores = List.copyOf(scores);
    }

    static SubmitBallot from(BallotInput input) {
        var attribution = input.getNotificationAttribution();
        return new SubmitBallot(input.getScores().stream().map(Answer::from).toList(),
                attribution == null ? null : new Attribution(attribution.getRevision(), attribution.getDispatchId()));
    }

    boolean matches(List<Score> stored) {
        if (scores.size() != stored.size()) return false;
        var remaining = new HashSet<>(scores);
        return remaining.size() == stored.size() && stored.stream().map(Answer::from).allMatch(remaining::remove);
    }
}
