package app.howuliking.media;

import java.nio.file.Path;
import java.text.Normalizer;
import java.util.Arrays;
import java.util.Locale;

import app.howuliking.ApiFailure;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;

@Service
public class ContentScreeningService {
    public enum TextSurface { ROUND, TEMPLATE }
    private static final Logger log = LoggerFactory.getLogger(ContentScreeningService.class);
    private final boolean logShadowRejections;
    private final OpenModerateClient scanner;
    private final String[] screenedTerms;

    public ContentScreeningService(OpenModerateClient scanner,
            @Value("${rating.screened-terms}") String screenedTerms,
            @Value("${rating.moderation-shadow.enabled}") boolean logShadowRejections) {
        this.logShadowRejections = logShadowRejections;
        this.scanner = scanner;
        this.screenedTerms = Arrays.stream(screenedTerms.split(",")).map(ContentScreeningService::normalize)
                .filter(term -> !term.isEmpty()).toArray(String[]::new);
    }

    public void checkText(TextSurface surface, String... values) {
        for (String value : values) {
            if (value == null) {
                continue;
            }
            String normalized = normalize(value);
            for (int i = 0; i < screenedTerms.length; i++) {
                if (!normalized.contains(screenedTerms[i])) continue;
                if (logShadowRejections) {
                    log.atInfo().addKeyValue("surface", surface.name()).addKeyValue("reason", "TEXT_FLAGGED")
                            .addKeyValue("configuredRule", i + 1).log("Configured moderation phrase rejected");
                }
                throw new ApiFailure(HttpStatus.UNPROCESSABLE_CONTENT, "TEXT_FLAGGED",
                        "Keep your questions focused on things and experiences.");
            }
        }
    }

    ImageObservation checkPhoto(Path jpeg) {
        ImageObservation observation = scanner.observe(jpeg);
        if (observation == null) throw new IllegalStateException("Image moderation returned no decision");
        return observation;
    }

    void rejectPhoto(ImageObservation observation) {
        if (!observation.safe()) {
            throw new ApiFailure(HttpStatus.UNPROCESSABLE_CONTENT, "PHOTO_FLAGGED", "Choose a different photo.");
        }
    }

    private static String normalize(String value) {
        return Normalizer.normalize(value, Normalizer.Form.NFKC).toLowerCase(Locale.ROOT)
                .replaceAll("[^\\p{L}\\p{N}]+", " ").strip();
    }
}
