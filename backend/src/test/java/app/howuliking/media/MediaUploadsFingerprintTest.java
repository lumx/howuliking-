package app.howuliking.media;

import java.util.List;
import java.util.UUID;

import app.howuliking.generated.model.MediaUploadFile;
import app.howuliking.generated.model.MediaUploadInput;
import app.howuliking.generated.model.MediaUploadKind;
import app.howuliking.generated.model.QueuedRoundInput;
import app.howuliking.generated.model.RecipientSelection;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.ObjectMapper;

import static org.assertj.core.api.Assertions.assertThat;

class MediaUploadsFingerprintTest {
    @Test
    void keepsLegacyOptionalFieldRulesWithoutMutatingTheQueuedInput() {
        UUID edition = UUID.fromString("00000000-0000-0000-0000-000000000001");
        var round = new QueuedRoundInput("publish-key", "Title", List.of("Question"),
                new RecipientSelection(List.of(), List.of())).sourceEditionId(edition).audienceConfirmed(true);
        var input = new MediaUploadInput(MediaUploadKind.ROUND, new MediaUploadFile(1, "digest"))
                .round(round).thumbnailCrop(null);

        var fingerprintInput = MediaUploads.fingerprintInput(new ObjectMapper(), input);
        var fingerprintRound = fingerprintInput.path("round");

        assertThat(fingerprintInput.has("thumbnailCrop")).isFalse();
        assertThat(fingerprintRound.path("sourceEditionId").asText()).isEqualTo(edition.toString());
        assertThat(fingerprintRound.has("measurementRevision")).isFalse();
        assertThat(fingerprintRound.has("closesAt")).isFalse();
        assertThat(fingerprintRound.has("votingDurationMinutes")).isFalse();
        assertThat(fingerprintRound.has("audienceConfirmed")).isFalse();
        assertThat(round.getAudienceConfirmed()).isTrue();
    }
}
