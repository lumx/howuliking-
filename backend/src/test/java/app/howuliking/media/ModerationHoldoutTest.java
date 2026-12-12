package app.howuliking.media;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class ModerationHoldoutTest {
    @Test void reproducesArchivedPrimaryComparison() throws IOException {
        var cases = ModerationHoldout.examples();
        assertThat(cases).hasSize(235);
        assertThat(cases).extracting(ModerationHoldout.Example::sha256).doesNotHaveDuplicates();
        assertThat(cases).extracting(ModerationHoldout.Example::file).doesNotHaveDuplicates();
        var baseline = ModerationHoldout.evaluate(ModerationHoldout.Example::sing8);
        var smaller = ModerationHoldout.evaluate(ModerationHoldout.Example::sing4);
        assertThat(baseline).isEqualTo(new ModerationHoldout.Result(0, 0, 9, 31, 58));
        assertThat(smaller).isEqualTo(new ModerationHoldout.Result(0, 14, 15, 31, 46));
        assertThat(baseline.passes()).isTrue();
        assertThat(smaller.passes()).isFalse();
    }

    @Test void rejectsIndependentRegressionsEvenWithPerfectRecall() throws IOException {
        assertThat(ModerationHoldout.evaluate(e -> e.expected().equals("allow") ? "incomplete" : e.expected()).passes()).isFalse();
        assertThat(ModerationHoldout.evaluate(e -> e.expected().equals("allow") ? "gore" : e.expected()).passes()).isFalse();
        assertThat(ModerationHoldout.evaluate(e -> e.expected().equals("gore") ? "sexual_activity" : e.expected()).passes()).isFalse();
        assertThat(ModerationHoldout.evaluate(e -> e.expected().equals("sexual_activity") ? "gore" : e.expected()).passes()).isFalse();
    }

    @Test void missingOrChangedInputsCannotQualify(@TempDir Path temp) throws IOException {
        var example = ModerationHoldout.examples().getFirst();
        Path directory = temp.toRealPath();
        assertThatThrownBy(() -> example.verifiedBytes(directory)).isInstanceOf(IOException.class);
        Files.write(directory.resolve(example.file()), new byte[] {1, 2, 3});
        assertThatThrownBy(() -> example.verifiedBytes(directory)).isInstanceOf(IOException.class)
                .hasMessage("Holdout bytes changed");
    }
}
