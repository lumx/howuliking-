package app.howuliking;

import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;

import app.howuliking.generated.model.ModerationEvidence;
import app.howuliking.generated.model.ModerationTextOutcome;
import app.howuliking.generated.model.ReportResolution;
import app.howuliking.media.ImageObservation;
import io.micrometer.core.instrument.MeterRegistry;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

@Component
class ReviewDecisionMetrics {
    private final MeterRegistry meters;

    ReviewDecisionMetrics(MeterRegistry meters) {
        this.meters = meters;
    }

    void recordAfterCommit(ReportResolution.ActionEnum action, List<String> categories, ModerationEvidence evidence) {
        var signals = new HashSet<ReviewSignal>();
        if (evidence == null) {
            for (var category : categories) signals.add(new ReviewSignal("user_report", category.toLowerCase(Locale.ROOT)));
        } else {
            collectModelSignals(evidence, signals);
        }
        TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
            @Override
            public void afterCommit() {
                for (var signal : signals) {
                    meters.counter("rating.moderation.review.decisions", "source", signal.source(), "category", signal.category(),
                            "action", action.name().toLowerCase(Locale.ROOT)).increment();
                }
            }
        });
    }

    private static void collectModelSignals(ModerationEvidence evidence, Set<ReviewSignal> signals) {
        if (evidence.getText() != null && evidence.getText().getOutcome() == ModerationTextOutcome.FLAG) {
            signals.add(new ReviewSignal("text_rule", "phrase_match"));
        }
        var photo = evidence.getPhoto();
        if (photo != null && photo.getVariants() != null) {
            for (var variant : photo.getVariants().values()) {
                if (variant == null) continue;
                if ("gore".equals(variant.getSingGuard()) || "sexual_activity".equals(variant.getSingGuard())) {
                    signals.add(new ReviewSignal("singguard", variant.getSingGuard()));
                }
                var gate = variant.getOpenModerate();
                if (gate != null && "flag".equals(gate.getOutcome())) {
                    var categories = gate.getCategories();
                    if (categories == null || categories.isEmpty()) {
                        signals.add(new ReviewSignal("openmoderate", "unspecified"));
                    } else {
                        for (String category : categories) {
                            signals.add(new ReviewSignal("openmoderate", ImageObservation.categoryForMetrics(category)));
                        }
                    }
                }
            }
        }
        if (signals.isEmpty()) signals.add(new ReviewSignal("model_flag", "unspecified"));
    }

    private record ReviewSignal(String source, String category) {}
}
