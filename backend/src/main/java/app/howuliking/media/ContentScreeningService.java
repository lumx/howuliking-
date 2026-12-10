package app.howuliking.media;

import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.UUID;

import app.howuliking.ApiFailure;
import app.howuliking.generated.model.ModerationRuleAction;
import app.howuliking.generated.model.ModerationRuleSurface;
import app.howuliking.generated.model.ModerationTextEvidence;
import app.howuliking.generated.model.ModerationTextOutcome;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import tools.jackson.databind.ObjectMapper;

@Service
public class ContentScreeningService {
    private static final Logger log = LoggerFactory.getLogger(ContentScreeningService.class);
    private final boolean logShadowRejections;
    private final boolean observeOnly;
    @Value("${rating.moderation.async:false}")
    private boolean async;
    private final JdbcClient jdbc;
    private final OpenModerateClient scanner;
    private final ObjectMapper json;
    private final ModerationTextRules rules;

    public ContentScreeningService(OpenModerateClient scanner, JdbcClient jdbc, ObjectMapper json, ModerationTextRules rules,
            @Value("${rating.moderation-shadow.enabled}") boolean logShadowRejections,
            @Value("${rating.moderation.observe-only:false}") boolean observeOnly) {
        this.observeOnly = observeOnly;
        this.jdbc = jdbc;
        this.logShadowRejections = logShadowRejections;
        this.scanner = scanner;
        this.json = json;
        this.rules = rules;
    }

    public void checkText(ModerationRuleSurface surface, String... values) {
        if (async || observeOnly) return;
        int match = rules.configuredMatch(values);
        if (match < 0) return;
        if (logShadowRejections) {
            log.atInfo().addKeyValue("surface", surface.getValue()).addKeyValue("reason", "TEXT_FLAGGED")
                    .addKeyValue("configuredRule", match + 1).log("Configured moderation phrase rejected");
        }
        throw new ApiFailure(HttpStatus.UNPROCESSABLE_CONTENT, "TEXT_FLAGGED",
                "Keep your questions focused on things and experiences.");
    }

    public boolean observingText() {
        return !async && observeOnly;
    }

    /** Participates in the publication or shared-template edit transaction. */
    public void recordText(ModerationRuleSurface surface, UUID id, List<String> questions, String... otherFields) {
        if (async || !observeOnly) return;
        boolean flagged;
        var evidence = new ModerationTextEvidence().version(1).provider("configured_terms");
        if (rules.enabled()) {
            var observation = rules.observe(surface, questions, otherFields);
            flagged = observation.result().getAction() == ModerationRuleAction.FLAG;
            evidence.ruleRevision(observation.revision());
            if (!observation.result().getMatches().isEmpty()) evidence.matchedRules(observation.result().getMatches());
        } else {
            // Observation-only profiles outside the invited beta still use the configured substring list.
            var fields = new ArrayList<>(Arrays.asList(otherFields));
            fields.add(String.join(" ", questions));
            flagged = rules.configuredMatch(fields.toArray(String[]::new)) >= 0;
        }
        String table = switch (surface) {
            case ROUND -> "rounds";
            case TEMPLATE -> "templates";
        };
        var outcome = flagged ? ModerationTextOutcome.FLAG : ModerationTextOutcome.ALLOW;
        evidence.outcome(outcome);
        jdbc.sql("update " + table + """
                 set text_moderation_at=clock_timestamp(),
                     text_moderation_result=cast(:evidence as jsonb)
                 where id=:id
                """).param("id", id).param("evidence", json.writeValueAsString(evidence)).update();
        TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
            @Override
            public void afterCommit() {
                log.atInfo().addKeyValue("surface", surface.getValue()).addKeyValue("outcome", outcome.getValue())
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
}
