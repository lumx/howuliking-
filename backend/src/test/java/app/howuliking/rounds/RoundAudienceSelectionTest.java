package app.howuliking.rounds;

import java.util.Arrays;
import java.util.List;
import java.util.UUID;

import app.howuliking.ApiFailure;
import app.howuliking.generated.model.RecipientSelection;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class RoundAudienceSelectionTest {
    @Test
    void normalizesAudienceIdsOnceForFingerprintAndEligibility() {
        UUID first = UUID.fromString("00000000-0000-0000-0000-000000000001");
        UUID second = UUID.fromString("00000000-0000-0000-0000-000000000002");
        UUID group = UUID.fromString("00000000-0000-0000-0000-000000000003");

        var normalized = RoundService.normalizeSelection(new RecipientSelection(
                List.of(second, first, second), List.of(group, group)));

        assertThat(normalized.getFriendIds()).containsExactly(first, second);
        assertThat(normalized.getGroupIds()).containsExactly(group);
    }

    @Test
    void rejectsMissingSelectionsAndListsWithoutRejectingAnEmptyPreview() {
        assertThatThrownBy(() -> RoundService.normalizeSelection(null)).isInstanceOf(ApiFailure.class);
        assertThatThrownBy(() -> RoundService.normalizeSelection(new RecipientSelection(null, List.of())))
                .isInstanceOf(ApiFailure.class);
        assertThatThrownBy(() -> RoundService.normalizeSelection(new RecipientSelection(List.of(), null)))
                .isInstanceOf(ApiFailure.class);
        var empty = new RecipientSelection(List.of(), List.of());
        assertThat(RoundService.normalizeSelection(empty)).isEqualTo(empty);
    }

    @Test
    void rejectsNullAudienceIdsBeforeBuildingSqlArrays() {
        assertThatThrownBy(() -> RoundService.normalizeSelection(new RecipientSelection(
                Arrays.asList((UUID) null), List.of())))
                .isInstanceOf(ApiFailure.class)
                .hasMessageContaining("Choose at least one accepted friend");
    }
}
