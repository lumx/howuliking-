package app.howuliking.media;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CompletionException;
import java.util.concurrent.Executors;

import app.howuliking.ApiFailure;
import app.howuliking.BetaTelemetry;
import app.howuliking.generated.model.ModerationPhotoEvidence;
import app.howuliking.generated.model.ModerationPhotoVariantEvidence;
import io.opentelemetry.context.Context;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;

/** The upload lease bounds concurrency. Each variant fans out to the three private providers. */
@Component
class PrePublishChecks {
    record Checked(String digest, ModerationPhotoVariantEvidence evidence) {}
    record Progress(long revision, Map<String, Checked> variants) {
        ModerationPhotoEvidence approval(boolean round) {
            if (!variants.keySet().equals(round ? Set.of("main", "thumbnail") : Set.of("main"))) return null;
            var results = new LinkedHashMap<String, ModerationPhotoVariantEvidence>();
            for (var entry : variants.entrySet()) {
                var result = entry.getValue().evidence();
                if (!PhotoChecks.complete(result) || !"allow".equals(result.getOpenModerate().getOutcome())
                        || !"allow".equals(result.getSingGuard())) return null;
                results.put(entry.getKey(), result);
            }
            return new ModerationPhotoEvidence().version(2).mode("pre_publish").variants(results);
        }
    }

    private final OpenModerateClient images;
    private final VisualShadow visual;
    private final ModerationTextRules rules;
    private final BetaTelemetry telemetry;
    private final boolean enabled;

    PrePublishChecks(OpenModerateClient images, VisualShadow visual, ModerationTextRules rules,
                     BetaTelemetry telemetry, @Value("${rating.moderation.pre-publish:false}") boolean enabled) {
        this.images = images;
        this.visual = visual;
        this.rules = rules;
        this.telemetry = telemetry;
        this.enabled = enabled;
        if (enabled && (!images.configured() || !visual.configuredForPublication() || !rules.enabled())) {
            throw new IllegalStateException("Pre-publication requires OpenModerate, SingGuard, OCR and owner text rules.");
        }
    }

    boolean enabled() { return enabled; }

    Progress check(Path detail, Path thumbnail, Progress previous) {
        var policy = rules.photoPolicy(thumbnail != null);
        var results = new LinkedHashMap<String, Checked>();
        if (thumbnail == null) {
            results.put("main", check("main", detail, policy, previous));
        } else {
            // Join both variants before the worker releases the lease and deletes the files.
            try (var executor = Executors.newVirtualThreadPerTaskExecutor()) {
                var preview = CompletableFuture.supplyAsync(
                        () -> check("thumbnail", thumbnail, policy, previous), Context.current().wrap(executor));
                results.put("main", check("main", detail, policy, previous));
                results.put("thumbnail", preview.join());
            } catch (CompletionException failure) {
                if (failure.getCause() instanceof RuntimeException cause) throw cause;
                throw failure;
            }
        }
        return new Progress(policy.revision(), results);
    }

    private Checked check(String variant, Path path, ModerationTextRules.PhotoPolicy policy, Progress previous) {
        byte[] bytes;
        try {
            bytes = Files.readAllBytes(path);
        } catch (IOException failure) {
            throw new UncheckedIOException(failure);
        }
        String digest;
        try {
            digest = HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes));
        } catch (NoSuchAlgorithmException impossible) {
            throw new IllegalStateException(impossible);
        }
        var cached = previous == null ? null : previous.variants().get(variant);
        var old = cached != null && digest.equals(cached.digest()) ? cached.evidence() : null;
        if (old != null && previous.revision() != policy.revision()) {
            old = new ModerationPhotoVariantEvidence().openModerate(old.getOpenModerate())
                    .singGuard(old.getSingGuard()).singGuardVerdictScore(old.getSingGuardVerdictScore());
        }
        var result = PhotoChecks.run(variant, bytes, () -> PhotoChecks.observe(images, bytes, telemetry),
                "unavailable", visual, old, () -> visual.checkOcr(variant, bytes, policy.prohibited()));
        if (policy.settings().blocks(result.getOpenModerate()) || "gore".equals(result.getSingGuard())
                || "sexual_activity".equals(result.getSingGuard()) || "flag".equals(result.getOcr())) {
            throw new ApiFailure(HttpStatus.UNPROCESSABLE_CONTENT, "PHOTO_FLAGGED", "Choose a different photo.");
        }
        return new Checked(digest, result);
    }
}
