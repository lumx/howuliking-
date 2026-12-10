package app.howuliking;

import java.time.DateTimeException;
import java.time.LocalDate;
import java.util.UUID;

import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.http.HttpStatus;
import org.springframework.security.web.csrf.CsrfToken;
import org.springframework.stereotype.Controller;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.ui.Model;
import org.springframework.web.bind.ServletRequestBindingException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.ModelAttribute;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.method.annotation.MethodArgumentTypeMismatchException;
import org.springframework.web.servlet.ModelAndView;
import org.springframework.web.servlet.view.RedirectView;

import static org.springframework.format.annotation.DateTimeFormat.ISO.DATE;

@Controller
@ConditionalOnProperty(name = "rating.moderation.web.enabled", havingValue = "true")
@RequestMapping(GdprSupportWebController.PATH)
class GdprSupportWebController {
    static final String PATH = ModerationWebAccess.PATH + "/gdpr/support";
    private static final String VIEW = "moderation";

    private final ModerationController moderation;
    private final GdprSupportCases cases;

    GdprSupportWebController(ModerationController moderation, GdprSupportCases cases) {
        this.moderation = moderation;
        this.cases = cases;
    }

    @ModelAttribute
    void prepareFormToken(CsrfToken token) {
        token.getToken();
    }

    @GetMapping
    @Transactional
    public String list(@RequestParam(required = false) UUID reference,
                       @RequestParam(required = false) UUID accountReference,
                       @RequestParam(defaultValue = "false") boolean includeClosed,
                       @RequestParam(required = false) String cursor, Model model) {
        moderation.requirePrivacyConsoleOperator();
        if (reference != null && accountReference != null) {
            throw invalid("Use either a case or export reference, or a deletion reference.");
        }
        boolean exact = reference != null || accountReference != null;
        var anchor = cursor == null || cursor.isBlank() ? null : PageAnchor.parse(cursor);
        var page = cases.list(reference, accountReference, exact || includeClosed, anchor);
        UUID prefillExport = page.items().stream().anyMatch(item -> item.id().equals(reference)) ? null : reference;
        model.addAttribute("gdprSupport", true)
                .addAttribute("supportToday", cases.today())
                .addAttribute("supportPage", page)
                .addAttribute("supportReference", reference)
                .addAttribute("supportAccountReference", accountReference)
                .addAttribute("supportIncludeClosed", includeClosed)
                .addAttribute("supportNewId", UUID.randomUUID())
                .addAttribute("supportPrefillExport", prefillExport)
                .addAttribute("supportKinds", GdprSupportCases.Kind.values())
                .addAttribute("supportAccessScopes", GdprSupportCases.AccessScope.values())
                .addAttribute("supportSources", GdprSupportCases.Source.values());
        return VIEW;
    }

    @GetMapping("/{id}")
    @Transactional
    public String detail(@PathVariable UUID id, Model model) {
        moderation.requirePrivacyConsoleOperator();
        return detailView(id, model);
    }

    private String detailView(UUID id, Model model) {
        model.addAttribute("gdprSupport", true)
                .addAttribute("supportToday", cases.today())
                .addAttribute("supportCase", cases.get(id))
                .addAttribute("supportVerificationMethods", GdprSupportCases.VerificationMethod.values())
                .addAttribute("supportExtensionReasons", GdprSupportCases.ExtensionReason.values())
                .addAttribute("supportDispositions", GdprSupportCases.Disposition.values());
        return VIEW;
    }

    @PostMapping
    @Transactional
    public ModelAndView create(@RequestParam UUID caseId, @RequestParam GdprSupportCases.Kind kind,
                       @RequestParam(defaultValue = "FULL") GdprSupportCases.AccessScope accessScope,
                       @RequestParam GdprSupportCases.Source source, @RequestParam(required = false) String contactReference,
                       @RequestParam @DateTimeFormat(iso = DATE) LocalDate receivedOn,
                       @RequestParam(required = false) UUID exportReference,
                       @RequestParam(required = false) UUID erasureReference) {
        var operator = moderation.requirePrivacyConsoleOperator();
        cases.create(caseId, kind, accessScope, source, contactReference, receivedOn, exportReference, erasureReference, operator);
        return afterPost(caseId);
    }

    @PostMapping("/{id}/verify")
    @Transactional
    public ModelAndView verify(@PathVariable UUID id, @RequestParam GdprSupportCases.VerificationMethod method,
                               @RequestParam(required = false) UUID verifiedAccount,
                               @RequestParam(defaultValue = "false") boolean confirmVerification) {
        var operator = moderation.requirePrivacyConsoleOperator();
        if (!confirmVerification) throw invalid("Confirm that you verified the requester.");
        cases.verify(id, method, verifiedAccount, operator);
        return afterPost(id);
    }

    @PostMapping("/{id}/extend")
    @Transactional
    public ModelAndView extend(@PathVariable UUID id, @RequestParam @DateTimeFormat(iso = DATE) LocalDate extendedDueOn,
                               @RequestParam GdprSupportCases.ExtensionReason reason,
                               @RequestParam @DateTimeFormat(iso = DATE) LocalDate notifiedOn,
                               @RequestParam(defaultValue = "false") boolean confirmNotice) {
        var operator = moderation.requirePrivacyConsoleOperator();
        if (!confirmNotice) throw invalid("Confirm that you sent the notice and reasons to the requester.");
        cases.extend(id, extendedDueOn, reason, notifiedOn, operator);
        return afterPost(id);
    }

    @PostMapping("/{id}/revoke")
    @Transactional
    public ModelAndView revoke(@PathVariable UUID id, @RequestParam(defaultValue = "false") boolean confirmRevocation) {
        var operator = moderation.requirePrivacyConsoleOperator();
        if (!confirmRevocation) throw invalid("Confirm that you want to revoke this export.");
        cases.revoke(id, operator);
        return afterPost(id);
    }

    @PostMapping("/{id}/close")
    @Transactional
    public ModelAndView close(@PathVariable UUID id, @RequestParam GdprSupportCases.Disposition disposition,
                              @RequestParam @DateTimeFormat(iso = DATE) LocalDate respondedOn,
                              @RequestParam(defaultValue = "false") boolean confirmResponse) {
        var operator = moderation.requirePrivacyConsoleOperator();
        if (!confirmResponse) throw invalid("Confirm that you recorded the response or withdrawal in support.");
        cases.close(id, disposition, respondedOn, operator);
        return afterPost(id);
    }

    private static ModelAndView afterPost(UUID id) {
        var redirect = new RedirectView(PATH + "/" + id);
        redirect.setStatusCode(HttpStatus.SEE_OTHER);
        redirect.setHttp10Compatible(false);
        redirect.setExposeModelAttributes(false);
        return new ModelAndView(redirect);
    }

    @ExceptionHandler(ApiFailure.class)
    ModelAndView failure(ApiFailure failure) {
        var view = new ModelAndView(VIEW);
        view.setStatus(failure.status());
        view.addObject("gdprSupport", true);
        view.addObject("error", failure.status().is5xxServerError() ? "Try again in a moment." : failure.getMessage());
        return view;
    }

    @ExceptionHandler({IllegalArgumentException.class, DateTimeException.class, ServletRequestBindingException.class,
            MethodArgumentTypeMismatchException.class})
    ModelAndView invalidInput() {
        return failure(invalid("Check the entered values and try again."));
    }

    private static ApiFailure invalid(String message) {
        return new ApiFailure(HttpStatus.BAD_REQUEST, "GDPR_CASE_INVALID", message);
    }
}
