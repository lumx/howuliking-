package app.howuliking.media;

import java.nio.file.Path;
import java.text.Normalizer;
import java.util.Arrays;
import java.util.Locale;
import java.util.UUID;

import app.howuliking.ApiFailure;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

@Service
public class ContentScreeningService {
    public enum TextSurface { ROUND, TEMPLATE }
    private static final Logger log = LoggerFactory.getLogger(ContentScreeningService.class);
    private final boolean logShadowRejections;
    private final boolean observeOnly;
    private final JdbcClient jdbc;
    private final OpenModerateClient scanner;
    private final String[] screenedTerms;

    public ContentScreeningService(OpenModerateClient scanner, JdbcClient jdbc,
            @Value("${rating.screened-terms}") String screenedTerms,
            @Value("${rating.moderation-shadow.enabled}") boolean logShadowRejections,
            @Value("${rating.moderation.observe-only:false}") boolean observeOnly) {
        this.observeOnly = observeOnly;
        this.jdbc = jdbc;
        this.logShadowRejections = logShadowRejections;
        this.scanner = scanner;
        this.screenedTerms = Arrays.stream(screenedTerms.split(",")).map(ContentScreeningService::normalize)
                .filter(term -> !term.isEmpty()).toArray(String[]::new);
    }

    public boolean checkText(TextSurface surface, String... values) {
        for (String value : values) {
            if (value == null) {
                continue;
            }
            String normalized = normalize(value);
            for (int i = 0; i < screenedTerms.length; i++) {
                if (!normalized.contains(screenedTerms[i])) continue;
                if (observeOnly) return true;
                if (logShadowRejections) {
                    log.atInfo().addKeyValue("surface", surface.name()).addKeyValue("reason", "TEXT_FLAGGED")
                            .addKeyValue("configuredRule", i + 1).log("Configured moderation phrase rejected");
                }
                throw new ApiFailure(HttpStatus.UNPROCESSABLE_CONTENT, "TEXT_FLAGGED",
                        "Keep your questions focused on things and experiences.");
            }
        }
        return false;
    }

    public boolean observingText() {
        return observeOnly;
    }

    /** Participates in the publication or shared-template edit transaction. */
    public void recordText(TextSurface surface, UUID id, boolean flagged) {
        if (!observeOnly) return;
        String table = switch (surface) {
            case ROUND -> "rounds";
            case TEMPLATE -> "templates";
        };
        String outcome = flagged ? "flag" : "allow";
        jdbc.sql("update " + table + """
                 set text_moderation_at=clock_timestamp(),
                     text_moderation_result=jsonb_build_object(
                         'version',1,'provider','configured_terms','outcome',cast(:outcome as text))
                 where id=:id
                """).param("id", id).param("outcome", outcome).update();
        TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
            @Override
            public void afterCommit() {
                log.atInfo().addKeyValue("surface", surface.name()).addKeyValue("outcome", outcome)
                        .log("Moderation observation recorded");
            }
        });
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
