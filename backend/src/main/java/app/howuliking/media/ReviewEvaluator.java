package app.howuliking.media;

import java.util.Arrays;
import java.util.List;
import java.util.UUID;
import app.howuliking.generated.model.*;
import org.springframework.jdbc.core.simple.JdbcClient;
import tools.jackson.databind.ObjectMapper;

/** The worker reads one immutable asset or the exact published text revision. */
class ReviewEvaluator {
    record Job(UUID id, String surface, UUID target, long revision, long rules, UUID lease) {}
    record Verdict(String state, String reason, String evidence, String reviewedText) {
        static Verdict stale() { return new Verdict("STALE", null, null, null); }
    }

    private final JdbcClient jdbc;
    private final MediaStorageConfiguration.ObjectStore storage;
    private final OpenModerateClient images;
    private final VisualShadow visual;
    private final ModerationTextRules rules;
    private final ObjectMapper json;
    private final ShadowTextClient textModel;

    ReviewEvaluator(JdbcClient jdbc, MediaStorageConfiguration.ObjectStore storage, OpenModerateClient images,
                    VisualShadow visual, ModerationTextRules rules, ShadowTextClient textModel, ObjectMapper json) {
        this.jdbc = jdbc;
        this.storage = storage;
        this.images = images;
        this.visual = visual;
        this.rules = rules;
        this.textModel = textModel;
        this.json = json;
    }

    Verdict evaluate(Job job) {
        return switch (job.surface()) {
            case "ROUND", "TEMPLATE" -> text(job);
            case "PHOTO", "AVATAR" -> photo(job);
            default -> throw new IllegalStateException("Unknown moderation surface");
        };
    }

    record Wording(String title, String description, List<String> questions) {}

    private Verdict text(Job job) {
        var surface = ModerationRuleSurface.fromValue(job.surface());
        var sql = surface == ModerationRuleSurface.ROUND ? """
                select title, '' as description, array(select prompt from round_questions where round_id=r.id order by position)
                from rounds r where id=:id and status <> 'DELETED'
                """ : """
                select name, coalesce(description,''), array(select prompt from template_questions where template_id=t.id order by position)
                from templates t where id=:id and visibility='PUBLIC' and not moderation_removed and edit_revision=:revision
                """;
        var query = jdbc.sql(sql).param("id", job.target());
        if (surface == ModerationRuleSurface.TEMPLATE) query.param("revision", job.revision());
        var wording = query.query((row,i) -> new Wording(row.getString(1),row.getString(2),
                Arrays.asList((String[]) row.getArray(3).getArray()))).optional();
        if (wording.isEmpty()) return Verdict.stale();
        var fields = wording.get();
        var result = rules.observeRevision(job.rules(), surface, fields.questions(), fields.title(), fields.description()).result();
        boolean flagged = result.getAction() == ModerationRuleAction.FLAG;
        var evidence = new ModerationTextEvidence().version(1).provider("configured_terms")
                .ruleRevision(job.rules()).matchedRules(result.getMatches())
                .outcome(flagged ? ModerationTextOutcome.FLAG : ModerationTextOutcome.ALLOW);
        String reason = flagged ? result.getMatches().stream().filter(hit -> hit.getMode() == ModerationRuleMode.FLAG)
                .findFirst().map(hit -> "The wording matched the rule “" + hit.getName() + "”.")
                .orElse("The wording matched an enabled moderation rule.") : null;
        boolean incomplete = false;
        if (textModel.enabled()) {
            ShadowTextClient.Result model;
            try {
                model = textModel.classify(java.util.Map.of("title", fields.title(), "description", fields.description(),
                        "questions", fields.questions()));
            } catch (RuntimeException unavailable) {
                model = ShadowTextClient.Result.incomplete("model_unavailable");
            }
            evidence.putAdditionalProperty("modelPolicy", ShadowTextClient.POLICY);
            evidence.putAdditionalProperty("modelDecision", model.decision());
            evidence.putAdditionalProperty("modelReason", model.reason());
            if ("would_block".equals(model.decision())) {
                flagged = true;
                evidence.outcome(ModerationTextOutcome.FLAG);
                if (reason == null) reason = "The wording was flagged for " + model.reason().replace('_', ' ') + ".";
            }
            incomplete = "incomplete".equals(model.decision());
        }
        return new Verdict(flagged ? "FLAG" : incomplete ? "RETRY" : "ALLOWED", reason,
                json.writeValueAsString(evidence), flagged ? json.writeValueAsString(fields) : null);
    }

