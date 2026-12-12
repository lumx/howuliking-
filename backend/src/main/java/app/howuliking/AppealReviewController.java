package app.howuliking;

import java.util.UUID;
import app.howuliking.generated.api.AppealReviewApi;
import app.howuliking.generated.model.AppealMaterial;
import app.howuliking.generated.model.AppealVerdict;
import app.howuliking.generated.model.ReviewBacklog;
import org.springframework.core.io.ByteArrayResource;
import org.springframework.core.io.Resource;
import org.springframework.http.CacheControl;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.RestController;

@RestController
class AppealReviewController implements AppealReviewApi {
    private final AppealReviews reviews;
    private final ModerationController moderation;

    AppealReviewController(AppealReviews reviews, ModerationController moderation) {
        this.reviews = reviews;
        this.moderation = moderation;
    }

    @Override
    public ResponseEntity<ReviewBacklog> pendingReviews() {
        moderation.requireMfaReviewer();
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(reviews.queue());
    }

    @Override
    public ResponseEntity<AppealMaterial> inspectAppeal(UUID id) {
        moderation.requireMfaReviewer();
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(reviews.detail(id));
    }

    @Override
    public ResponseEntity<Resource> inspectAppealPhoto(UUID id) {
        moderation.requireMfaReviewer();
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).contentType(MediaType.IMAGE_JPEG)
                .body(new ByteArrayResource(reviews.photo(id)));
    }

    @Override
    public ResponseEntity<Void> decideAppeal(UUID id, AppealVerdict verdict) {
        moderation.requireMfaReviewer();
        reviews.resolve(id, verdict.getOutcome().name(), verdict.getReason());
        return ResponseEntity.noContent().build();
    }

    @Override
    public ResponseEntity<Void> retryExhaustedReview(UUID id) {
        moderation.requireMfaReviewer();
        if (!reviews.retry(id)) throw CreatorDecisions.unavailable();
        return ResponseEntity.noContent().build();
    }
}
