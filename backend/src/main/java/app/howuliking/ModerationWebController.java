package app.howuliking;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.UUID;
import java.util.function.Function;
import java.util.stream.Collectors;

import app.howuliking.generated.model.MediaVariant;
import app.howuliking.generated.model.ModerationRuleAction;
import app.howuliking.generated.model.ModerationRuleCount;
import app.howuliking.generated.model.ModerationRuleMode;
import app.howuliking.generated.model.ModerationRuleSurface;
import app.howuliking.generated.model.ModerationRulesEvaluationSample;
import app.howuliking.generated.model.ModerationRulesPreviewInput;
import app.howuliking.generated.model.ModerationRulesState;
import app.howuliking.generated.model.ModerationRulesUpdate;
import app.howuliking.generated.model.ModerationTextRule;
import app.howuliking.generated.model.ReportResolution;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.core.io.Resource;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.web.csrf.CsrfToken;
import org.springframework.stereotype.Controller;
import org.springframework.ui.Model;
import org.springframework.util.MultiValueMap;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.ModelAttribute;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.servlet.ModelAndView;
import org.springframework.web.servlet.view.RedirectView;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

import static app.howuliking.ModerationWebAccess.PATH;

@Controller
@ConditionalOnProperty(name = "rating.moderation.web.enabled", havingValue = "true")
@RequestMapping(PATH)
class ModerationWebController {
    private static final String VIEW = "moderation";
    private static final int MAX_RULES = 32;
    private static final int FLAG_CONFIDENCE_GUIDE = 80;
    private final ModerationController moderation;
    private final ObjectMapper json;

    ModerationWebController(ModerationController moderation, ObjectMapper json) {
        this.moderation = moderation;
        this.json = json;
    }

    @ModelAttribute
    void prepareFormToken(CsrfToken token) {
        // Set the cookie before Thymeleaf starts streaming the page.
        token.getToken();
    }

    @GetMapping
    String reports(@RequestParam(required = false) String cursor, Model model) {
        var page = moderation.pageReports(cursor).getBody();
        model.addAttribute("reports", page).addAttribute("rulesEnabled", page.getTextRulesEnabled());
        return VIEW;
    }

    @GetMapping("/flags")
    String flags(@RequestParam(required = false) String cursor, Model model) {
        var page = moderation.pageModerationFlags(cursor).getBody();
        var signals = new HashMap<UUID, SingGuardSignal>();
        for (var flag : page.getItems()) {
            var signal = singGuardSignal(json.valueToTree(flag.getResult()));
            if (signal != null) signals.put(flag.getId(), signal);
        }
        model.addAttribute("flags", page).addAttribute("flagSignals", signals);
        return VIEW;
    }

    @PostMapping("/flags/{id}/review")
    ModelAndView openFlag(@PathVariable UUID id) {
        return afterPost(PATH + "/cases/" + moderation.openModerationFlag(id).getBody().getId());
    }

    @GetMapping("/cases/{id}")
    String report(@PathVariable UUID id, Model model) {
        var review = moderation.reviewReport(id).getBody();
        model.addAttribute("caseId", id).addAttribute("review", review);
        if (review.getEvidence() != null) {
            var evidence = json.valueToTree(review.getEvidence());
            model.addAttribute("singGuard", singGuardSignal(evidence));
            model.addAttribute("evidence", json.writerWithDefaultPrettyPrinter().writeValueAsString(evidence));
        }
        return VIEW;
    }

    private static SingGuardSignal singGuardSignal(JsonNode evidence) {
        var main = evidence.path("photo").path("variants").path("main");
        var score = main.path("singGuardVerdictScore");
        double value = score.isNumber() ? score.asDouble() : Double.NaN;
        Double confidence = value >= 0 && value <= 1 ? value : null;
        return switch (main.path("singGuard").asString(null)) {
            case null -> null;
            case "allow" -> new SingGuardSignal("Allowed", "good", confidence);
            case "gore" -> new SingGuardSignal("Flagged · Graphic injury", "bad", confidence);
            case "sexual_activity" -> new SingGuardSignal("Flagged · Sexual activity", "bad", confidence);
            default -> new SingGuardSignal("Unavailable", "muted", null);
        };
    }

