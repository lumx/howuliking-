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
import app.howuliking.media.BetaModerationSettings;
import app.howuliking.media.ModerationTextRules;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.core.io.Resource;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.web.csrf.CsrfToken;
import org.springframework.stereotype.Controller;
import org.springframework.ui.Model;
import org.springframework.transaction.annotation.Transactional;
import app.howuliking.ReportQueue.QueueSource;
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
    private static final String FINDING_PREFIX = "finding.";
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
    @Value("${rating.moderation.pre-publish:false}")
    private boolean prePublish;
    private final ReportQueue queue;
    private final ReportReviews reviews;
    private final ReportDecisions decisions;
    private final ModerationRules rules;
    private final ModerationSupport assistance;
    private final ModerationAccess access;
    private final ObjectMapper json;
    private final GdprSupportCases support;
    private final ReviewDesk desk;

    ModerationWebController(ReportQueue queue,
            ReportReviews reviews,
            ReportDecisions decisions,
            ModerationRules rules,
            ModerationSupport assistance,
            ModerationAccess access,
            ObjectMapper json,
            GdprSupportCases support,
            ReviewDesk desk) {
        this.queue = queue;
        this.reviews = reviews;
        this.decisions = decisions;
        this.rules = rules;
        this.assistance = assistance;
        this.access = access;
        this.json = json;
        this.support = support;
        this.desk = desk;
    }

    @ModelAttribute
    void prepareFormToken(CsrfToken token) {
        // Set the cookie before Thymeleaf starts streaming the page.
        token.getToken();
    }

    @GetMapping("/csrf")
    @Transactional
    ResponseEntity<Void> csrfHeader(CsrfToken token) {
        access.lockReviewer();
        return ResponseEntity.noContent().header(token.getHeaderName(), token.getToken()).build();
    }

    @GetMapping
    @Transactional
    String reports(@RequestParam(defaultValue = "ALL") QueueSource source,
                   @RequestParam(required = false) String cursor, @RequestParam(required = false) String flagCursor, Model model) {
        desk.beginSnapshot();
        var page = queue.casePage(cursor, source);
        model.addAttribute("queueSource", source.name()).addAttribute("caseCursor", cursor).addAttribute("flagCursor", flagCursor);
        model.addAttribute("totals",desk.totals());
        if ((source == QueueSource.ALL || source == QueueSource.FLAGS) && Boolean.TRUE.equals(page.getModelFlagsEnabled())) {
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
        model.addAttribute("exports", assistance.exportActivity(view, reference, anchor))
                .addAttribute("exportFilter", view.name()).addAttribute("exportReference", reference);
        if (view == DataExports.ConsoleFilter.ATTENTION) {
            model.addAttribute("overdueCases", support.list(null, null, false, supportAnchor, GdprSupportCases.Bucket.OVERDUE,null))
                    .addAttribute("urgentCases",support.list(null,null,false,null,GdprSupportCases.Bucket.URGENT,null))
                    .addAttribute("attention",support.attention())
                    .addAttribute("supportToday", support.today()).addAttribute("exportCursor", cursor)
                    .addAttribute("supportCursor", supportCursor);
        }
        return VIEW;
    }

    @GetMapping("/flags")
    @Transactional
    String flags(@RequestParam(required = false) String cursor, Model model) {
        return reports(QueueSource.FLAGS, null, cursor, model);
    }

    private void addFlags(String cursor, Model model) {
        var page = queue.flagPage(cursor, true);
        var verdicts = new HashMap<UUID, VerdictDetails>();
        for (var flag : page.getItems()) {
            verdicts.put(flag.getId(), verdictDetails(flag.getResult()));
        }
        model.addAttribute("flags", page).addAttribute("flagVerdicts", verdicts);
    }

    @PostMapping("/flags/{id}/review")
    ModelAndView openFlag(@PathVariable UUID id, @RequestParam(defaultValue="ALL") QueueSource source,
                          @RequestParam(required=false) String cursor, @RequestParam(required=false) String flagCursor) {
        return afterPost(PATH + "/cases/" + queue.openModerationFlag(id).getId()+navigation(source,cursor,flagCursor));
    }

    @GetMapping("/cases/{id}")
    @Transactional
    ModelAndView report(@PathVariable UUID id, @RequestParam(defaultValue="ALL") QueueSource source,
                        @RequestParam(required=false) String cursor, @RequestParam(required=false) String flagCursor) {
        desk.beginSnapshot();
        var detail = reviews.reviewCase(id);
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
        view.addObject("queueSource",source.name()).addObject("caseCursor",cursor).addObject("flagCursor",flagCursor);
        view.addObject("photoNavigation",navigation(source,cursor,flagCursor));
        view.addObject("targetType",detail.targetType()).addObject("reasons",ReviewDesk.Reason.values())
                .addObject("related",desk.related(id)).addObject("holds",desk.holds(id))
                .addObject("signals",ReviewDesk.signals(review.getEvidence()));
        var submissions = review.getSubmissions()==null ? List.<app.howuliking.generated.model.ReportSubmission>of() : review.getSubmissions();
        var grouped = submissions.stream().collect(Collectors.partitioningBy(item ->
                item.getCategory()==app.howuliking.generated.model.ReportCategory.SAFETY_THREAT ||
                item.getCategory()==app.howuliking.generated.model.ReportCategory.PHOTO_WITHOUT_PERMISSION));
        view.addObject("urgentReasons",grouped.get(true)).addObject("routineReasons",grouped.get(false));
        view.addObject("breakdown",submissions.stream().collect(Collectors.groupingBy(
                item -> item.getCategory()==null ? "Other" : item.getCategory().name().toLowerCase().replace('_',' '),
                java.util.TreeMap::new,Collectors.counting())));
        var evidence = review.getEvidence();
        if (evidence != null) {
            view.addObject("verdictDetails", verdictDetails(evidence));
            view.addObject("evidence", json.writerWithDefaultPrettyPrinter().writeValueAsString(evidence));
        }
        return view;
    }

    static VerdictDetails verdictDetails(ModerationEvidence evidence) {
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
    String photoViewer(@PathVariable UUID id, @RequestParam(required = false) MediaVariant variant,
                       @RequestParam(defaultValue="ALL") QueueSource source, @RequestParam(required=false) String cursor,
                       @RequestParam(required=false) String flagCursor, Model model) {
        model.addAttribute("photoNavigation",navigation(source,cursor,flagCursor));
        model.addAttribute("photoCaseId", id).addAttribute("photoThumbnail", variant == MediaVariant.THUMBNAIL);
        return VIEW;
    }

    @GetMapping("/cases/{id}/photo")
    ResponseEntity<Resource> photo(@PathVariable UUID id, @RequestParam(required = false) MediaVariant variant) {
        return ReviewPhoto.response(reviews.photo(id, variant == MediaVariant.THUMBNAIL));
    }

    @PostMapping("/cases/{id}/resolve")
    @Transactional
    public ModelAndView resolve(@PathVariable UUID id, @RequestParam ReviewDesk.Action decision,
                         @RequestParam(required=false) UUID reviewBatchId,
                         @RequestParam(defaultValue="false") boolean confirmRemoval,
                         @RequestParam(defaultValue="false") boolean next,
                         @RequestParam(defaultValue="ALL") QueueSource source,
                         @RequestParam(required=false) String cursor, @RequestParam(required=false) String flagCursor,
                         @RequestParam(required=false) ReviewDesk.Reason rationale,
                         @RequestParam(defaultValue="") String note, @RequestParam(defaultValue="") String policyReason,
                         @RequestParam Map<String,String> form) {
        boolean removal = decision == ReviewDesk.Action.REMOVE;
        boolean requiresConfirmation = removal || decision == ReviewDesk.Action.REMOVE_AVATAR
                || decision == ReviewDesk.Action.WARN;
        boolean suspension = removal && "ACCOUNT".equals(form.get("targetType"));
        boolean confirmed = suspension ? "true".equals(form.get("confirmSuspension")) : confirmRemoval;
        boolean needsConfirmation = requiresConfirmation && !confirmed;
        if (needsConfirmation || rationale == null || note.length() > 500 || policyReason.length() > 500
                || (decision == ReviewDesk.Action.FOLLOW_UP && note.isBlank())
                || (requiresConfirmation && policyReason.isBlank() && !suspension)) {
            var view = report(id,source,cursor,flagCursor);
            view.setStatus(HttpStatus.BAD_REQUEST);
            if (needsConfirmation && suspension) view.addObject("error","Confirm the permanent effects of account suspension.");
            else if (needsConfirmation) view.addObject("confirmationRequired",true);
            else view.addObject("error","Choose a rationale. Add an internal note for follow-up or a creator explanation for a warning or removal.");
            return view.addObject("policyReason",policyReason).addObject("previous",form);
        }
        if (reviewBatchId==null) return unavailable(ReviewDesk.stale()).addObject("reopenId",id);
        var feedback = new HashMap<String,String>();
        form.forEach((key, value) -> {
            if (key.startsWith(FINDING_PREFIX)) feedback.put(key.substring(FINDING_PREFIX.length()), value);
        });
        var action = removal ? ReportResolution.ActionEnum.REMOVE : ReportResolution.ActionEnum.DISMISS;
        String navigation = navigation(source,cursor,flagCursor);
        decisions.decide(id, new ReportDecisions.Resolution(action, reviewBatchId, policyReason,
                        removal && "true".equals(form.get("removeSharedPhoto"))),
                new ReviewDesk.Decision(decision,rationale,note,feedback,suspension));
        if (next) {
            var remaining = queue.casePage(cursor,source).getItems();
            for (var item : remaining) {
                if (!item.getId().equals(id)) return afterPost(PATH+"/cases/"+item.getId()+navigation);
            }
        }
        return afterPost(PATH+navigation);
    }

    private static String navigation(QueueSource source,String cursor,String flagCursor) {
        var builder = org.springframework.web.util.UriComponentsBuilder.newInstance();
        if (source!=QueueSource.ALL) builder.queryParam("source",source);
        if (cursor!=null && !cursor.isBlank()) builder.queryParam("cursor","{c}");
        if (flagCursor!=null && !flagCursor.isBlank()) builder.queryParam("flagCursor","{f}");
        return builder.encode().buildAndExpand(Map.of("c",Objects.toString(cursor,""),"f",Objects.toString(flagCursor,""))).toUriString();
    }

    @GetMapping("/history")
    @Transactional
    String history(@RequestParam(required=false) String cursor, Model model) {
        access.lockReviewer();
        var rows=desk.history(cursor==null ? null : PageAnchor.parse(cursor));
        if (rows.size()>50) {
            var last=rows.get(49);
            var time=((java.sql.Timestamp)last.get("created_at")).toInstant().atOffset(java.time.ZoneOffset.UTC);
            model.addAttribute("historyCursor",new PageAnchor(time,(UUID)last.get("id")).encode());
        }
        model.addAttribute("history",rows.stream().limit(50).toList());
        return VIEW;
    }

    @PostMapping("/history/{id}/correct")
    @Transactional
    ModelAndView correct(@PathVariable UUID id,@RequestParam String reason,@RequestParam(defaultValue="false") boolean confirm) {
        UUID owner=access.lockReviewer();
        if (!confirm) throw invalid("Confirm this correction.");
        desk.correct(id,owner,reason);
        return afterPost(PATH+"/history");
    }

    @GetMapping("/quality")
    @Transactional
    String quality(Model model) {
        access.lockReviewer();
        model.addAttribute("quality",desk.quality()).addAttribute("appealQuality",desk.appealQuality());
        return VIEW;
    }

    @ModelAttribute("betaEnabled")
    boolean betaEnabled() {
        return prePublish;
    }

    private ModerationTextRules.SettingsRevision currentSettings() {
        if (!prePublish) throw new ApiFailure(HttpStatus.NOT_FOUND, "BETA_DISABLED", "Store beta checks are off.");
        return rules.betaSettings(null);
    }

    @GetMapping("/settings")
    String settings(@RequestParam(defaultValue = "current") String draft, Model model) {
        var active = currentSettings();
        var values = switch (draft) {
            case "current" -> active.settings();
            case "defaults" -> BetaModerationSettings.DEFAULTS;
            case "previous" -> active.revision() > 0
                    ? rules.betaSettings(active.revision() - 1).settings() : active.settings();
            default -> throw invalid("Choose a settings revision.");
        };
        return settingsView(model, active, values, draft);
    }

    @PostMapping("/settings")
    ModelAndView updateSettings(@RequestParam long revision, @RequestParam String action,
                                @RequestParam MultiValueMap<String, String> form, Model model) {
        var active = currentSettings();
        var cutoffs = new HashMap<String, Integer>();
        for (String category : BetaModerationSettings.CATEGORIES) {
            String value = field(form, "limit_" + category);
            if (value.isEmpty()) continue;
            if (!value.matches("[1-9][0-9]?|100")) throw invalid("Use whole percentages from 1 to 100 or leave the field blank.");
            cutoffs.put(category, Integer.parseInt(value));
        }
        boolean allow = switch (field(form, "selfRating")) {
            case "allow" -> true;
            case "block" -> false;
            default -> throw invalid("Choose a self-rating policy.");
        };
        var settings = new BetaModerationSettings(allow, BetaModerationSettings.InsultScope.valueOf(
                field(form, "insultScope")), cutoffs);
        if (revision != active.revision()) throw new ApiFailure(HttpStatus.CONFLICT, "MODERATION_RULES_CHANGED",
                "Settings changed in another session. Reload the current settings before editing.");
        if ("preview".equals(action)) {
            return new ModelAndView(settingsView(model, active, settings, "preview"));
        }
        if (!"save".equals(action)) throw invalid("Choose a settings action.");
        rules.updateBetaSettings(revision, settings);
        return afterPost(PATH + "/settings");
    }

    private static String field(MultiValueMap<String, String> form, String name) {
        var values = form.get(name);
        if (values == null || values.size() != 1) throw invalid("Reload the complete settings form.");
        return values.getFirst().strip();
    }

    private static String settingsView(Model model, ModerationTextRules.SettingsRevision active,
                                       BetaModerationSettings draft, String source) {
        model.addAttribute("betaSettings", active).addAttribute("settingsDraft", draft)
                .addAttribute("settingsSource", source).addAttribute("categories", BetaModerationSettings.CATEGORIES)
                .addAttribute("scopes", BetaModerationSettings.InsultScope.values())
                .addAttribute("scopeLabels", Map.of(BetaModerationSettings.InsultScope.DISCOVER, "Discover only",
                        BetaModerationSettings.InsultScope.TEMPLATES, "All online templates",
                        BetaModerationSettings.InsultScope.ALL, "Templates, rounds and photo text"));
        return VIEW;
    }

    @GetMapping("/rules")
    String rules(@RequestParam(defaultValue = "false") boolean previous, Model model) {
        var active = rules.getModerationRules(null);
        var draft = previous && active.getPreviousRevision() != null
                ? rules.getModerationRules(active.getPreviousRevision()).getRules() : active.getRules();
        return rulesView(model, active, active.getRevision(), draft, "", ModerationRuleSurface.ROUND);
    }

    @PostMapping("/rules")
    ModelAndView editRules(@RequestParam long revision, @RequestParam int rows, @RequestParam String action,
                           @RequestParam(name = "surface", defaultValue = "ROUND") String surfaceValue,
                           @RequestParam(defaultValue = "") String wording, @RequestParam MultiValueMap<String, String> form,
                           Model model) {
        if (rows < 0 || rows > ModerationTextRules.MAX_RULES || wording.length() > 2000) throw invalid("Check the draft fields.");
        var surface = ModerationRuleSurface.fromValue(surfaceValue);
        var active = rules.getModerationRules(null);
        var draft = readRules(form, rows);
        try {
            switch (action) {
                case "add-starters" -> draft.addAll(availableStarters(active, draft));
                case "test" -> model.addAttribute("preview", rules.previewModerationRules(
                        new ModerationRulesPreviewInput(revision, draft, surface, wording)));
                case "evaluate" -> {
                    var evaluation = rules.evaluateModerationRules(new ModerationRulesUpdate(revision, draft));
                    var examples = evaluation.getSamples().stream()
                            .sorted(Comparator.comparing(sample -> sample.getActive() == sample.getDraft())).toList();
                    model.addAttribute("evaluation", evaluation).addAttribute("examples", examples);
                }
                case "activate" -> {
                    rules.activateModerationRules(new ModerationRulesUpdate(revision, draft));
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

    static ModelAndView afterPost(String path) {
        var view = new RedirectView(path);
        // A relative Location keeps browser form submissions on the Cloudflare HTTPS origin.
        view.setStatusCode(HttpStatus.SEE_OTHER);
        view.setHttp10Compatible(false);
        view.setExposeModelAttributes(false);
        return new ModelAndView(view);
    }

    private String rulesView(Model model, ModerationRulesState active, long revision,
                                    List<ModerationTextRule> draft, String wording, ModerationRuleSurface surface) {
        var counts = active.getCounts7d().stream().collect(Collectors.toMap(ModerationRuleCount::getId, ModerationRuleCount::getCount));
        var activeRules = active.getRules().stream().collect(Collectors.toMap(ModerationTextRule::getId, rule -> rule));
        var edited = draft.stream().filter(rule -> !rule.equals(activeRules.get(rule.getId())))
                .map(ModerationTextRule::getId).collect(Collectors.toSet());
        var editor = new ArrayList<>(draft);
        if (editor.size() < ModerationTextRules.MAX_RULES) editor.add(new ModerationTextRule(null, "", ModerationRuleMode.COUNT,
                List.of(ModerationRuleSurface.ROUND, ModerationRuleSurface.TEMPLATE), List.of())
                .matchStrategy(ModerationTextRules.matchStrategy(null)));
        var modes = new HashMap<>(MODE_LABELS);
        var actions = new HashMap<>(ACTION_LABELS);
        if (prePublish) {
            modes.put(ModerationRuleMode.FLAG, "Block before sharing");
            actions.put(ModerationRuleAction.FLAG, "Block before sharing");
        }
        model.addAttribute("prePublish", prePublish);
        model.addAttribute("discoverRestricted", prePublish && surface == ModerationRuleSurface.TEMPLATE
                && ModerationTextRules.restrictedInDiscover(wording));
        model.addAttribute("rules", active).addAttribute("draft", editor).addAttribute("counts", counts)
                .addAttribute("activeRules", activeRules)
                .addAttribute("draftSize", draft.size()).addAttribute("editedRules", edited)
                .addAttribute("starterCount", availableStarters(active, draft).size())
                .addAttribute("ruleModes", RULE_MODES).addAttribute("modeLabels", modes)
                .addAttribute("actionLabels", actions).addAttribute("surfaceLabels", SURFACE_LABELS)
                .addAttribute("ruleSurfaces", ModerationRuleSurface.values())
                .addAttribute("revision", revision).addAttribute("wording", wording).addAttribute("surface", surface)
                .addAttribute("newline", "\n");
        return VIEW;
    }

    private static List<ModerationTextRule> availableStarters(ModerationRulesState active, List<ModerationTextRule> draft) {
        var ids = draft.stream().map(ModerationTextRule::getId).collect(Collectors.toSet());
        return active.getStarterRules().stream().filter(rule -> !ids.contains(rule.getId()))
                .limit(ModerationTextRules.MAX_RULES - draft.size()).toList();
    }

    private static List<ModerationTextRule> readRules(MultiValueMap<String, String> form, int rows) {
        var draft = new ArrayList<ModerationTextRule>(rows);
        for (int i = 0; i < rows; i++) {
            String name = form.getFirst("name" + i);
            String phrases = form.getFirst("phrases" + i);
            if (form.containsKey("remove" + i)) continue;
            if (name == null || phrases == null || phrases.length() > 16_000) throw invalid("Check the rule fields.");
            var enteredLines = phrases.lines().filter(line -> !line.isBlank()).toList();
            if (name.length() > ModerationTextRules.MAX_RULE_NAME_LENGTH
                    || enteredLines.size() > ModerationTextRules.MAX_PHRASES_PER_RULE
                    || enteredLines.stream().anyMatch(line -> line.length() > ModerationTextRules.MAX_PHRASE_LENGTH)) {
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
    ModelAndView rejected(ApiFailure failure, jakarta.servlet.http.HttpServletRequest request) {
        var view = unavailable(failure);
        if (failure.status()==HttpStatus.CONFLICT && request.getRequestURI().endsWith("/resolve")
                && request.getAttribute(org.springframework.web.servlet.HandlerMapping.URI_TEMPLATE_VARIABLES_ATTRIBUTE)
                    instanceof Map<?,?> variables)
            view.addObject("reopenId",variables.get("id"));
        return view;
    }

    static ModelAndView unavailable(ApiFailure failure) {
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
