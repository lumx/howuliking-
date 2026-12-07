package app.howuliking.voting;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import app.howuliking.ApiFailure;
import app.howuliking.generated.model.Ballot;
import app.howuliking.generated.model.BallotDetails;
import app.howuliking.generated.model.BallotInput;
import app.howuliking.generated.model.BallotReceipt;
import app.howuliking.generated.model.Person;
import app.howuliking.generated.model.QuestionAverage;
import app.howuliking.generated.model.Round;
import app.howuliking.generated.model.RoundResults;
import app.howuliking.generated.model.RoundSummary;
import app.howuliking.generated.model.Score;
import app.howuliking.rounds.RoundService;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.dao.EmptyResultDataAccessException;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.jdbc.support.SqlArrayValue;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;

@Service
public class BallotService {
    private static final int MIN_VISIBLE_BALLOTS = 3;
    private static final String SUMMARY_SELECT = """
            select s.invited_count, s.voted_count,
                case when :host or s.voted_count >= :minimum
                    then round(s.score_total::numeric / nullif(s.score_count, 0), 1)::float8 end as average,
                q.id as question_id, q.position,
                round(s.question_totals[q.position + 1]::numeric / nullif(s.voted_count, 0), 1)::float8 as question_average
            from %s s
            left join round_questions q on q.round_id = s.round_id and (:host or s.voted_count >= :minimum)
            where s.round_id = :round
            """;
    private static final String READ_SUMMARY = SUMMARY_SELECT.formatted("round_summaries");
    private static final String COMPUTE_SUMMARY = SUMMARY_SELECT.formatted("compute_round_summary(:round)");

    private static final String OWN_BALLOT = """
            select b.submitted_at, q.id as question_id, q.position, s.score
            from ballots b
            left join ballot_scores s on s.ballot_id = b.id and s.round_id = b.round_id
            left join round_questions q on q.id = s.question_id and q.round_id = b.round_id
            where b.round_id = :round and b.voter_id = :voter
            """;
    // Join by position to keep each question once, including private scores below the aggregate threshold.
    private static final String VOTER_RESULTS = """
            select summary.*, ballot.submitted_at, ballot.question_id as own_question_id, ballot.score
            from (%s) summary full join (%s) ballot on summary.position = ballot.position
            order by coalesce(summary.position, ballot.position)
            """.formatted(READ_SUMMARY, OWN_BALLOT);

    private final TransactionTemplate transactions;
    private final JdbcClient jdbc;
    private final RoundService rounds;
    private final boolean measure;

    BallotService(TransactionTemplate transactions, JdbcClient jdbc, RoundService rounds,
            @Value("${rating.product-analytics.enabled:false}") boolean measure) {
        this.measure = measure;
        this.transactions = transactions;
        this.jdbc = jdbc;
        this.rounds = rounds;
    }

    public BallotReceipt submit(UUID voter, UUID roundId, BallotInput input) {
        return transactions.execute(status -> storeBallot(voter, roundId, input));
    }

