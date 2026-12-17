package app.howuliking;

import java.util.UUID;

import app.howuliking.generated.model.ModerationRulesEvaluation;
import app.howuliking.generated.model.ModerationRulesPreview;
import app.howuliking.generated.model.ModerationRulesPreviewInput;
import app.howuliking.generated.model.ModerationRulesState;
import app.howuliking.generated.model.ModerationRulesUpdate;
import app.howuliking.media.BetaModerationSettings;
import app.howuliking.media.ModerationTextRules;
import org.springframework.http.HttpStatus;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.stereotype.Service;

@Service
class ModerationRules {
    private final ModerationAccess access;
    private final ModerationTextRules textRules;

    ModerationRules(ModerationAccess access,
            ModerationTextRules textRules) {
        this.access = access;
        this.textRules = textRules;
    }

    @Transactional
    ModerationRulesState getModerationRules(Long revision) {
        requireTextRulesOwner();
        return textRules.state(revision);
    }

    @Transactional
    ModerationRulesState activateModerationRules(ModerationRulesUpdate input) {
        UUID owner = requireTextRulesOwner();
        return textRules.activate(owner, input);
    }

    @Transactional
    ModerationRulesPreview previewModerationRules(ModerationRulesPreviewInput input) {
        requireTextRulesOwner();
        return textRules.preview(input);
    }

    @Transactional
    ModerationRulesEvaluation evaluateModerationRules(ModerationRulesUpdate input) {
        requireTextRulesOwner();
        return textRules.evaluate(input);
    }

    @Transactional
    ModerationTextRules.SettingsRevision betaSettings(Long revision) {
        requireTextRulesOwner();
        return textRules.settings(revision);
    }

    @Transactional
    void updateBetaSettings(long expected, BetaModerationSettings settings) {
        textRules.activateSettings(requireTextRulesOwner(), expected, settings);
    }

    private UUID requireTextRulesOwner() {
        UUID owner = access.requireFlagOwner();
        if (!textRules.enabled()) throw new ApiFailure(HttpStatus.NOT_FOUND, "MODERATION_RULES_UNAVAILABLE",
                "Editable text rules are unavailable on this site.");
        return owner;
    }
}
