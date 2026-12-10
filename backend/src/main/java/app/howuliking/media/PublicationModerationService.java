package app.howuliking.media;

import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HexFormat;
import java.util.Map;
import java.util.TreeMap;
import java.util.UUID;

import app.howuliking.ApiFailure;
import app.howuliking.generated.model.ModerationRuleSurface;
import app.howuliking.generated.model.QueuedRoundInput;
import app.howuliking.rounds.RoundText;
import io.micrometer.core.instrument.MeterRegistry;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.ObjectMapper;

/**
 * Synchronous publication gate for the severe-content prototype.
 *
 * Model calls happen in {@link #prepareText(ModerationRuleSurface, Map)} while any
 * caller transaction is suspended. The publication transaction only checks
 * the bounded decision recorded for the exact content key. Consequently a
 * changed template revision, replay, or stale upload cannot reuse a decision
 * for different material.
 */
@Service
public class PublicationModerationService {
    private static final int MAX_REASON_LENGTH = 64;

    private final JdbcClient jdbc;
    private final ObjectMapper json;
    private final ShadowTextClient text;
    private final MeterRegistry meters;
    private final ShadowMetrics metrics;
    private final boolean enabled;
    @Value("${rating.moderation.async:false}")
    private boolean async;

    PublicationModerationService(JdbcClient jdbc, ObjectMapper json, ShadowTextClient text, MeterRegistry meters, ShadowMetrics metrics,
            @Value("${rating.moderation-enforcement.enabled:false}") boolean enabled) {
        this.jdbc = jdbc;
        this.json = json;
        this.text = text;
        this.meters = meters;
        this.metrics = metrics;
        this.enabled = enabled;
    }

    public boolean enabled() {
        return !async && enabled;
    }

    /**
     * Prepare an exact text decision outside the publication transaction.
     * The result is deliberately not returned to callers as a user-facing
     * reason; only the bounded reason is retained for operations.
     */
    @Transactional(propagation = Propagation.NOT_SUPPORTED)
    public void prepareText(ModerationRuleSurface surface, Map<String, ?> fields) {
        if (!enabled()) return;
        String key = contentKey(fields);
        var prior = jdbc.sql("""
                select decision from moderation_enforcement_decisions
                where surface=:surface and subject_key=:subject and policy_version=:policy
                """).param("surface", surface.getValue()).param("subject", key).param("policy", textPolicy())
                .query(String.class).optional();
        // Stable allow/block receipts avoid reloading a saturated provider on retries.
        if (prior.isPresent() && !prior.get().equals("incomplete")) return;
        ShadowTextClient.Result result = text.enabled()
                ? metrics.check(surface == ModerationRuleSurface.ROUND ? "round_publication_text" : "template_publication_text",
                        () -> text.classify(fields), ShadowTextClient.Result::metricOutcome)
                : ShadowTextClient.Result.incomplete("provider_disabled");
        recordText(surface, key, result);
    }

    /** Require a decision prepared for this exact content. Call from the write transaction. */
    public void requireTextAllowed(ModerationRuleSurface surface, Map<String, ?> fields) {
        if (!enabled()) return;
        requireDecision(surface.getValue(), contentKey(fields), textPolicy());
    }

    /**
     * Persist a photo decision only while the worker still owns the lease.
     * No OCR or provider call is made by this method.
     */
    @Transactional(propagation = Propagation.NOT_SUPPORTED)
    public boolean recordPhoto(UUID uploadId, UUID claimToken, ShadowModeration.PhotoEvaluation evaluation, QueuedRoundInput intention) {
        if (!enabled()) return true;
        String decision = evaluation.decision();
        String reason = boundedReason(evaluation.reason());
        String details;
        try {
            var observation = new TreeMap<String, Object>();
            observation.put("checks", evaluation.checks());
            if (intention != null) {
                var round = new RoundText(intention.getTitle(), intention.getQuestions());
                observation.put("roundTextKey", contentKey(Map.of("title", round.title(), "questions", round.questions())));
            }
            details = json.writeValueAsString(observation);
        } catch (RuntimeException failure) {
            throw new IllegalStateException("Unable to encode moderation decision", failure);
        }
        int written = jdbc.sql("""
                insert into moderation_enforcement_decisions
                    (surface, subject_key, policy_version, text_model, decision, reason, details)
                select 'PHOTO', :subject, :policy, :model, :decision, :reason, cast(:details as jsonb)
                from media_uploads where id=:id and claim_id=:claim
                    and status='PROCESSING' and next_attempt_at > clock_timestamp()
                on conflict (surface, subject_key, policy_version) do update set
                    text_model=excluded.text_model, decision=excluded.decision, reason=excluded.reason,
                    details=excluded.details, recorded_at=clock_timestamp()
                where moderation_enforcement_decisions.decision = 'incomplete'
                   or excluded.decision = 'would_block'
                """).param("id", uploadId).param("claim", claimToken).param("subject", claimToken.toString())
                .param("policy", photoPolicy()).param("model", text.model()).param("decision", decision)
                .param("reason", reason).param("details", details).update();
        if (written == 1) count("PHOTO", decision, reason);
        return written == 1;
    }

