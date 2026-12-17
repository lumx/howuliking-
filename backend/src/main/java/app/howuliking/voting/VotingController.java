package app.howuliking.voting;

import java.util.UUID;

import app.howuliking.ConditionalResponse;
import app.howuliking.CurrentAccount;
import app.howuliking.accounts.AccountService;
import app.howuliking.generated.api.VotingApi;
import app.howuliking.generated.model.BallotInput;
import app.howuliking.generated.model.BallotReceipt;
import app.howuliking.generated.model.RoundResults;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.RestController;

@RestController
class VotingController implements VotingApi {
    private final BallotService ballots;
    private final ConditionalResponse conditional;
    private final AccountService accounts;

    VotingController(BallotService ballots, ConditionalResponse conditional, AccountService accounts) {
        this.ballots = ballots;
        this.conditional = conditional;
        this.accounts = accounts;
    }

    @Override
    public ResponseEntity<BallotReceipt> submitBallot(UUID id, BallotInput input) {
        return ResponseEntity.ok(ballots.submit(accounts.requireCurrentTerms(), id, SubmitBallot.from(input)));
    }

    @Override
    public ResponseEntity<RoundResults> getRoundResults(UUID id, String ifNoneMatch, Boolean includeBallots,
            Boolean compactOwnBallot) {
        return conditional.of(ballots.results(CurrentAccount.id(), id, !Boolean.FALSE.equals(includeBallots),
                Boolean.TRUE.equals(compactOwnBallot)));
    }
}
