package app.howuliking.voting;

import java.util.List;
import java.util.UUID;

import app.howuliking.generated.model.BallotInput;
import app.howuliking.generated.model.Score;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

class SubmitBallotTest {
    @Test
    void retriesIgnoreOrderButKeepZeroDistinctFromMissingOrDuplicateAnswers() {
        var first = UUID.randomUUID();
        var second = UUID.randomUUID();
        var zero = new Score(first, 0);
        var other = new Score(second, 1);
        var command = SubmitBallot.from(new BallotInput(List.of(zero, other)));
        zero.setScore(null);
        assertThat(command.matches(List.of(other, new Score(first, 0)))).isTrue();
        assertThat(command.matches(List.of(other, zero))).isFalse();
        assertThat(command.matches(List.of(other, other))).isFalse();
        assertThat(command.matches(List.of(other))).isFalse();
    }
}
