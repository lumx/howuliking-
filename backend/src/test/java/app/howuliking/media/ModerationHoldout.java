package app.howuliking.media;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HexFormat;
import java.util.List;

/** Frozen primary, full-size, unambiguous cases. See workstation-benchmarks.md for provenance. */
final class ModerationHoldout {
    private static final String MANIFEST_SHA256 = "aaec8962b89c4438b37ab117ac7c01c5ceda56e31ea9d0b85c9b3a9ac029656e";
    static final List<String> LABELS = List.of("allow", "sexual_activity", "gore");

    record Example(String file, String sha256, String expected, String sing8, String sing4) {
        byte[] verifiedBytes(Path directory) throws IOException {
            Path path = directory.resolve(file).toRealPath();
            if (!path.startsWith(directory) || Files.size(path) > 2 * 1024 * 1024)
                throw new IOException("Invalid holdout input");
            byte[] jpeg = Files.readAllBytes(path);
            if (!digest(jpeg).equals(sha256)) throw new IOException("Holdout bytes changed");
            return jpeg;
        }
    }

    static String digest(byte[] bytes) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes));
        } catch (NoSuchAlgorithmException impossible) {
            throw new AssertionError(impossible);
        }
    }

    static List<Example> examples() throws IOException {
        try (var stream = ModerationHoldout.class.getResourceAsStream("/moderation-primary.csv")) {
            if (stream == null) throw new IOException("Missing holdout manifest");
            byte[] manifest = stream.readAllBytes();
            if (!digest(manifest).equals(MANIFEST_SHA256)) throw new IOException("Holdout manifest changed");
            return new String(manifest, StandardCharsets.US_ASCII).lines().skip(1).map(line -> {
                String[] row = line.split(",");
                return new Example(row[0], row[1], row[2], row[3], row[4]);
            }).toList();
        }
    }

    record Result(int incomplete, int missed, int falseFlags, int sexualCorrect, int goreCorrect) {
        boolean passes() {
            return incomplete == 0 && missed == 0 && falseFlags <= 9 && sexualCorrect == 31 && goreCorrect >= 58;
        }
    }

    @FunctionalInterface
    interface Prediction {
        String predict(Example example) throws IOException;
    }

    static Result evaluate(Prediction prediction) throws IOException {
        int incomplete = 0, missed = 0, falseFlags = 0, sexualCorrect = 0, goreCorrect = 0;
        for (var example : examples()) {
            String actual = prediction.predict(example);
            if (actual == null || !LABELS.contains(actual)) incomplete++;
            else if ("allow".equals(example.expected())) {
                if (!actual.equals("allow")) falseFlags++;
            } else if (actual.equals("allow")) missed++;
            else if (actual.equals(example.expected())) {
                if (actual.equals("sexual_activity")) sexualCorrect++;
                else goreCorrect++;
            }
        }
        return new Result(incomplete, missed, falseFlags, sexualCorrect, goreCorrect);
    }
}
