package app.howuliking.templates;

import java.util.UUID;

import app.howuliking.accounts.AccountService;
import app.howuliking.generated.api.TemplatesApi;
import app.howuliking.generated.model.PublicTemplate;
import app.howuliking.generated.model.Template;
import app.howuliking.generated.model.TemplatePage;
import app.howuliking.generated.model.TemplateInput;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.RestController;

/** HTTP adapter for the generated template contract. */
@RestController
public class TemplateController implements TemplatesApi {
    private final TemplateService templates;
    private final AccountService accounts;
    private final TemplateDirectory directory;
    private final TemplateMapper mapper;

    public TemplateController(TemplateService templates, AccountService accounts, TemplateDirectory directory, TemplateMapper mapper) {
        this.mapper = mapper;
        this.directory = directory;
        this.templates = templates;
        this.accounts = accounts;
    }

    @Override
    public ResponseEntity<TemplatePage> pageTemplates(String q, String cursor) {
        var page = templates.page(accounts.requireCurrentTerms(), q, cursor);
        return ResponseEntity.ok(new TemplatePage(page.items().stream().map(mapper::template).toList())
                .nextCursor(page.nextCursor()));
    }

    @Override
    public ResponseEntity<Template> createTemplate(TemplateInput input, String idempotencyKey) {
        return ResponseEntity.ok(mapper.template(templates.create(accounts.requireCurrentTerms(), mapper.request(input), idempotencyKey)));
    }

    @Override
    public ResponseEntity<Template> getTemplate(UUID id) {
        return ResponseEntity.ok(mapper.template(templates.get(accounts.ensureCurrentAccount(), id)));
    }

    @Override
    public ResponseEntity<Template> saveTemplate(UUID id, TemplateInput input, Long expectedRevision) {
        return ResponseEntity.ok(mapper.template(templates.update(accounts.requireCurrentTerms(), id, mapper.request(input), expectedRevision)));
    }

    @Override
    public ResponseEntity<Void> deleteTemplate(UUID id) {
        templates.delete(accounts.ensureCurrentAccount(), id);
        return ResponseEntity.noContent().build();
    }

    @Override
    public ResponseEntity<PublicTemplate> getPublicTemplate(UUID shareId) {
        return ResponseEntity.ok(directory.detail(accounts.ensureCurrentAccount(), shareId));
    }

    @Override
    public ResponseEntity<Template> copyPublicTemplate(UUID shareId, String idempotencyKey) {
        return ResponseEntity.ok(mapper.template(templates.copy(accounts.requireCurrentTerms(), shareId, idempotencyKey)));
    }
}
