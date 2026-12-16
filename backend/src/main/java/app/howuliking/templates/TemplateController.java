package app.howuliking.templates;

import java.util.List;
import java.util.UUID;

import app.howuliking.LegacyDirectory;
import app.howuliking.accounts.AccountService;
import app.howuliking.accounts.CurrentUser;
import app.howuliking.generated.api.TemplatesApi;
import app.howuliking.generated.model.PublicTemplate;
import app.howuliking.generated.model.Template;
import app.howuliking.generated.model.TemplatePage;
import app.howuliking.generated.model.TemplateInput;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.web.bind.annotation.RestController;

/** HTTP adapter for the generated template contract. */
@RestController
public class TemplateController implements TemplatesApi {
    private final TemplateService templates;
    private final AccountService accounts;
    private final LegacyDirectory legacy;
    private final TemplateDirectory directory;

    public TemplateController(TemplateService templates, AccountService accounts, LegacyDirectory legacy, TemplateDirectory directory) {
        this.directory=directory;
        this.legacy = legacy;
        this.templates = templates;
        this.accounts = accounts;
    }

    private UUID user() {
        Authentication authentication = SecurityContextHolder.getContext().getAuthentication();
        return CurrentUser.accountId(authentication, accounts);
    }

    @Override
    public ResponseEntity<TemplatePage> pageTemplates(String q, String cursor) {
        var page = templates.page(accounts.requireTerms(user()), q, cursor);
        return ResponseEntity.ok(new TemplatePage(page.items().stream().map(TemplateController::template).toList())
                .nextCursor(page.nextCursor()));
    }

    @Override
    public ResponseEntity<List<Template>> listTemplates() {
        return legacy.response("templates", templates.list(user()), TemplateController::template);
    }

    @Override
    public ResponseEntity<Template> createTemplate(TemplateInput input, String idempotencyKey) {
        return ResponseEntity.ok(template(templates.create(accounts.requireTerms(user()), request(input), idempotencyKey)));
    }

    @Override
    public ResponseEntity<Template> getTemplate(UUID id) {
        return ResponseEntity.ok(template(templates.get(user(), id)));
    }

    @Override
    public ResponseEntity<Template> saveTemplate(UUID id, TemplateInput input, Long expectedRevision) {
        return ResponseEntity.ok(template(templates.update(accounts.requireTerms(user()), id, request(input), expectedRevision)));
    }

    @Override
    public ResponseEntity<Void> deleteTemplate(UUID id) {
        templates.delete(user(), id);
        return ResponseEntity.noContent().build();
    }

    @Override
    public ResponseEntity<Template> publishTemplate(UUID id) {
        return ResponseEntity.ok(template(templates.publish(accounts.requireTerms(user()), id)));
    }

    @Override
    public ResponseEntity<Template> unpublishTemplate(UUID id) {
        return ResponseEntity.ok(template(templates.unpublish(user(), id)));
    }

    @Override
    public ResponseEntity<PublicTemplate> getPublicTemplate(UUID shareId) {
        return ResponseEntity.ok(directory.detail(user(),shareId));
    }

    @Override
    public ResponseEntity<Template> copyPublicTemplate(UUID shareId, String idempotencyKey) {
        return ResponseEntity.ok(template(templates.copy(accounts.requireTerms(user()), shareId.toString(), idempotencyKey)));
    }

    private static TemplateRequest request(TemplateInput input) {
        return new TemplateRequest(input.getName(), input.getDescription(), input.getQuestions(),input.getTagIds(),input.getSourceId(),
                input.getVisibility() == null ? null : input.getVisibility().getValue(),
                input.getCoverId(), Boolean.TRUE.equals(input.getRemoveCover()));
    }

    static Template template(TemplateView value) {
        UUID shareId = value.shareId() == null ? null : UUID.fromString(value.shareId());
        Template result = new Template(value.editRevision(), value.id(), value.name(), value.questions(), value.builtIn());
        result.setShareId(shareId);
        return result.coverId(value.coverId()).description(value.description()).tagIds(value.tagIds()).sourceId(value.sourceId()).listed(value.listed())
                .everListed(value.everListed()).borrowed(value.borrowed());
    }

}
