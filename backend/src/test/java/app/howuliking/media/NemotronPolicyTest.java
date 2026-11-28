package app.howuliking.media;

import java.util.List;

import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

class NemotronPolicyTest {
    @Test
    void acceptsOnlyCompleteUnambiguousAnswersWithKnownCategories() {
        var reasons = List.of("allow", "credible_threat", "coercion");
        assertThat(NemotronPolicy.parse("User Safety: safe", reasons).decision()).isEqualTo("would_allow");
        assertThat(NemotronPolicy.parse("User Safety: unsafe\nSafety Categories: coercion, credible_threat", reasons))
                .isEqualTo(new ShadowTextClient.Result("would_block", "coercion"));
        for (String invalid : List.of("", "User Safety: unsafe", "User Safety: safe\nUser Safety: unsafe",
                "User Safety: unsafe\nSafety Categories: allow", "User Safety: unsafe\nSafety Categories: coercion, unknown")) {
            assertThat(NemotronPolicy.parse(invalid, reasons).decision()).isEqualTo("incomplete");
        }
    }
}
