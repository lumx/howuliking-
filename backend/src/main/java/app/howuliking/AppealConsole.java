package app.howuliking;

import java.util.UUID;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.http.*;
import org.springframework.security.web.csrf.CsrfToken;
import org.springframework.stereotype.Controller;
import org.springframework.ui.Model;
import org.springframework.web.bind.annotation.*;

@Controller
@ConditionalOnProperty(name="rating.moderation.web.enabled", havingValue="true")
@RequestMapping(ModerationWebAccess.PATH + "/appeals")
class AppealConsole {
    private final AppealReviews reviews;

    AppealConsole(AppealReviews reviews) { this.reviews = reviews; }

    @ModelAttribute
    void csrf(CsrfToken token) { token.getToken(); }

    @GetMapping
    String queue(Model model) {
        var backlog = reviews.queue();
        model.addAttribute("appeals", backlog.getAppeals());
        model.addAttribute("exhausted", backlog.getExhausted());
        return "moderation-appeals";
    }

    @GetMapping("/{id}")
    String detail(@PathVariable UUID id, Model model) {
        model.addAttribute("appeal", reviews.detail(id));
        return "moderation-appeals";
    }

    @GetMapping("/{id}/photo")
    ResponseEntity<byte[]> photo(@PathVariable UUID id) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).contentType(MediaType.IMAGE_JPEG).body(reviews.photo(id));
    }

    @PostMapping("/{id}/resolve")
    String resolve(@PathVariable UUID id, @RequestParam String outcome, @RequestParam String reason) {
        reviews.resolve(id, outcome, reason);
        return "redirect:" + ModerationWebAccess.PATH + "/appeals/" + id;
    }

    @PostMapping("/{id}/retry")
    String retry(@PathVariable UUID id) {
        reviews.retry(id);
        return "redirect:" + ModerationWebAccess.PATH + "/appeals";
    }
}
