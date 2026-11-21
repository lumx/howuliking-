package app.howuliking.media;

import java.text.Normalizer;
import java.util.Arrays;
import java.util.Locale;

import app.howuliking.ApiFailure;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;

@Service
public class ContentScreeningService {
    private final OpenModerateClient scanner;
    private final String[] screenedTerms;

    public ContentScreeningService(OpenModerateClient scanner,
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
        if (!scanner.isSafe(jpeg)) {
            throw new ApiFailure(HttpStatus.UNPROCESSABLE_CONTENT, "PHOTO_FLAGGED", "Choose a different photo.");
        }
    }

    private static String normalize(String value) {
        return Normalizer.normalize(value, Normalizer.Form.NFKC).toLowerCase(Locale.ROOT)
                .replaceAll("[^\\p{L}\\p{N}]+", " ").strip();
    }
}
