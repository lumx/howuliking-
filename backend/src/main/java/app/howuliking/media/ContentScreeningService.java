package app.howuliking.media;

import java.text.Normalizer;
import java.util.Arrays;
import java.util.Locale;

import app.howuliking.ApiFailure;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import software.amazon.awssdk.core.SdkBytes;
import software.amazon.awssdk.core.exception.SdkException;
import software.amazon.awssdk.services.rekognition.RekognitionClient;
import software.amazon.awssdk.services.rekognition.model.DetectModerationLabelsRequest;
import org.springframework.beans.factory.ObjectProvider;

@Service
public class ContentScreeningService {
    private final ObjectProvider<RekognitionClient> scanner;
    private final String[] screenedTerms;

    public ContentScreeningService(ObjectProvider<RekognitionClient> scanner,
            @Value("${rating.screened-terms}") String screenedTerms) {
        this.scanner = scanner;
        this.screenedTerms = Arrays.stream(screenedTerms.split(",")).map(ContentScreeningService::normalize)
                .filter(term -> !term.isEmpty()).toArray(String[]::new);
    }

    public void checkText(String... values) {
        for (String value : values) {
            if (value == null) {
                continue;
            }
            String normalized = normalize(value);
            if (Arrays.stream(screenedTerms).anyMatch(normalized::contains)) {
                throw new ApiFailure(HttpStatus.UNPROCESSABLE_CONTENT, "TEXT_FLAGGED",
                        "Keep your questions focused on things and experiences.");
            }
        }
    }

    void checkPhoto(byte[] jpeg) {
        RekognitionClient client = scanner.getIfAvailable();
        if (client == null) {
            return;
        }
        try {
            var request = DetectModerationLabelsRequest.builder().minConfidence(80.0f)
                    .image(image -> image.bytes(SdkBytes.fromByteArray(jpeg))).build();
            var result = client.detectModerationLabels(request);
            if (!result.moderationLabels().isEmpty()) {
                throw new ApiFailure(HttpStatus.UNPROCESSABLE_CONTENT, "PHOTO_FLAGGED", "Choose a different photo.");
            }
        } catch (SdkException unavailable) {
            throw new ApiFailure(HttpStatus.SERVICE_UNAVAILABLE, "PHOTO_CHECK_UNAVAILABLE",
                    "The photo check is temporarily unavailable. Keep your draft and try again.");
        }
    }

    private static String normalize(String value) {
        return Normalizer.normalize(value, Normalizer.Form.NFKC).toLowerCase(Locale.ROOT)
                .replaceAll("[^\\p{L}\\p{N}]+", " ").strip();
    }
}