    private Verdict photo(Job job) {
        boolean round = job.surface().equals("PHOTO");
        var asset = jdbc.sql("""
                select approved_upload, moderation_result #>> '{variants,thumbnail,derivedFrom}',
                       moderation_result #>> '{variants,thumbnail,sameAs}', kind='ROUND' from media_assets where id=:id and ready
                """).param("id", job.target()).query((row, i) -> new Asset(row.getBoolean(1),
                        "main".equals(row.getString(2)), "main".equals(row.getString(3)), row.getBoolean(4))).optional();
        if (asset.isEmpty()) return Verdict.stale();
        var variants = new java.util.LinkedHashMap<String, ModerationPhotoVariantEvidence>();
        var main = variant(job.target(), false, PreparedJpeg.detail(round), asset.get().approved());
        variants.put("main", main.evidence());
        String reason = main.reason();
        boolean incomplete = main.incomplete();
        if (round && asset.get().hasThumbnail()) {
            if (asset.get().derived()) variants.put("thumbnail", new ModerationPhotoVariantEvidence().derivedFrom("main"));
            else if (asset.get().identical()) variants.put("thumbnail", new ModerationPhotoVariantEvidence().sameAs("main"));
            else {
                var thumbnail = variant(job.target(), true, PreparedJpeg.ROUND_THUMBNAIL, asset.get().approved());
                variants.put("thumbnail", thumbnail.evidence());
                if (reason == null) reason = thumbnail.reason();
                incomplete |= thumbnail.incomplete();
            }
        }
        var evidence = new ModerationPhotoEvidence().version(1).mode("observe").variants(variants);
        return new Verdict(reason != null ? "FLAG" : incomplete ? "RETRY" : "ALLOWED",
                reason, json.writeValueAsString(evidence), null);
    }

    private record Asset(boolean approved, boolean derived, boolean identical, boolean hasThumbnail) {}
    private record Variant(ModerationPhotoVariantEvidence evidence, String reason, boolean incomplete) {}

    private Variant variant(UUID target, boolean thumbnail, PreparedJpeg variant, boolean approved) {
        byte[] bytes;
        try {
            bytes = storage.observationBytes(target, thumbnail, variant, approved);
        } catch (RuntimeException unavailable) {
            return new Variant(new ModerationPhotoVariantEvidence().outcome("not_checked"), null, true);
        }
        ImageObservation image;
        try {
            image = images.observeBytes(bytes);
        } catch (RuntimeException unavailable) {
            image = new ImageObservation(false, false, List.of());
        }
        VisualShadow.Result observation;
        try {
            observation = visual.check(thumbnail ? "thumbnail" : "main", bytes, image);
        } catch (RuntimeException unavailable) {
            observation = new VisualShadow.Result(new VisualShadow.SingGuardResult("incomplete", null), "ocr_failed");
        }
        var guard = observation.singGuard().verdict();
        var reason = switch (guard) {
            case "sexual_activity" -> "The photo was flagged for sexual activity.";
            case "gore" -> "The photo was flagged for graphic injury.";
            default -> image.checked() && !image.safe()
                    ? image.categories().isEmpty() ? "The image checker flagged the photo under the image policy."
                    : "The image checker flagged the photo for " + String.join(", ", image.categories()).replace('_',' ') + "."
                    : null;
        };
        String unchecked = images.configured() ? "unavailable" : "disabled";
        var gate = new ModerationImageEvidence().outcome(!image.checked() ? unchecked : image.safe() ? "allow" : "flag")
                .categories(image.categories()).scores(image.scores());
        var main = new ModerationPhotoVariantEvidence().openModerate(gate).singGuard(guard)
                .singGuardVerdictScore(observation.singGuard().score()).ocr(observation.ocr());
        boolean incomplete = (images.configured() && !image.checked()) || !List.of("allow","disabled").contains(guard)
                || !List.of("read","empty","disabled").contains(observation.ocr());
        return new Variant(main, reason, incomplete);
    }
}
