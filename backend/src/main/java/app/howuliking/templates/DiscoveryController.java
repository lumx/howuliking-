package app.howuliking.templates;

import java.math.BigDecimal;
import java.util.List;
import java.util.UUID;

import app.howuliking.accounts.AccountService;
import app.howuliking.generated.api.DiscoveryApi;
import app.howuliking.generated.model.*;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.RestController;

@RestController
class DiscoveryController implements DiscoveryApi {
    private final TemplateDirectory directory;
    private final AccountService accounts;

    DiscoveryController(TemplateDirectory directory, AccountService accounts) {
        this.directory = directory;
        this.accounts = accounts;
    }

    private UUID viewer() {
        return accounts.requireCurrentTerms();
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

    @Override
    public ResponseEntity<List<TemplateTag>> templateTags() {
        viewer();
        return ResponseEntity.ok(directory.tags());
    }
}
