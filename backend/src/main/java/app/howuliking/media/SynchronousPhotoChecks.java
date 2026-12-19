package app.howuliking.media;

import java.nio.file.Path;
import java.util.List;

import app.howuliking.BetaTelemetry;
import app.howuliking.generated.model.MediaUploadFile;
import app.howuliking.media.MediaUploads.Claim;
import org.springframework.stereotype.Component;

/** Inline image screening and optional shadow evaluation for the synchronous profile. */
@Component
record SynchronousPhotoChecks(OpenModerateClient scanner, ShadowModeration shadow, VisualShadow visualShadow,
                              PublicationModerationService publicationModeration, BetaTelemetry telemetry) {
    boolean passes(Claim claim, MediaUploads.Payload payload, Path detail, Path thumbnail) {
        var input = payload.input();
        boolean sameImage = input.getThumbnail() != null && input.getThumbnailCrop() == null
                && sameDescriptor(input.getDetail(), input.getThumbnail());
        ImageObservation detailObservation = moderate(detail);
        ImageObservation thumbnailObservation = null;
        if (thumbnail != null) {
            if (sameImage) thumbnailObservation = detailObservation;
            else if (detailObservation.safe()) thumbnailObservation = moderate(thumbnail);
            else thumbnailObservation = new ImageObservation(false, false, List.of());
        }
        visualShadow.observe(detail, sameImage ? null : thumbnail,
                detailObservation, thumbnailObservation);
        if (publicationModeration.enabled()) {
            var evaluation = shadow.evaluatePhoto(payload, detail, thumbnail, detailObservation, thumbnailObservation);
            if (!publicationModeration.recordPhoto(claim.id(), claim.token(), evaluation, input.getRound())) return false;
            publicationModeration.requirePhotoTextAllowed(evaluation);
        } else if (shadow.enabled()) {
            shadow.observe(claim, payload, detail, thumbnail, detailObservation, thumbnailObservation);
        }
        if (!detailObservation.safe() || (thumbnailObservation != null && !thumbnailObservation.safe())) {
            throw MediaService.flagged();
        }
        return true;
    }

    private ImageObservation moderate(Path path) {
        var image = telemetry.measure("photo.moderate", () -> scanner.observe(path));
        if (image == null) throw new IllegalStateException("Image moderation returned no decision");
        String outcome = !image.checked() ? "unchecked" : image.safe() ? "allow" : "veto";
        telemetry.count("rating.photo.image.checks", outcome);
        return image;
    }

    private static boolean sameDescriptor(MediaUploadFile first, MediaUploadFile second) {
        return first.getByteLength().equals(second.getByteLength())
                && first.getSha256().equals(second.getSha256());
    }
}
