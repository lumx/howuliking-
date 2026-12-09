package app.howuliking.templates;

import java.math.BigDecimal;
import java.util.List;
import java.util.UUID;
import app.howuliking.accounts.AccountService;
import app.howuliking.accounts.CurrentUser;
import app.howuliking.generated.api.DiscoveryApi;
import app.howuliking.generated.model.*;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.web.bind.annotation.RestController;

@RestController
class DiscoveryController implements DiscoveryApi {
    private final TemplateDirectory directory;
    private final TemplateService templates;
    private final AccountService accounts;

    DiscoveryController(TemplateDirectory directory,TemplateService templates,AccountService accounts) {
        this.directory=directory;
        this.templates=templates;
        this.accounts=accounts;
    }

    private UUID viewer() {
        return accounts.requireTerms(CurrentUser.accountId(SecurityContextHolder.getContext().getAuthentication(),accounts));
    }

    @Override
    public ResponseEntity<ListingPage> searchListings(String q, String tags, TemplateSort sort, String author,
            Boolean favourites, BigDecimal minRating, String cursor) {
        return ResponseEntity.ok(directory.search(viewer(), q, tags, sort, author, Boolean.TRUE.equals(favourites), minRating, cursor));
    }

    @Override
    public ResponseEntity<TemplateAuthorStats> getTemplateAuthorStats(String username) {
        return ResponseEntity.ok(directory.authorStats(viewer(), username));
    }

    public ResponseEntity<List<TemplateTag>> templateTags() {
        viewer();
        return ResponseEntity.ok(directory.tags());
    }

    public ResponseEntity<Template> setTemplateVisibility(UUID id,VisibilityInput input) {
        return ResponseEntity.ok(TemplateController.template(templates.visibility(viewer(),id,input.getVisibility().getValue())));
    }

    private ResponseEntity<Void> interact(UUID token,TemplateDirectory.Action action,Integer stars) {
        directory.interact(viewer(),token,action,stars);
        return ResponseEntity.noContent().build();
    }
    public ResponseEntity<Void> recordTemplateSave(UUID token) { return interact(token,TemplateDirectory.Action.SAVE,null); }
    public ResponseEntity<Void> favouriteTemplate(UUID token) { return interact(token,TemplateDirectory.Action.FAVOURITE,null); }
    public ResponseEntity<Void> unfavouriteTemplate(UUID token) { return interact(token,TemplateDirectory.Action.UNFAVOURITE,null); }
    public ResponseEntity<Void> rateTemplate(UUID token,TemplateStars input) { return interact(token,TemplateDirectory.Action.RATE,input.getStars()); }
    public ResponseEntity<Void> removeTemplateRating(UUID token) { return interact(token,TemplateDirectory.Action.UNRATE,null); }
}
