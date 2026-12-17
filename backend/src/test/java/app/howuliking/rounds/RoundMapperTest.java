package app.howuliking.rounds;

import java.time.OffsetDateTime;
import java.util.List;
import java.util.UUID;

import app.howuliking.generated.model.PublishRoundRequest;
import app.howuliking.generated.model.QueuedRoundInput;
import app.howuliking.generated.model.RecipientSelection;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

class RoundMapperTest {
    @Test
    void bothEntryPointsCaptureTheSameImmutablePublication() {
        var asset = UUID.randomUUID();
        var friend = UUID.randomUUID();
        var recipients = new RecipientSelection(List.of(friend, friend), List.of());
        var edition = UUID.randomUUID();
        var revision = UUID.randomUUID();
        var close = OffsetDateTime.parse("2030-01-01T10:00:00Z");
        var direct = new PublishRoundRequest(" Title ", asset, List.of(" Question "), recipients)
                .sourceEditionId(edition).measurementRevision(revision).closesAt(close).audienceConfirmed(true);
        var queued = new QueuedRoundInput("retry", "Title", List.of("Question"), recipients)
                .sourceEditionId(edition).measurementRevision(revision).closesAt(close).audienceConfirmed(true);
        var command = RoundMapper.publish(direct);
        assertThat(RoundMapper.queued(queued, asset)).isEqualTo(command);
        recipients.setFriendIds(List.of());
        assertThat(command).isEqualTo(new PublishRound(new RoundText("Title", List.of("Question")), asset,
                new Audience(List.of(friend), List.of()), true, edition, revision, close, null));
    }
}
