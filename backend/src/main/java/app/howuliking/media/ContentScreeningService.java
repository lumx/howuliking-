package app.howuliking.media;

import java.util.Arrays;
import java.util.List;
import java.util.UUID;

import app.howuliking.AfterCommit;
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
import tools.jackson.databind.ObjectMapper;

@Service
public class ContentScreeningService {
    private static final Logger log = LoggerFactory.getLogger(ContentScreeningService.class);
    private final boolean logShadowRejections;
    private final ModerationMode mode;
    private final JdbcClient jdbc;
    private final ObjectMapper json;
    private final ModerationTextRules rules;

    public ContentScreeningService(JdbcClient jdbc, ObjectMapper json, ModerationTextRules rules,
            @Value("${rating.moderation-shadow.enabled}") boolean logShadowRejections,
            ModerationMode mode) {
        this.mode = mode;
        this.jdbc = jdbc;
        this.logShadowRejections = logShadowRejections;
        this.json = json;
        this.rules = rules;
    }

    public void checkText(ModerationRuleSurface surface, List<String> questions, String... otherFields) {
        if (mode == ModerationMode.PRE_PUBLISH) {
            if (rules.observe(surface, questions, otherFields).result().getAction() == ModerationRuleAction.FLAG)
                throw textFlagged();
            return;
        }
        if (mode.deferred()) return;
        int match = configuredMatch(questions, otherFields);
        if (match < 0) return;
        if (logShadowRejections) {
            log.atInfo().addKeyValue("surface", surface.getValue()).addKeyValue("reason", "TEXT_FLAGGED")
                    .addKeyValue("configuredRule", match + 1).log("Configured moderation phrase rejected");
        }
        throw textFlagged();
    }

    public void checkDiscover(String name, String description, List<String> questions) {
        if (mode == ModerationMode.PRE_PUBLISH && (ModerationTextRules.restrictedInDiscover(name)
                || ModerationTextRules.restrictedInDiscover(description)
                || questions.stream().anyMatch(ModerationTextRules::restrictedInDiscover))) {
            throw new ApiFailure(HttpStatus.UNPROCESSABLE_CONTENT, "TEXT_FLAGGED",
                    "Remove targeted insults before listing this template in Discover.");
        }
    }

    private int configuredMatch(List<String> questions, String... otherFields) {
        var fields = Arrays.copyOf(otherFields, otherFields.length + 1);
        fields[otherFields.length] = String.join(" ", questions);
        return rules.configuredMatch(fields);
    }

    private static ApiFailure textFlagged() {
        return new ApiFailure(HttpStatus.UNPROCESSABLE_CONTENT, "TEXT_FLAGGED",
                "Edit the wording. Avoid threats, abuse and ranking people by their looks.");
    }

    /** Participates in the publication or shared-template edit transaction. */
    public void recordText(ModerationRuleSurface surface, UUID id, List<String> questions, String... otherFields) {
        if (!mode.recordsText()) return;
        boolean flagged;
        var evidence = new ModerationTextEvidence().version(1).provider("configured_terms");
        if (rules.enabled()) {
            var observation = rules.observe(surface, questions, otherFields);
            flagged = observation.result().getAction() == ModerationRuleAction.FLAG;
            if (mode == ModerationMode.PRE_PUBLISH && flagged) throw textFlagged();
            evidence.ruleRevision(observation.revision());
            if (!observation.result().getMatches().isEmpty()) evidence.matchedRules(observation.result().getMatches());
        } else {
            // Observation-only profiles outside the invited beta still use the configured substring list.
            flagged = configuredMatch(questions, otherFields) >= 0;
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
        AfterCommit.register(() -> {
            log.atInfo().addKeyValue("surface", surface.getValue()).addKeyValue("outcome", outcome.getValue())
                    .log("Moderation observation recorded");
        });
    }
}
