package app.howuliking;

import java.time.DateTimeException;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import java.util.stream.Collectors;

import app.howuliking.generated.model.MediaVariant;
import app.howuliking.generated.model.ModerationEvidence;
import app.howuliking.generated.model.ModerationPhotoVariantEvidence;
import app.howuliking.generated.model.ModerationRuleAction;
import app.howuliking.generated.model.ModerationRuleCount;
import app.howuliking.generated.model.ModerationRuleMode;
import app.howuliking.generated.model.ModerationRuleSurface;
import app.howuliking.generated.model.ModerationRulesPreviewInput;
import app.howuliking.generated.model.ModerationRulesState;
import app.howuliking.generated.model.ModerationRulesUpdate;
import app.howuliking.generated.model.ModerationTextOutcome;
import app.howuliking.generated.model.ModerationTextRule;
import app.howuliking.generated.model.ReportResolution;
import app.howuliking.media.ModerationTextRules;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.core.io.Resource;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.web.csrf.CsrfToken;
import org.springframework.stereotype.Controller;
import org.springframework.ui.Model;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;
import app.howuliking.ModerationController.QueueSource;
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
import tools.jackson.databind.ObjectMapper;

import static app.howuliking.ModerationWebAccess.PATH;

@Controller
@ConditionalOnProperty(name = "rating.moderation.web.enabled", havingValue = "true")
@RequestMapping(PATH)
class ModerationWebController {
    private static final String VIEW = "moderation";
    private static final int MAX_RULES = 32;
    private static final List<ModerationRuleMode> RULE_MODES =
            List.of(ModerationRuleMode.OFF, ModerationRuleMode.COUNT, ModerationRuleMode.FLAG);
    private static final Map<ModerationRuleMode, String> MODE_LABELS = Map.of(
            ModerationRuleMode.OFF, "Off", ModerationRuleMode.COUNT, "Count matches",
            ModerationRuleMode.FLAG, "Send to review");
    private static final Map<ModerationRuleAction, String> ACTION_LABELS = Map.of(
            ModerationRuleAction.NONE, "No match", ModerationRuleAction.COUNT, "Count matches",
            ModerationRuleAction.FLAG, "Send to review");
    private static final Map<ModerationRuleSurface, String> SURFACE_LABELS = Map.of(
            ModerationRuleSurface.ROUND, "Round", ModerationRuleSurface.TEMPLATE, "Public template");
    private final ModerationController moderation;
    private final ObjectMapper json;
    private final GdprSupportCases support;

    ModerationWebController(ModerationController moderation, ObjectMapper json, GdprSupportCases support) {
        this.moderation = moderation;
        this.json = json;
        this.support = support;
    }

    @ModelAttribute
    void prepareFormToken(CsrfToken token) {
        // Set the cookie before Thymeleaf starts streaming the page.
        token.getToken();
    }

    @GetMapping
    @Transactional(isolation = Isolation.REPEATABLE_READ)
    String reports(@RequestParam(defaultValue = "ALL") QueueSource source,
                   @RequestParam(required = false) String cursor, @RequestParam(required = false) String flagCursor, Model model) {
        var page = moderation.casePage(cursor, source);
        model.addAttribute("queueSource", source.name()).addAttribute("caseCursor", cursor).addAttribute("flagCursor", flagCursor);
        if (source != QueueSource.REPORTS && Boolean.TRUE.equals(page.getModelFlagsEnabled())) {
            addFlags(flagCursor, model);
        }
        model.addAttribute("reports", page).addAttribute("rulesEnabled", page.getTextRulesEnabled());
        return VIEW;
    }

    @GetMapping("/gdpr")
    @Transactional
    String gdpr(@RequestParam(defaultValue = "ATTENTION") DataExports.ConsoleFilter filter,
                @RequestParam(required = false) UUID reference, @RequestParam(required = false) String cursor,
                @RequestParam(required = false) String supportCursor, Model model) {
        PageAnchor anchor;
        PageAnchor supportAnchor;
        try {
            supportAnchor = supportCursor == null || supportCursor.isBlank() ? null : PageAnchor.parse(supportCursor);
            anchor = reference == null && cursor != null && !cursor.isBlank() ? PageAnchor.parse(cursor) : null;
        } catch (IllegalArgumentException | DateTimeException invalid) {
            throw invalid("Open the GDPR request list again.");
        }
        var view = reference == null ? filter : DataExports.ConsoleFilter.ALL;
        model.addAttribute("exports", moderation.exportActivity(view, reference, anchor))
                .addAttribute("exportFilter", view.name()).addAttribute("exportReference", reference);
        if (view == DataExports.ConsoleFilter.ATTENTION) {
            model.addAttribute("overdueCases", support.list(null, null, false, supportAnchor, true))
                    .addAttribute("supportToday", support.today()).addAttribute("exportCursor", cursor)
                    .addAttribute("supportCursor", supportCursor);
        }
        return VIEW;
    }

