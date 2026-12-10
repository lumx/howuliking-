package app.howuliking;

import java.time.DateTimeException;
import java.util.UUID;

import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Controller;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.ui.Model;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.servlet.ModelAndView;

@Controller
@ConditionalOnProperty(name = "rating.moderation.web.enabled", havingValue = "true")
class GdprErasureWebController {
    private final ModerationController moderation;
    private final GdprErasureStatus erasure;

    GdprErasureWebController(ModerationController moderation, GdprErasureStatus erasure) {
        this.moderation = moderation;
        this.erasure = erasure;
    }

    @GetMapping(ModerationWebAccess.PATH + "/gdpr/erasure")
    @Transactional
    String erasure(@RequestParam(required = false) UUID reference, @RequestParam(required = false) String cursor,
                   Model model) {
        moderation.requirePrivacyConsoleOperator();
        PageAnchor anchor;
        try {
            anchor = reference == null && cursor != null ? PageAnchor.parse(cursor) : null;
        } catch (IllegalArgumentException | DateTimeException invalid) {
            throw new ApiFailure(HttpStatus.BAD_REQUEST, "INVALID_INPUT", "Open the GDPR erasure list again.");
        }
        model.addAttribute("gdprErasure", erasure.page(reference, anchor))
                .addAttribute("erasureReference", reference).addAttribute("erasureCursor", cursor);
        return "moderation";
    }

    @ExceptionHandler(ApiFailure.class)
    ModelAndView unavailable(ApiFailure failure) {
        var model = new ModelAndView("moderation");
        model.setStatus(failure.status());
        model.addObject("error", failure.status().is5xxServerError() ? "Try again in a moment." : failure.getMessage());
        return model;
    }
}
