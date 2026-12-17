package app.howuliking.templates;

import java.util.UUID;

import app.howuliking.accounts.AccountService;
import app.howuliking.generated.api.TemplateEditsApi;
import app.howuliking.generated.model.Template;
import app.howuliking.generated.model.TemplateInteraction;
import app.howuliking.generated.model.VisibilityChange;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.RestController;

@RestController
class TemplateEditsController implements TemplateEditsApi {
    private final TemplateDirectory directory;
    private final TemplateService templates;
    private final AccountService accounts;
    private final TemplateMapper mapper;

    TemplateEditsController(TemplateDirectory directory, TemplateService templates, AccountService accounts,
            TemplateMapper mapper) {
        this.directory = directory;
        this.templates = templates;
        this.accounts = accounts;
        this.mapper = mapper;
    }

    @Override
    public ResponseEntity<Template> changeTemplateVisibility(UUID id, VisibilityChange input) {
        var visibility = TemplateVisibility.valueOf(input.getVisibility().name());
        UUID owner = visibility == TemplateVisibility.PRIVATE ? accounts.ensureCurrentAccount() : accounts.requireCurrentTerms();
        return ResponseEntity.ok(mapper.template(templates.visibility(owner, id, visibility, input.getExpectedRevision())));
    }

    @Override
    public ResponseEntity<Void> updateTemplateInteraction(UUID shareId, TemplateInteraction input) {
        boolean changeRating = input.getStars() != null || input instanceof InteractionPatch patch && patch.ratingSpecified();
        directory.patch(accounts.requireCurrentTerms(), shareId, Boolean.TRUE.equals(input.getSaved()),
                input.getFavourite(), changeRating, input.getStars());
        return ResponseEntity.noContent().build();
    }
}