    record SingGuardSignal(String verdict, String tone, Double confidence) {
        public Double percentage() {
            return confidence == null ? null : confidence * 100;
        }

        public boolean flagged() {
            return "bad".equals(tone);
        }

        public int flagGuide() {
            return FLAG_CONFIDENCE_GUIDE;
        }
    }

    @GetMapping("/cases/{id}/view-photo")
    String photoViewer(@PathVariable UUID id, @RequestParam(required = false) MediaVariant variant, Model model) {
        model.addAttribute("photoCaseId", id).addAttribute("photoThumbnail", variant == MediaVariant.THUMBNAIL);
        return VIEW;
    }

    @GetMapping("/cases/{id}/photo")
    ResponseEntity<Resource> photo(@PathVariable UUID id, @RequestParam(required = false) MediaVariant variant) {
        return moderation.reviewReportPhoto(id, variant);
    }

    @PostMapping("/cases/{id}/resolve")
    ModelAndView resolve(@PathVariable UUID id, @RequestParam ReportResolution.ActionEnum decision,
                         @RequestParam(defaultValue = "false") boolean confirmRemoval) {
        if (decision == ReportResolution.ActionEnum.REMOVE && !confirmRemoval) {
            throw invalid("Confirm the removal before submitting your decision.");
        }
        moderation.resolveReport(id, new ReportResolution(decision));
        return afterPost(PATH);
    }

    @GetMapping("/rules")
    String rules(@RequestParam(defaultValue = "false") boolean previous, Model model) {
        var active = moderation.getModerationRules(null).getBody();
        var draft = previous && active.getPreviousRevision() != null
                ? moderation.getModerationRules(active.getPreviousRevision()).getBody().getRules() : active.getRules();
        return rulesView(model, active, active.getRevision(), draft, "", ModerationRuleSurface.ROUND);
    }

    @PostMapping("/rules")
    ModelAndView editRules(@RequestParam long revision, @RequestParam int rows, @RequestParam String action,
                           @RequestParam(defaultValue = "ROUND") ModerationRuleSurface surface,
                           @RequestParam(defaultValue = "") String wording, @RequestParam MultiValueMap<String, String> form,
                           Model model) {
        if (rows < 0 || rows > MAX_RULES || wording.length() > 2000) throw invalid("Check the draft fields.");
        var active = moderation.getModerationRules(null).getBody();
        var draft = readRules(form, rows);
        try {
            switch (action) {
                case "add-starters" -> {
                    var ids = draft.stream().map(ModerationTextRule::getId).collect(Collectors.toSet());
                    active.getStarterRules().stream().filter(rule -> !ids.contains(rule.getId()))
                            .limit(MAX_RULES - draft.size()).forEach(draft::add);
                }
                case "test" -> model.addAttribute("preview", moderation.previewModerationRules(
                        new ModerationRulesPreviewInput(revision, draft, surface, wording)).getBody());
                case "evaluate" -> {
                    var evaluation = moderation.evaluateModerationRules(new ModerationRulesUpdate(revision, draft)).getBody();
                    model.addAttribute("evaluation", evaluation);
                    model.addAttribute("activeResults", tally(evaluation.getSamples(), ModerationRulesEvaluationSample::getActive));
                    model.addAttribute("draftResults", tally(evaluation.getSamples(), ModerationRulesEvaluationSample::getDraft));
                }
                case "activate" -> {
                    moderation.activateModerationRules(new ModerationRulesUpdate(revision, draft));
                    return afterPost(PATH + "/rules");
                }
                default -> throw invalid("Choose a rule action.");
            }
        } catch (ApiFailure failure) {
            if (failure.status() != HttpStatus.BAD_REQUEST && failure.status() != HttpStatus.CONFLICT) throw failure;
            model.addAttribute("error", failure.getMessage());
        }
        return new ModelAndView(rulesView(model, active, revision, draft, wording, surface));
    }

