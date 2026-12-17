package app.howuliking.rounds;

import java.util.UUID;

import app.howuliking.ConditionalResponse;
import app.howuliking.CurrentAccount;
import app.howuliking.accounts.AccountService;
import app.howuliking.generated.api.RoundsApi;
import app.howuliking.generated.model.HiddenInput;
import app.howuliking.generated.model.AudiencePreview;
import app.howuliking.generated.model.PublishRoundRequest;
import app.howuliking.generated.model.RecipientSelection;
import app.howuliking.generated.model.Round;
import app.howuliking.generated.model.RoundInviteResult;
import app.howuliking.generated.model.RoundReminderResult;
import app.howuliking.generated.model.RoundPage;
import app.howuliking.generated.model.RoundSort;
import app.howuliking.generated.model.RoundStatusFilter;
import app.howuliking.voting.BallotService;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.RestController;

@RestController
class RoundController implements RoundsApi {
    private final RoundService rounds;
    private final RoundDirectory directory;
    private final ConditionalResponse conditional;
    private final AccountService accounts;
    private final BallotService ballots;

    RoundController(RoundService rounds, RoundDirectory directory, ConditionalResponse conditional,
            AccountService accounts, BallotService ballots) {
        this.directory = directory;
        this.rounds = rounds;
        this.conditional = conditional;
        this.accounts = accounts;
        this.ballots = ballots;
    }

    @Override
    public ResponseEntity<Round> publishRound(String idempotencyKey, PublishRoundRequest input) {
        return ResponseEntity.ok(rounds.publish(accounts.requireCurrentTerms(), idempotencyKey, RoundMapper.publish(input)));
    }

    @Override
    public ResponseEntity<Round> getPublishedRound(String idempotencyKey) {
        return ResponseEntity.ok(rounds.getPublished(CurrentAccount.id(), idempotencyKey));
    }

    @Override
    public ResponseEntity<Round> getRound(UUID id, Boolean includeInitialResults) {
        UUID viewer = CurrentAccount.id();
        return ResponseEntity.ok(Boolean.TRUE.equals(includeInitialResults)
                ? ballots.roundWithInitialResults(viewer, id) : rounds.get(viewer, id));
    }

    @Override
    public ResponseEntity<RoundPage> listRounds(RoundSort sort, Boolean includeHidden, Boolean openOnly, RoundStatusFilter status,
            String month, Integer year, String timeZone, String cursor, String q, String ifNoneMatch) {
        var filter = status != null ? status : Boolean.TRUE.equals(openOnly) ? RoundStatusFilter.OPEN : RoundStatusFilter.ALL;
        return conditional.of(directory.list(CurrentAccount.id(), sort, Boolean.TRUE.equals(includeHidden),
                filter, month, year, timeZone, cursor, q));
    }

    @Override
    public ResponseEntity<AudiencePreview> previewAudience(RecipientSelection selection, UUID roundId) {
        return ResponseEntity.ok(rounds.previewAudience(accounts.requireCurrentTerms(), RoundMapper.audience(selection), roundId));
    }

    @Override
    public ResponseEntity<RoundInviteResult> sendRoundInvites(UUID id, String idempotencyKey, RecipientSelection input) {
        int addedCount = rounds.sendInvites(accounts.requireCurrentTerms(), id, idempotencyKey, RoundMapper.audience(input));
        return ResponseEntity.ok(new RoundInviteResult(addedCount));
    }

    @Override
    public ResponseEntity<RoundReminderResult> sendRoundReminder(UUID id) {
        int count = rounds.sendReminder(accounts.requireCurrentTerms(), id);
        return ResponseEntity.ok(new RoundReminderResult(count));
    }

    @Override
    public ResponseEntity<Void> closeRound(UUID id) {
        rounds.close(CurrentAccount.id(), id);
        return ResponseEntity.noContent().build();
    }

    @Override
    public ResponseEntity<Void> setRoundHidden(UUID id, HiddenInput input) {
        rounds.setHidden(CurrentAccount.id(), id, input.getHidden());
        return ResponseEntity.noContent().build();
    }

    @Override
    public ResponseEntity<Void> deleteRound(UUID id) {
        rounds.delete(CurrentAccount.id(), id);
        return ResponseEntity.noContent().build();
    }

    @Override
    public ResponseEntity<Void> declineRound(UUID id) {
        rounds.decline(CurrentAccount.id(), id);
        return ResponseEntity.noContent().build();
    }
}
