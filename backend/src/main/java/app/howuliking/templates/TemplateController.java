package app.howuliking.templates;

import java.math.BigDecimal;
import java.util.List;
import java.util.UUID;

import app.howuliking.accounts.AccountService;
import app.howuliking.generated.api.DiscoveryApi;
import app.howuliking.generated.api.TemplateEditsApi;
import app.howuliking.generated.api.TemplatesApi;
import app.howuliking.generated.model.ListingPage;
import app.howuliking.generated.model.PublicTemplate;
import app.howuliking.generated.model.Template;
import app.howuliking.generated.model.TemplateAuthorStats;
import app.howuliking.generated.model.TemplateInput;
import app.howuliking.generated.model.TemplateInteraction;
import app.howuliking.generated.model.TemplatePage;
import app.howuliking.generated.model.TemplateSort;
import app.howuliking.generated.model.TemplateTag;
import app.howuliking.generated.model.VisibilityChange;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.RestController;

/** HTTP adapter for the generated template contract. */
@RestController
public record TemplateController(
        TemplateService templates,
        AccountService accounts,
        TemplateDirectory directory,
        TemplateMapper mapper) implements TemplatesApi, TemplateEditsApi, DiscoveryApi {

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

    @Override
    public ResponseEntity<ListingPage> searchListings(String q, String tags, TemplateSort sort, String author,
            Boolean favourites, BigDecimal minRating, String cursor) {
        return ResponseEntity.ok(directory.search(accounts.requireCurrentTerms(), q, tags, sort, author, Boolean.TRUE.equals(favourites), minRating, cursor));
    }

    @Override
    public ResponseEntity<TemplateAuthorStats> getTemplateAuthorStats(String username) {
        return ResponseEntity.ok(directory.authorStats(accounts.requireCurrentTerms(), username));
    }

    @Override
    public ResponseEntity<List<TemplateTag>> templateTags() {
        accounts.requireCurrentTerms();
        return ResponseEntity.ok(directory.tags());
    }
}