    private BallotReceipt storeBallot(UUID voter, UUID roundId, BallotInput input) {
        rounds.requireProfile(voter);
        var round = rounds.lockedForVote(roundId, voter);
        if (round.host() || round.declined()) {
            throw new ApiFailure(HttpStatus.FORBIDDEN, "BALLOT_UNAVAILABLE", "This invitation can’t be rated.");
        }
        var previous = ownBallot(roundId, voter).orElse(null);
        if (previous != null) return replay(previous, roundId, input);
        RoundService.ensureOpen(round);
        var byQuestion = new HashMap<UUID, Integer>();
        for (Score score : input.getScores()) {
            if (score == null || byQuestion.put(score.getQuestionId(), score.getScore()) != null) {
                throw incompleteBallot();
            }
        }
        var questions = jdbc.sql("select id from round_questions where round_id = :round order by position")
                .param("round", roundId).query(UUID.class).list();
        if (byQuestion.size() != questions.size() || !byQuestion.keySet().containsAll(questions)) {
            throw incompleteBallot();
        }
        // Save the ballot and its ordered scores in one database round trip under the round lock.
        Integer[] orderedScores = questions.stream().map(byQuestion::get).toArray(Integer[]::new);
        var inserted = jdbc.sql("""
                with submitted as (
                    insert into ballots(round_id, voter_id, collection_enabled)
                    values (:round, :voter, :measure)
                    on conflict (round_id, voter_id) do nothing returning id, round_id, submitted_at
                ), saved_scores as (
                    insert into ballot_scores(round_id, ballot_id, question_id, score)
                    select submitted.round_id, submitted.id, scores.question, scores.score
                    from submitted cross join unnest(:questions::uuid[], :scores::integer[]) scores(question, score)
                ), queued_summary as (
                    insert into round_summary_work(round_id) select round_id from submitted
                )
                select id, submitted_at from submitted
                """).param("round", roundId).param("voter", voter).param("measure", measure)
                .param("questions", new SqlArrayValue("uuid", questions.toArray()))
                .param("scores", new SqlArrayValue("integer", (Object[]) orderedScores))
                .query((row, index) -> new StoredBallot(row.getObject("id", UUID.class),
                        row.getObject("submitted_at", OffsetDateTime.class))).optional();
        if (inserted.isEmpty()) {
            // A concurrent insert can win outside this statement's snapshot.
            return replay(ownBallot(roundId, voter).orElseThrow(), roundId, input);
        }
        var ballot = inserted.get();
        // Only a new committed ballot can credit this invite, even if a retry uses another entry point.
        var attribution = input.getNotificationAttribution();
        if (measure && attribution != null) {
            jdbc.sql("""
                    update product_push_receipts p set ballot_id=:ballot
                    from measured_accounts c join visible_activity a on a.user_id=c.account_id
                    where c.account_id=:voter and c.revision=:revision and p.audience_id=c.audience_id
                        and p.dispatch_id=:dispatch and p.activity_id=a.id
                        and a.kind='ROUND_INVITE' and a.entity_id=:round
                    """).param("ballot",ballot.id()).param("voter",voter).param("revision",attribution.getRevision())
                    .param("dispatch",attribution.getDispatchId()).param("round",roundId).update();
        }
        var scores = questions.stream().map(question -> new Score(question, byQuestion.get(question))).toList();
        return new BallotReceipt(scores, ballot.submittedAt(), summary(roundId, false));
    }

    @Transactional
    public Round roundWithInitialResults(UUID viewer, UUID roundId) {
        rounds.beginPrimarySnapshot();
        var state = rounds.view(viewer, roundId);
        var detail = rounds.details(roundId, state);
        if (state.host() || state.voted()) {
            detail.setInitialResults(results(viewer, roundId, state, false, true));
        }
        return detail;
    }

    // PgDog can send BEGIN READ ONLY to a standby even with prefer_primary.
    @Transactional
    public RoundResults results(UUID viewer, UUID roundId, boolean includeBallots, boolean compactOwnBallot) {
        rounds.beginPrimarySnapshot();
        return results(viewer, roundId, rounds.view(viewer, roundId), includeBallots, compactOwnBallot);
    }

    private RoundResults results(UUID viewer, UUID roundId, RoundService.RoundState round, boolean includeBallots,
            boolean compactOwnBallot) {
        var status = round.open() ? RoundResults.StatusEnum.OPEN : RoundResults.StatusEnum.CLOSED;
        if (round.host()) {
            var result = new RoundResults(RoundResults.RoleEnum.HOST, status, summary(roundId, true));
            if (includeBallots) result.setBallots(namedBallots(roundId));
            return result;
        }
        if (!round.voted()) throw voteRequired();
        var snapshot = voterResults(roundId, viewer);
        var summary = snapshot.summary() == null ? summary(roundId, false) : snapshot.summary();
        var result = new RoundResults(RoundResults.RoleEnum.VOTER, status, summary);
        return compactOwnBallot ? result.ownBallotDetails(snapshot.ballot()) : result.ownBallot(receipt(snapshot.ballot(), summary));
    }

    private VoterResults voterResults(UUID roundId, UUID voter) {
        return jdbc.sql(VOTER_RESULTS).param("round", roundId).param("voter", voter)
                .param("host", false).param("minimum", MIN_VISIBLE_BALLOTS).query(rows -> {
                    RoundSummary summary = null;
                    OffsetDateTime submittedAt = null;
                    var scores = new ArrayList<Score>();
                    while (rows.next()) {
                        if (rows.getObject("invited_count") != null) {
                            if (summary == null) summary = summaryCounts(rows);
                            addQuestionAverage(summary, rows);
                        }
                        if (submittedAt == null) submittedAt = rows.getObject("submitted_at", OffsetDateTime.class);
                        addScore(scores, rows, "own_question_id");
                    }
                    if (submittedAt == null) throw voteRequired();
                    return new VoterResults(new BallotDetails(scores, submittedAt), summary);
                });
    }