    /** The image veto remains the existing PHOTO_FLAGGED contract. */
    public void requirePhotoTextAllowed(ShadowModeration.PhotoEvaluation evaluation) {
        if (!enabled()) return;
        if (evaluation.imageVeto()) return;
        if (evaluation.decision().equals("would_block")) {
            throw blocked();
        }
        if (evaluation.decision().equals("incomplete")) {
            throw unavailable();
        }
    }

    /** Require a completed enforcement decision for a previously approved asset. */
    public void requirePhotoAsset(UUID assetId, Map<String, ?> queuedFields) {
        if (!enabled()) return;
        var result = jdbc.sql("""
                select decision, details->>'roundTextKey' as round_key from moderation_enforcement_decisions
                where surface='PHOTO' and subject_key=:asset and policy_version=:policy
                """).param("asset", assetId.toString()).param("policy", photoPolicy())
                .query((row, index) -> new PhotoReceipt(row.getString(1), row.getString(2))).optional();
        if (result.isEmpty()) throw unavailable();
        var receipt = result.get();
        if (receipt.decision().equals("would_block")) throw blocked();
        if (!receipt.decision().equals("would_allow")
                || (queuedFields != null && !contentKey(queuedFields).equals(receipt.roundKey()))) throw unavailable();
    }

    private record PhotoReceipt(String decision, String roundKey) {}

    String contentKey(Map<String, ?> fields) {
        try {
            // TreeMap stabilizes field order without retaining the submitted material.
            byte[] material = json.writeValueAsBytes(new TreeMap<>(fields));
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(material));
        } catch (NoSuchAlgorithmException impossible) {
            throw new IllegalStateException(impossible);
        } catch (RuntimeException failure) {
            throw new IllegalStateException("Unable to fingerprint moderation material", failure);
        }
    }

    private void recordText(ModerationRuleSurface surface, String key, ShadowTextClient.Result result) {
        String reason = boundedReason(result.reason());
        int written = jdbc.sql("""
                insert into moderation_enforcement_decisions
                    (surface, subject_key, policy_version, text_model, decision, reason)
                values (:surface, :subject, :policy, :model, :decision, :reason)
                on conflict (surface, subject_key, policy_version) do update set
                    text_model=excluded.text_model, decision=excluded.decision, reason=excluded.reason,
                    details='{}'::jsonb, recorded_at=clock_timestamp()
                where moderation_enforcement_decisions.decision = 'incomplete'
                   or excluded.decision = 'would_block'
                """).param("surface", surface.getValue()).param("subject", key).param("policy", textPolicy())
                .param("model", text.model()).param("decision", result.decision()).param("reason", reason).update();
        if (written == 1) count(surface.getValue(), result.decision(), reason);
    }

    private void requireDecision(String surface, String key, String policy) {
        var result = jdbc.sql("""
                select decision from moderation_enforcement_decisions
                where surface=:surface and subject_key=:subject and policy_version=:policy
                """).param("surface", surface).param("subject", key).param("policy", policy)
                .query(String.class).optional();
        if (result.filter("would_block"::equals).isPresent()) throw blocked();
        if (result.filter("would_allow"::equals).isEmpty()) throw unavailable();
    }

    private void count(String surface, String decision, String reason) {
        meters.counter("rating.moderation.enforcement.decisions", "surface", surface,
                "decision", decision, "reason", reason).increment();
    }

    private String textPolicy() {
        return text.enforcementPolicyVersion();
    }

    private String photoPolicy() {
        return text.photoPolicyVersion();
    }

    private static String boundedReason(String value) {
        if (value == null || value.isBlank()) return "unknown";
        String reason = value.replaceAll("[^A-Za-z0-9_-]", "_");
        return reason.length() <= MAX_REASON_LENGTH ? reason : reason.substring(0, MAX_REASON_LENGTH);
    }

    private static ApiFailure blocked() {
        return new ApiFailure(HttpStatus.UNPROCESSABLE_CONTENT, "CONTENT_MODERATION_BLOCKED",
                "This content cannot be shared.");
    }

    private static ApiFailure unavailable() {
        return new ApiFailure(HttpStatus.SERVICE_UNAVAILABLE, "CONTENT_MODERATION_UNAVAILABLE",
                "Content checks are temporarily unavailable. Try again shortly.");
    }

}