    @GetMapping("/flags")
    @Transactional(isolation = Isolation.REPEATABLE_READ)
    String flags(@RequestParam(required = false) String cursor, Model model) {
        return reports(QueueSource.FLAGS, null, cursor, model);
    }

    private void addFlags(String cursor, Model model) {
        var page = moderation.flagPage(cursor, true);
        var verdicts = new HashMap<UUID, VerdictDetails>();
        for (var flag : page.getItems()) {
            verdicts.put(flag.getId(), verdictDetails(flag.getResult()));
        }
        model.addAttribute("flags", page).addAttribute("flagVerdicts", verdicts);
    }

    @PostMapping("/flags/{id}/review")
    ModelAndView openFlag(@PathVariable UUID id) {
        return afterPost(PATH + "/cases/" + moderation.openModerationFlag(id).getBody().getId());
    }

    @GetMapping("/cases/{id}")
    ModelAndView report(@PathVariable UUID id) {
        var detail = moderation.reviewCase(id);
        var review = detail.preview();
        var action = switch (detail.targetType()) {
            case "ROUND" -> "Remove round";
            case "TEMPLATE" -> "Unpublish template";
            case "AVATAR" -> "Remove profile photo";
            case "ACCOUNT" -> "Suspend account";
            default -> throw new IllegalStateException("Unknown report target");
        };
        var view = new ModelAndView(VIEW);
        view.addObject("removalAction", action).addObject("accountReport", "ACCOUNT".equals(detail.targetType()));
        view.addObject("caseId", id).addObject("review", review);
        var evidence = review.getEvidence();
        if (evidence != null) {
            view.addObject("verdictDetails", verdictDetails(evidence));
            view.addObject("evidence", json.writerWithDefaultPrettyPrinter().writeValueAsString(evidence));
        }
        return view;
    }

    private static VerdictDetails verdictDetails(ModerationEvidence evidence) {
        var photo = evidence.getPhoto();
        var variants = photo == null ? null : photo.getVariants();
        var main = variants == null ? null : variants.get("main");
        var thumbnail = variants == null ? null : variants.get("thumbnail");
        var flags = new ArrayList<String>();
        addOpenModerateFlag(flags, main, "main photo");
        addOpenModerateFlag(flags, thumbnail, "thumbnail");
        var thumbnailVerdict = singGuardSignal(thumbnail);
        if (thumbnailVerdict != null && thumbnailVerdict.flagged()) {
            flags.add("SingGuard · Thumbnail · " + thumbnailVerdict.verdict());
        }
        if (evidence.getText() != null && evidence.getText().getOutcome() == ModerationTextOutcome.FLAG) {
            flags.add("Text rules flagged the wording");
        }
        return new VerdictDetails(flags, singGuardSignal(main), thumbnailVerdict);
    }

    private static void addOpenModerateFlag(List<String> flags, ModerationPhotoVariantEvidence variant, String photo) {
        var gate = variant == null ? null : variant.getOpenModerate();
        if (gate != null && "flag".equals(gate.getOutcome())) {
            var categories = gate.getCategories() == null ? "" : gate.getCategories().stream()
                    .filter(Objects::nonNull).map(category -> category.replace('_', ' ')).collect(Collectors.joining(", "));
            var label = "OpenModerate flagged " + photo;
            flags.add(categories.isEmpty() ? label : label + " · " + categories);
        }
    }

    record VerdictDetails(List<String> flags, SingGuardSignal singGuard, SingGuardSignal thumbnailSingGuard) {
        public boolean flagged() {
            return !flags.isEmpty() || (singGuard != null && singGuard.flagged());
        }
    }

