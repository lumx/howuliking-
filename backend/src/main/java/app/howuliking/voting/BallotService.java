package app.howuliking.voting;

import java.time.OffsetDateTime;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.UUID;

import app.howuliking.ApiFailure;
import app.howuliking.activity.ActivityWriter;
import app.howuliking.generated.model.Ballot;
import app.howuliking.generated.model.BallotInput;
import app.howuliking.generated.model.BallotReceipt;
import app.howuliking.generated.model.Person;
import app.howuliking.generated.model.QuestionAverage;
import app.howuliking.generated.model.RoundResults;
import app.howuliking.generated.model.RoundSummary;
import app.howuliking.generated.model.Score;
import app.howuliking.rounds.RoundService;
import app.howuliking.rounds.RoundSummaries;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.jdbc.support.SqlArrayValue;
import org.springframework.transaction.annotation.Transactional;

@Service
class BallotService {
    private static final int MIN_VISIBLE_BALLOTS = 3;

    private final JdbcClient jdbc;
    private final ActivityWriter activity;
    private final RoundService rounds;
    private final RoundSummaries summaries;
    private final boolean measure;

    BallotService(JdbcClient jdbc, ActivityWriter activity, RoundService rounds, RoundSummaries summaries,
            @Value("${rating.product-analytics.enabled:false}") boolean measure) {
        this.measure = measure;
        this.jdbc = jdbc;
        this.activity = activity;
        this.rounds = rounds;
        this.summaries = summaries;
    }

    @Transactional
    public BallotReceipt submit(UUID voter, UUID roundId, BallotInput input) {
        rounds.requireProfile(voter);
        var round = rounds.locked(roundId, voter);
        if (round.host() || round.declined()) {
            throw new ApiFailure(HttpStatus.FORBIDDEN, "BALLOT_UNAVAILABLE", "This invitation can’t be rated.");
        }
        var previous = ownBallot(roundId, voter);
        if (previous != null) {
            var recorded = receipt(roundId, previous, summary(roundId, false));
            if (input.getScores().size() != recorded.getScores().size()
                    || !new HashSet<>(recorded.getScores()).equals(new HashSet<>(input.getScores()))) {
                throw new ApiFailure(HttpStatus.CONFLICT, "BALLOT_ALREADY_SUBMITTED", "Your ratings are already recorded.");
            }
            return recorded;
        }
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
        var ballot = jdbc.sql("insert into ballots(round_id, voter_id, collection_enabled) values (:round, :voter, :measure) returning id, submitted_at")
                .param("round", roundId).param("voter", voter).param("measure", measure)
                .query((row, index) -> new StoredBallot(row.getObject(1, UUID.class),
                        row.getObject(2, OffsetDateTime.class))).single();
        // Summaries use question order, even when the caller sends scores out of order.
        Integer[] orderedScores = questions.stream().map(byQuestion::get).toArray(Integer[]::new);
        jdbc.sql("""
                insert into ballot_scores(round_id, ballot_id, question_id, score)
                select :round, :ballot, question, score from unnest(:questions::uuid[], :scores::integer[]) s(question,score)
                """).param("round", roundId).param("ballot", ballot.id()).param("questions", new SqlArrayValue("uuid", questions.toArray()))
                .param("scores", new SqlArrayValue("integer", (Object[]) orderedScores)).update();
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
        // The locked round serializes this increment with revocation and summary rebuilds.
        int updated = jdbc.sql("""
                update round_summaries set voted_count=voted_count+1, score_count=score_count+:count,
                    score_total=score_total+:total, question_totals=array(
                        select old+added from unnest(question_totals, :scores::integer[]) with ordinality
                        as s(old,added,pos) order by pos)
                where round_id=:round and cardinality(question_totals)=:count
                """).param("round", roundId).param("count", orderedScores.length)
                .param("total", byQuestion.values().stream().mapToInt(Integer::intValue).sum())
                .param("scores", new SqlArrayValue("integer", (Object[]) orderedScores)).update();
        if (updated == 0) summaries.refresh(roundId);
        var summary = summary(roundId, false);
        if (summary.getVotedCount() == 1) {
            activity.add(round.owner().getId(), "FIRST_BALLOT", roundId);
        }
        return receipt(roundId, ballot, summary);
    }

    // PgDog can send BEGIN READ ONLY to a standby even with prefer_primary.
    @Transactional
    public RoundResults results(UUID viewer, UUID roundId, boolean includeBallots) {
        rounds.beginPrimarySnapshot();
        var round = rounds.view(viewer, roundId);
        var own = round.host() ? null : ownBallot(roundId, viewer);
        if (!round.host() && own == null) {
            throw new ApiFailure(HttpStatus.FORBIDDEN, "VOTE_REQUIRED", "Submit your ballot to see results.");
        }
        var summary = summary(roundId, round.host());
        var result = new RoundResults(round.host() ? RoundResults.RoleEnum.HOST : RoundResults.RoleEnum.VOTER,
                round.open() ? RoundResults.StatusEnum.OPEN : RoundResults.StatusEnum.CLOSED, summary);
        if (round.host()) {
            if (includeBallots) result.setBallots(namedBallots(roundId));
        } else {
            result.setOwnBallot(receipt(roundId, own, summary));
        }
        return result;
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

    private BallotReceipt receipt(UUID roundId, StoredBallot ballot, RoundSummary summary) {
        List<Score> scores = jdbc.sql("""
                select s.question_id, s.score from ballot_scores s join round_questions q on q.id = s.question_id
                where q.round_id = :round and s.ballot_id = :id order by q.position
                """).param("round", roundId).param("id", ballot.id())
                .query((row, index) -> new Score(row.getObject(1, UUID.class), row.getInt(2))).list();
        return new BallotReceipt(scores, ballot.submittedAt(), summary);
    }

    private StoredBallot ownBallot(UUID roundId, UUID voter) {
        return jdbc.sql("select id, submitted_at from ballots where round_id = :round and voter_id = :voter")
                .param("round", roundId).param("voter", voter).query((row, index) -> new StoredBallot(
                        row.getObject(1, UUID.class), row.getObject(2, OffsetDateTime.class))).optional().orElse(null);
    }

    private RoundSummary summary(UUID roundId, boolean host) {
        var counts = jdbc.sql("""
                select invited_count, voted_count, round(score_total::numeric / nullif(score_count, 0), 1)::float8
                from round_summaries where round_id = :round
                """).param("round", roundId).query((row, index) -> new SummaryCounts(
                        row.getInt(1), row.getInt(2), row.getObject(3, Double.class))).single();
        if (!host && counts.votedCount() < MIN_VISIBLE_BALLOTS) {
            return new RoundSummary(counts.invitedCount(), counts.votedCount(), null, List.of());
        }
        var averages = jdbc.sql("""
                select q.id, round(s.question_totals[q.position + 1]::numeric / nullif(s.voted_count, 0), 1)::float8
                from round_questions q join round_summaries s on s.round_id = q.round_id
                where q.round_id = :round order by q.position
                """).param("round", roundId)
                .query((row, index) -> new QuestionAverage(row.getObject(1, UUID.class), row.getObject(2, Double.class))).list();
        return new RoundSummary(counts.invitedCount(), counts.votedCount(), counts.average(), averages);
    }

    private record SummaryCounts(int invitedCount, int votedCount, Double average) {}

    private record StoredBallot(UUID id, OffsetDateTime submittedAt) {}
}