    private static ApiFailure voteRequired() {
        return new ApiFailure(HttpStatus.FORBIDDEN, "VOTE_REQUIRED", "Submit your ballot to see results.");
    }

    private List<Ballot> namedBallots(UUID roundId) {
        return jdbc.sql("""
                select b.id, b.voter_id, a.display_name, a.username, b.submitted_at, q.id question_id, s.score
                from ballots b join complete_profiles a on a.id = b.voter_id
                join ballot_scores s on s.ballot_id = b.id join round_questions q on q.id = s.question_id
                where b.round_id = :round order by b.submitted_at, b.id, q.position
                """).param("round", roundId).query(row -> {
                    var ballots = new LinkedHashMap<UUID, Ballot>();
                    while (row.next()) {
                        UUID id = row.getObject("id", UUID.class);
                        Ballot ballot = ballots.get(id);
                        if (ballot == null) {
                            var voter = new Person(row.getObject("voter_id", UUID.class),
                                    row.getString("display_name"), row.getString("username"));
                            ballot = new Ballot().voter(voter).submittedAt(row.getObject("submitted_at", OffsetDateTime.class));
                            ballots.put(id, ballot);
                        }
                        ballot.addScoresItem(new Score(row.getObject("question_id", UUID.class), row.getInt("score")));
                    }
                    return List.copyOf(ballots.values());
                });
    }

    private static ApiFailure incompleteBallot() {
        return new ApiFailure(HttpStatus.BAD_REQUEST, "INCOMPLETE_BALLOT", "Choose one score for each question.");
    }

    private BallotReceipt replay(BallotDetails ballot, UUID roundId, BallotInput input) {
        if (input.getScores().size() != ballot.getScores().size()
                || !new HashSet<>(ballot.getScores()).equals(new HashSet<>(input.getScores()))) {
            throw new ApiFailure(HttpStatus.CONFLICT, "BALLOT_ALREADY_SUBMITTED", "Your ratings are already recorded.");
        }
        return receipt(ballot, summary(roundId, false));
    }

    private static BallotReceipt receipt(BallotDetails ballot, RoundSummary summary) {
        return new BallotReceipt(ballot.getScores(), ballot.getSubmittedAt(), summary);
    }

    private Optional<BallotDetails> ownBallot(UUID roundId, UUID voter) {
        return jdbc.sql(OWN_BALLOT + "order by position").param("round", roundId).param("voter", voter).query(row -> {
                    if (!row.next()) return Optional.empty();
                    var submittedAt = row.getObject("submitted_at", OffsetDateTime.class);
                    var scores = new ArrayList<Score>();
                    do {
                        addScore(scores, row, "question_id");
                    } while (row.next());
                    return Optional.of(new BallotDetails(scores, submittedAt));
                });
    }

    private RoundSummary summary(UUID roundId, boolean host) {
        return readSummary(READ_SUMMARY, roundId, host).orElseGet(() ->
                readSummary(COMPUTE_SUMMARY, roundId, host).orElseThrow(() -> new EmptyResultDataAccessException(1)));
    }

    private Optional<RoundSummary> readSummary(String sql, UUID roundId, boolean host) {
        return jdbc.sql(sql + "order by position").param("round", roundId).param("host", host)
                .param("minimum", MIN_VISIBLE_BALLOTS).query(rows -> {
                    return readSummary(rows);
                });
    }

    private static Optional<RoundSummary> readSummary(ResultSet row) throws SQLException {
        if (!row.next()) return Optional.empty();
        var summary = summaryCounts(row);
        do {
            addQuestionAverage(summary, row);
        } while (row.next());
        return Optional.of(summary);
    }

    private static RoundSummary summaryCounts(ResultSet row) throws SQLException {
        return new RoundSummary(row.getInt("invited_count"), row.getInt("voted_count"),
                row.getObject("average", Double.class), new ArrayList<>());
    }

    private static void addQuestionAverage(RoundSummary summary, ResultSet row) throws SQLException {
        UUID question = row.getObject("question_id", UUID.class);
        if (question != null) summary.addQuestionsItem(new QuestionAverage(question,
                row.getObject("question_average", Double.class)));
    }

    private static void addScore(List<Score> scores, ResultSet row, String column) throws SQLException {
        UUID question = row.getObject(column, UUID.class);
        if (question != null) scores.add(new Score(question, row.getInt("score")));
    }

    private record VoterResults(BallotDetails ballot, RoundSummary summary) {}
    private record StoredBallot(UUID id, OffsetDateTime submittedAt) {}
}