    private static SingGuardSignal singGuardSignal(ModerationPhotoVariantEvidence variant) {
        if (variant == null) return null;
        var score = variant.getSingGuardVerdictScore();
        Double confidence = score != null && score >= 0 && score <= 1 ? score : null;
        return switch (variant.getSingGuard()) {
            case null -> null;
            case "allow" -> new SingGuardSignal("Allowed", "good", confidence);
            case "gore" -> new SingGuardSignal("Flagged · Graphic injury", "bad", confidence);
            case "sexual_activity" -> new SingGuardSignal("Flagged · Sexual activity", "bad", confidence);
            case "pending" -> new SingGuardSignal("Pending", "muted", null);
            case "disabled" -> new SingGuardSignal("Disabled", "muted", null);
            case "incomplete" -> new SingGuardSignal("Incomplete", "muted", null);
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
                         @RequestParam(defaultValue = "false") boolean confirmRemoval,
                         @RequestParam(defaultValue = "false") boolean removeSharedPhoto,
                         @RequestParam(required = false) String policyReason) {
        if (decision == ReportResolution.ActionEnum.REMOVE && !confirmRemoval) {
            var view = report(id);
            view.setStatus(HttpStatus.BAD_REQUEST);
            return view.addObject("confirmationRequired", true).addObject("policyReason", policyReason);
        }
        moderation.resolveReport(id, new ReportResolution(decision).policyReason(policyReason).removeSharedPhoto(removeSharedPhoto));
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
                           @RequestParam(name = "surface", defaultValue = "ROUND") String surfaceValue,
                           @RequestParam(defaultValue = "") String wording, @RequestParam MultiValueMap<String, String> form,
                           Model model) {
        if (rows < 0 || rows > MAX_RULES || wording.length() > 2000) throw invalid("Check the draft fields.");
        var surface = ModerationRuleSurface.fromValue(surfaceValue);
        var active = moderation.getModerationRules(null).getBody();
        var draft = readRules(form, rows);
        try {
            switch (action) {
                case "add-starters" -> draft.addAll(availableStarters(active, draft));
                case "test" -> model.addAttribute("preview", moderation.previewModerationRules(
                        new ModerationRulesPreviewInput(revision, draft, surface, wording)).getBody());
                case "evaluate" -> {
                    var evaluation = moderation.evaluateModerationRules(new ModerationRulesUpdate(revision, draft)).getBody();
                    var examples = evaluation.getSamples().stream()
                            .sorted(Comparator.comparing(sample -> sample.getActive() == sample.getDraft())).toList();
                    model.addAttribute("evaluation", evaluation).addAttribute("examples", examples);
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
        var activeRules = active.getRules().stream().collect(Collectors.toMap(ModerationTextRule::getId, rule -> rule));
        var edited = draft.stream().filter(rule -> !rule.equals(activeRules.get(rule.getId())))
                .map(ModerationTextRule::getId).collect(Collectors.toSet());
        var editor = new ArrayList<>(draft);
        if (editor.size() < MAX_RULES) editor.add(new ModerationTextRule(null, "", ModerationRuleMode.COUNT,
                List.of(ModerationRuleSurface.ROUND, ModerationRuleSurface.TEMPLATE), List.of())
                .matchStrategy(ModerationTextRules.matchStrategy(null)));
        model.addAttribute("rules", active).addAttribute("draft", editor).addAttribute("counts", counts)
                .addAttribute("activeRules", activeRules)
                .addAttribute("draftSize", draft.size()).addAttribute("editedRules", edited)
                .addAttribute("starterCount", availableStarters(active, draft).size())
                .addAttribute("ruleModes", RULE_MODES).addAttribute("modeLabels", MODE_LABELS)
                .addAttribute("actionLabels", ACTION_LABELS).addAttribute("surfaceLabels", SURFACE_LABELS)
                .addAttribute("ruleSurfaces", ModerationRuleSurface.values())
                .addAttribute("revision", revision).addAttribute("wording", wording).addAttribute("surface", surface)
                .addAttribute("newline", "\n");
        return VIEW;
    }

    private static List<ModerationTextRule> availableStarters(ModerationRulesState active, List<ModerationTextRule> draft) {
        var ids = draft.stream().map(ModerationTextRule::getId).collect(Collectors.toSet());
        return active.getStarterRules().stream().filter(rule -> !ids.contains(rule.getId()))
                .limit(MAX_RULES - draft.size()).toList();
    }

    private static List<ModerationTextRule> readRules(MultiValueMap<String, String> form, int rows) {
        var draft = new ArrayList<ModerationTextRule>(rows);
        for (int i = 0; i < rows; i++) {
            String name = form.getFirst("name" + i);
            String phrases = form.getFirst("phrases" + i);
            if (form.containsKey("remove" + i)) continue;
            if (name == null || phrases == null || phrases.length() > 16_000) throw invalid("Check the rule fields.");
            var enteredLines = phrases.lines().filter(line -> !line.strip().isEmpty()).toList();
            if (name.length() > 60 || enteredLines.size() > 128
                    || enteredLines.stream().anyMatch(line -> line.length() > 120)) {
                throw invalid("Use at most 60 characters for a name and 128 phrases of up to 120 characters each.");
            }
            var lines = enteredLines.stream().map(String::strip).toList();
            String id = form.getFirst("id" + i);
            if ((id == null || id.isBlank()) && name.isBlank() && lines.isEmpty()) continue;
            String mode = form.getFirst("mode" + i);
            if (mode == null) throw invalid("Choose a rule action.");
            var surfaces = form.getOrDefault("surface" + i, List.of()).stream().map(ModerationRuleSurface::fromValue).toList();
            UUID ruleId = id == null || id.isBlank() ? UUID.randomUUID() : UUID.fromString(id);
            draft.add(new ModerationTextRule(ruleId, name.strip(), ModerationRuleMode.fromValue(mode), surfaces, lines)
                    .matchStrategy(ModerationTextRules.matchStrategy(ruleId)));
        }
        return draft;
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
