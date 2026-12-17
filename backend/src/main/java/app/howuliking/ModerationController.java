package app.howuliking;

import java.util.List;
import java.util.UUID;

import app.howuliking.generated.api.ModerationApi;
import app.howuliking.generated.model.DataExportReferralResolution;
import app.howuliking.generated.model.DataExportStatus;
import app.howuliking.generated.model.ModerationFlagPage;
import app.howuliking.generated.model.ModerationRulesEvaluation;
import app.howuliking.generated.model.ModerationRulesPreview;
import app.howuliking.generated.model.ModerationRulesPreviewInput;
import app.howuliking.generated.model.ModerationRulesState;
import app.howuliking.generated.model.ModerationRulesUpdate;
import app.howuliking.generated.model.QueueReport;
import app.howuliking.generated.model.ReportInput;
import app.howuliking.generated.model.ReportPage;
import app.howuliking.generated.model.ReportResolution;
import app.howuliking.generated.model.ReportReview;
import app.howuliking.generated.model.MediaVariant;
import org.springframework.core.io.Resource;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.RestController;

@RestController
class ModerationController implements ModerationApi {
    private final ReportQueue queue;
    private final ReportReviews reviews;
    private final ReportDecisions decisions;
    private final ModerationRules rules;
    private final ModerationSupport assistance;
    private final ReportIntake intake;

    ModerationController(ReportQueue queue,
            ReportReviews reviews,
            ReportDecisions decisions,
            ModerationRules rules,
            ModerationSupport assistance,
            ReportIntake intake) {
        this.queue = queue;
        this.reviews = reviews;
        this.decisions = decisions;
        this.rules = rules;
        this.assistance = assistance;
        this.intake = intake;
    }

    @Override
    public ResponseEntity<List<DataExportStatus>> listDataExportReferrals() {
        return ResponseEntity.ok().cacheControl(DataExports.privateResponse()).body(assistance.referrals());
    }

    @Override
    public ResponseEntity<Void> allowDataExportRetry(UUID id, DataExportReferralResolution body) {
        assistance.allowDataExportRetry(id);
        return ResponseEntity.noContent().build();
    }

    @Override
    public ResponseEntity<Void> deleteVerifiedAccount(UUID id) {
        assistance.deleteVerifiedAccount(id);
        return ResponseEntity.noContent().build();
    }

    @Override
    public ResponseEntity<Void> submitReport(ReportInput input, UUID idempotencyKey) {
        intake.submit(new ReportIntake.Submission(input.getTargetType(), input.getTargetId(),
                Boolean.TRUE.equals(input.getRoundPhoto()), input.getCategory(), input.getReason()), idempotencyKey);
        return ResponseEntity.noContent().build();
    }

    @Override
    public ResponseEntity<ReportPage> pageReports(String cursor) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(queue.casePage(cursor, ReportQueue.QueueSource.ALL));
    }

    @Override
    public ResponseEntity<ModerationRulesState> getModerationRules(Long revision) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(rules.getModerationRules(revision));
    }

    @Override
    public ResponseEntity<ModerationRulesState> activateModerationRules(ModerationRulesUpdate input) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(rules.activateModerationRules(input));
    }

    @Override
    public ResponseEntity<ModerationRulesPreview> previewModerationRules(ModerationRulesPreviewInput input) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(rules.previewModerationRules(input));
    }

    @Override
    public ResponseEntity<ModerationRulesEvaluation> evaluateModerationRules(ModerationRulesUpdate input) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(rules.evaluateModerationRules(input));
    }

    @Override
    public ResponseEntity<ModerationFlagPage> pageModerationFlags(String cursor) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(queue.flagPage(cursor, false));
    }

    @Override
    public ResponseEntity<QueueReport> openModerationFlag(UUID id) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(queue.openModerationFlag(id));
    }

    @Override
    public ResponseEntity<ReportReview> reviewReport(UUID id) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(reviews.reviewCase(id).preview());
    }

    @Override
    public ResponseEntity<Resource> reviewReportPhoto(UUID id, MediaVariant variant) {
        return ReviewPhoto.response(reviews.photo(id, variant == MediaVariant.THUMBNAIL));
    }

    @Override
    public ResponseEntity<Void> resolveReport(UUID id, ReportResolution payload) {
        decisions.decide(id, new ReportDecisions.Resolution(payload.getAction(), payload.getReviewBatchId(),
                payload.getPolicyReason(), Boolean.TRUE.equals(payload.getRemoveSharedPhoto())),
                new ReviewDesk.Decision(ReviewDesk.Action.valueOf(payload.getAction().name()),
                        null, "", java.util.Map.of(), false));
        return ResponseEntity.noContent().build();
    }
}