    private static ModelAndView afterPost(String path) {
        var view = new RedirectView(path);
        // A relative Location keeps browser form submissions on the Cloudflare HTTPS origin.
        view.setStatusCode(HttpStatus.SEE_OTHER);
        view.setHttp10Compatible(false);
        view.setExposeModelAttributes(false);
        return new ModelAndView(view);
    }

    private static String rulesView(Model model, ModerationRulesState active, long revision,
                                    List<ModerationTextRule> draft, String wording, ModerationRuleSurface surface) {
        var counts = active.getCounts7d().stream().collect(Collectors.toMap(ModerationRuleCount::getId, ModerationRuleCount::getCount));
        var editor = new ArrayList<>(draft);
        if (editor.size() < MAX_RULES) editor.add(new ModerationTextRule(null, "", ModerationRuleMode.COUNT,
                List.of(ModerationRuleSurface.ROUND, ModerationRuleSurface.TEMPLATE), List.of()));
        model.addAttribute("rules", active).addAttribute("draft", editor).addAttribute("counts", counts)
                .addAttribute("revision", revision).addAttribute("wording", wording).addAttribute("surface", surface)
                .addAttribute("newline", "\n");
        return VIEW;
    }

    private static List<ModerationTextRule> readRules(MultiValueMap<String, String> form, int rows) {
        var draft = new ArrayList<ModerationTextRule>(rows);
        for (int i = 0; i < rows; i++) {
            String name = form.getFirst("name" + i);
            String phrases = form.getFirst("phrases" + i);
            if (form.containsKey("remove" + i)) continue;
            if (name == null || phrases == null || phrases.length() > 16_000) throw invalid("Check the rule fields.");
            var lines = phrases.lines().map(String::strip).filter(line -> !line.isEmpty()).toList();
            if (name.length() > 60 || lines.size() > 128 || lines.stream().anyMatch(line -> line.length() > 120)) {
                throw invalid("Use at most 60 characters for a name and 128 phrases of up to 120 characters each.");
            }
            String id = form.getFirst("id" + i);
            if ((id == null || id.isBlank()) && name.isBlank() && lines.isEmpty()) continue;
            String mode = form.getFirst("mode" + i);
            if (mode == null) throw invalid("Choose a rule action.");
            var surfaces = form.getOrDefault("surface" + i, List.of()).stream().map(ModerationRuleSurface::valueOf).toList();
            draft.add(new ModerationTextRule(id == null || id.isBlank() ? UUID.randomUUID() : UUID.fromString(id),
                    name.strip(), ModerationRuleMode.valueOf(mode), surfaces, lines));
        }
        return draft;
    }

    record Results(long matched, long queued, long missed, long extra) {}

    private static Results tally(List<ModerationRulesEvaluationSample> samples,
                                 Function<ModerationRulesEvaluationSample, ModerationRuleAction> result) {
        return new Results(samples.stream().filter(sample -> result.apply(sample) != ModerationRuleAction.NONE).count(),
                samples.stream().filter(sample -> result.apply(sample) == ModerationRuleAction.FLAG).count(),
                samples.stream().filter(sample -> Boolean.TRUE.equals(sample.getExpectedReview())
                        && result.apply(sample) != ModerationRuleAction.FLAG).count(),
                samples.stream().filter(sample -> !Boolean.TRUE.equals(sample.getExpectedMatch())
                        && result.apply(sample) == ModerationRuleAction.FLAG).count());
    }

    private static ApiFailure invalid(String message) {
        return new ApiFailure(HttpStatus.BAD_REQUEST, "INVALID_INPUT", message);
    }

    @ExceptionHandler(ApiFailure.class)
    ModelAndView unavailable(ApiFailure failure) {
        var model = new ModelAndView(VIEW);
        model.setStatus(failure.status());
        model.addObject("error", failure.status().is5xxServerError() ? "Try again in a moment." : failure.getMessage());
        return model;
    }

    @ExceptionHandler(IllegalArgumentException.class)
    ModelAndView invalidInput() {
        return unavailable(invalid("Check the fields and try again."));
    }
}
