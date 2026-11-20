package app.howuliking;

import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HexFormat;

import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import tools.jackson.databind.ObjectMapper;

@Component
public class WriteReplay {
    private final ObjectMapper json;

    WriteReplay(ObjectMapper json) {
        this.json = json;
    }

    public String fingerprint(Object... fields) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(json.writeValueAsBytes(fields)));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    public static void requireMatch(String recorded, String submitted) {
        // Existing rounds predate fingerprints.
        if (recorded != null && !recorded.equals(submitted)) {
            throw new ApiFailure(HttpStatus.CONFLICT, "IDEMPOTENCY_MISMATCH",
                    "This request was already used with different information.");
        }
    }
}
