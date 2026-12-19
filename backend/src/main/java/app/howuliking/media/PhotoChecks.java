package app.howuliking.media;

import java.util.List;
import java.util.Map;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.FutureTask;
import java.util.function.Supplier;

import app.howuliking.BetaTelemetry;
import app.howuliking.generated.model.ModerationImageEvidence;
import app.howuliking.generated.model.ModerationPhotoEvidence;
import app.howuliking.generated.model.ModerationPhotoVariantEvidence;
import io.opentelemetry.context.Context;
import tools.jackson.databind.ObjectMapper;

/** Independent providers share one bounded JPEG. Only the same leased item's evidence can be reused. */
final class PhotoChecks {
    private PhotoChecks() {}

    // Called inside the lazy provider task so reusing a previous result cannot count as a new call.
    static ImageObservation observe(OpenModerateClient images, byte[] bytes, BetaTelemetry telemetry) {
        if (!images.configured()) return images.observeBytes(bytes);
        ImageObservation image;
        try {
            image = telemetry.measure("photo.moderate", () -> images.observeBytes(bytes));
        } catch (RuntimeException unavailable) {
            image = new ImageObservation(false, false, List.of());
        }
        telemetry.count("rating.photo.image.checks", !image.checked() ? "unavailable" : image.safe() ? "allow" : "flag");
        return image;
    }

    static Map<String, ModerationPhotoVariantEvidence> previous(ObjectMapper json, String evidence) {
        if (evidence == null) return Map.of();
        ModerationPhotoEvidence photo;
        try {
            photo = json.readValue(evidence, ModerationPhotoEvidence.class);
        } catch (tools.jackson.core.JacksonException incompatible) {
            return Map.of();
        }
        if (photo == null || !Integer.valueOf(1).equals(photo.getVersion()) || !"observe".equals(photo.getMode())
                || photo.getVariants() == null) return Map.of();
        return photo.getVariants();
    }

    private static boolean imageDone(ModerationImageEvidence gate) {
        return gate != null && ("allow".equals(gate.getOutcome()) || "flag".equals(gate.getOutcome()));
    }

    private static boolean guardDone(ModerationPhotoVariantEvidence old) {
        return "allow".equals(old.getSingGuard()) || "gore".equals(old.getSingGuard())
                || "sexual_activity".equals(old.getSingGuard());
    }

    private static boolean ocrDone(ModerationPhotoVariantEvidence old) {
        return "read".equals(old.getOcr()) || "empty".equals(old.getOcr());
    }

    static boolean complete(ModerationPhotoVariantEvidence old) {
        return old != null && imageDone(old.getOpenModerate()) && guardDone(old) && ocrDone(old);
    }

    static ModerationPhotoVariantEvidence run(String variant, byte[] bytes, Supplier<ImageObservation> image,
            String unchecked, VisualShadow visual, ModerationPhotoVariantEvidence previous) {
        return run(variant, bytes, image, unchecked, visual, previous, () -> visual.checkOcr(variant, bytes));
    }

    static ModerationPhotoVariantEvidence run(String variant, byte[] bytes, Supplier<ImageObservation> image,
            String unchecked, VisualShadow visual, ModerationPhotoVariantEvidence previous, Supplier<String> readText) {
        var gate = previous == null ? null : previous.getOpenModerate();
        boolean reuseImage = imageDone(gate);
        boolean reuseGuard = previous != null && guardDone(previous);
        boolean reuseOcr = previous != null && ocrDone(previous);

        if (reuseImage && reuseGuard && reuseOcr) return previous;
        var moderate = new FutureTask<>(image::get);
        var ocr = new FutureTask<>(readText::get);
        try {
            var parent = Context.current();
            if (!reuseImage) Thread.startVirtualThread(parent.wrap(moderate));
            if (!reuseOcr) Thread.startVirtualThread(parent.wrap(ocr));
            VisualShadow.SingGuardResult guard;
            if (reuseGuard) {
                guard = new VisualShadow.SingGuardResult(previous.getSingGuard(), previous.getSingGuardVerdictScore());
            } else {
                try {
                    guard = visual.checkSingGuard(variant, bytes);
                } catch (RuntimeException unavailable) {
                    guard = new VisualShadow.SingGuardResult("incomplete", null);
                }
            }
            if (!reuseImage) {
                var result = await(moderate, new ImageObservation(false, false, List.of()));
                gate = new ModerationImageEvidence().outcome(!result.checked() ? unchecked : result.safe() ? "allow" : "flag")
                        .categories(result.categories()).scores(result.scores());
            }
            if (!reuseGuard) visual.recordDecision(variant, gate.getOutcome(), guard.verdict());
            return new ModerationPhotoVariantEvidence().openModerate(gate).singGuard(guard.verdict())
                    .singGuardVerdictScore(guard.score()).ocr(reuseOcr ? previous.getOcr() : await(ocr, "ocr_failed"));
        } finally {
            moderate.cancel(true);
            ocr.cancel(true);
        }
    }

    private static <T> T await(FutureTask<T> task, T failure) {
        try {
            return task.get();
        } catch (ExecutionException unavailable) {
            if (unavailable.getCause() instanceof Error error) throw error;
            return failure;
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            return failure;
        }
    }
}
