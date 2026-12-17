package app.howuliking.accounts;

import app.howuliking.AccountDeletionService;
import app.howuliking.SessionRevocations;
import app.howuliking.PreviousSessionRevocation;
import app.howuliking.generated.model.PreviousSession;
import app.howuliking.generated.api.AccountsApi;
import app.howuliking.generated.model.Profile;
import app.howuliking.generated.model.ProfileInput;
import app.howuliking.generated.model.TermsAcceptance;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.RestController;

/** HTTP adapter for the generated account contract. */
@RestController
public class AccountController implements AccountsApi {
    private final AccountService accounts;
    private final AccountDeletionService deletion;
    private final AccountProfileMapper profiles;
    private final SessionRevocations sessions;
    private final PreviousSessionRevocation previous;

    public AccountController(AccountService accounts, AccountDeletionService deletion, AccountProfileMapper profiles,
            SessionRevocations sessions, PreviousSessionRevocation previous) {
        this.accounts = accounts;
        this.deletion = deletion;
        this.profiles = profiles;
        this.sessions = sessions;
        this.previous = previous;
    }

    @Override
    public ResponseEntity<Profile> getMe() {
        return ResponseEntity.ok(profiles.toProfile(accounts.currentProfile()));
    }

    @Override
    public ResponseEntity<Profile> saveProfile(ProfileInput input) {
        boolean avatarSpecified = input.getAvatarId() != null || (input instanceof ProfilePatch patch && patch.avatarSpecified());
        AccountProfile value = accounts.update(accounts.ensureCurrentAccount(), new UpdateProfileRequest(
            input.getUsername(), input.getDisplayName(), input.getAvatarId(), avatarSpecified));
        return ResponseEntity.ok(profiles.toProfile(value));
    }

    @Override
    public ResponseEntity<Void> acceptTerms(TermsAcceptance request) {
        accounts.acceptTerms(accounts.ensureCurrentAccount(), request.getVersion());
        return ResponseEntity.noContent().build();
    }

    @Override
    public ResponseEntity<Void> deleteAccount() {
        deletion.delete(accounts.ensureCurrentAccount());
        return ResponseEntity.noContent().build();
    }

    @Override
    public ResponseEntity<Void> revokePreviousSession(PreviousSession input) {
        previous.revoke(input.getSessionId());
        return ResponseEntity.noContent().build();
    }

    @Override
    public ResponseEntity<Void> revokeCurrentSession() {
        sessions.revokeCurrentSession();
        return ResponseEntity.noContent().build();
    }
}
