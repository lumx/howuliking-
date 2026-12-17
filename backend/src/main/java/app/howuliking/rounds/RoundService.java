package app.howuliking.rounds;

import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;

import app.howuliking.RequestFailures;
import app.howuliking.AccountActionBudget;
import app.howuliking.ApiFailure;
import app.howuliking.PrimarySnapshot;
import app.howuliking.RelationshipLocks;
import app.howuliking.WriteReplay;
import app.howuliking.activity.ActivityWriter;
import app.howuliking.generated.model.Person;
import app.howuliking.generated.model.AudiencePreview;
import app.howuliking.generated.model.ModerationRuleSurface;
import app.howuliking.generated.model.Question;
import app.howuliking.generated.model.Round;
import app.howuliking.media.ContentScreeningService;
import app.howuliking.media.MediaService;
import app.howuliking.media.PublicationModerationService;
import app.howuliking.media.ReviewEvents;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.jdbc.support.SqlArrayValue;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;

@Service
public class RoundService {
    private static final int AUDIENCE_LIMIT = 100;
    private static final int DEFAULT_VOTING_MINUTES = 60;
    private static final int MAX_VOTING_MINUTES = 14 * 24 * 60;
    private static final String ROUND_ACCESS = """
                from rounds r join active_profiles a on a.id = r.owner_id
                join accounts viewer on viewer.id = :viewer and viewer.deleted_at is null and viewer.suspended_at is null
                left join round_recipients rr on rr.round_id = r.id and rr.user_id = :viewer
            """;
    private static final String ROUND_WITH_BALLOT = ROUND_ACCESS
            + "left join ballots b on b.round_id = r.id and b.voter_id = :viewer\n";
    private static final String RESULT_FLAGS = """
                r.owner_id = :viewer as host, r.status = 'OPEN' and r.closes_at > clock_timestamp() as open,
                b.id is not null as voted
            """;
    private static final String VISIBLE_ROUND = """
                where r.id = :id and r.status <> 'DELETED'
                    and viewer.store_review_group is not distinct from
                        (select store_review_group from accounts where id = r.owner_id)
                    and not exists (select from moderation_holds h
                        where (h.surface = 'ROUND' and h.target_id = r.id)
                           or (h.surface = 'PHOTO' and h.target_id = r.asset_id))
                    and (r.owner_id = :viewer or (rr.status in ('INVITED', 'DECLINED')
                        and not exists (select 1 from blocks z
                            where (z.blocker_id = r.owner_id and z.blocked_id = :viewer)
                               or (z.blocker_id = :viewer and z.blocked_id = r.owner_id))))
            """;
    private final ReviewEvents reviews;
    private final TransactionTemplate transactions;
    private final JdbcClient jdbc;
    private final MediaService media;
    private final ContentScreeningService screening;
    private final PublicationModerationService publicationModeration;
    private final ActivityWriter activity;
    private final RoundSummaries summaries;
    private final WriteReplay replay;
    private final RelationshipLocks locks;
    private final AccountActionBudget actionBudget;
    private final String publicUrl;
    private final boolean measure;

    RoundService(TransactionTemplate transactions, JdbcClient jdbc, MediaService media, ContentScreeningService screening,
            ReviewEvents reviews, PublicationModerationService publicationModeration, ActivityWriter activity,
            RoundSummaries summaries, WriteReplay replay, RelationshipLocks locks,
            AccountActionBudget actionBudget,
            @Value("${rating.public-url}") String publicUrl,
            @Value("${rating.product-analytics.enabled:false}") boolean measure) {
        this.transactions = transactions;
        this.measure = measure;
        this.jdbc = jdbc;
        this.media = media;
        this.reviews = reviews;
        this.screening = screening;
        this.publicationModeration = publicationModeration;
        this.activity = activity;
        this.summaries = summaries;
        this.replay = replay;
        this.locks = locks;
        this.actionBudget = actionBudget;
        this.publicUrl = publicUrl.replaceFirst("/+$", "");
    }

    public Round publish(UUID owner, String key, PublishRound request) {
        var text = request.text();
        var confirmed = confirmedAudience(request.recipients(), request.audienceConfirmed());
        publicationModeration.prepareText(ModerationRuleSurface.ROUND,
                Map.of("title", text.title(), "questions", text.questions()));
        return transactions.execute(tx -> publish(owner, key, request, confirmed, false));
    }

    @Transactional
    public Round publishQueued(UUID owner, String key, PublishRound request, Set<UUID> selectedAtSend) {
        return publish(owner, key, request, Set.copyOf(selectedAtSend), true);
    }

    public List<UUID> queuedAudience(UUID owner, String title, List<String> questions, Audience selection,
            Boolean audienceConfirmed) {
        requireProfile(owner);
        screening.checkText(ModerationRuleSurface.ROUND, questions, title);
        var confirmed = confirmedAudience(selection, audienceConfirmed);
        var recipients = eligible(owner, selection, null, null);
        requirePublicationAudience(recipients, confirmed);
        return recipients;
    }

    private Round publish(UUID owner, String key, PublishRound request,
            Set<UUID> selectedAtSend, boolean queued) {
        var text = request.text();
        var selection = request.recipients();
        requireProfile(owner);
        RequestFailures.requireKey(key, "Retry from the send screen.");
        String title = text.title();
        List<String> questions = text.questions();
        String fingerprint = replay.fingerprint(title, request.assetId(), questions,
                selection.friendIds(), selection.groupIds());
        if (request.sourceEditionId()!=null || request.measurementRevision()!=null)
            fingerprint=replay.fingerprint(fingerprint,request.sourceEditionId(),request.measurementRevision());
        var requestedClose = request.closesAt();
        var votingDurationMinutes = request.votingDurationMinutes();
        if (requestedClose != null)
            fingerprint = replay.fingerprint(fingerprint, requestedClose.toInstant().toString());
        if (votingDurationMinutes != null)
            fingerprint = replay.fingerprint(fingerprint, "votingDurationMinutes", votingDurationMinutes);
        screening.checkText(ModerationRuleSurface.ROUND, questions, title);
        var existing = published(owner, key);
        if (existing.isPresent()) {
            return replayRound(owner, existing.get(), fingerprint);
        }
        var audience = selectedAtSend == null ? selection : new Audience(List.copyOf(selectedAtSend), List.of());
        var selected = selectedAtSend == null ? eligible(owner, audience, null, null) : List.copyOf(selectedAtSend);
        checkCapacity(selected.size(), AUDIENCE_LIMIT);
        List<UUID> candidates = locks.lockActiveAccounts(selected);
        if (candidates.isEmpty() && selectedAtSend == null) {
            throw Audience.recipientsRequired();
        }
        media.requireOwnedPhoto(owner, request.assetId());
        var fields = Map.of("title", title, "questions", questions);
        if (!queued) publicationModeration.requireTextAllowed(ModerationRuleSurface.ROUND, fields);
        publicationModeration.requirePhotoAsset(request.assetId(), queued ? fields : null);
        // Hold every relationship lock before creating the round. A concurrent
        // block then waits for this transaction and removes the invitation after
        // commit; a block that won the lock is observed by the fresh recheck.
        UUID sourceAuthor = null;
        if (measure && request.sourceEditionId() != null && request.measurementRevision() != null)
            sourceAuthor = jdbc.sql("select owner_id from moderation_visible_templates where id=:edition and listed and same_account_group(:host,owner_id)")
                    .param("host", owner)
                    .param("edition", request.sourceEditionId()).query(UUID.class).optional().orElse(null);
        locks.lockAll(owner, selectedAtSend == null ? candidates : selectedAtSend, sourceAuthor);
        // A replay can arrive while the original transaction still holds these locks.
        existing = published(owner, key);
        if (existing.isPresent()) return replayRound(owner, existing.get(), fingerprint);
        Set<UUID> lockedCandidates = Set.copyOf(candidates);
        List<UUID> recipients = eligible(owner, audience, null, lockedCandidates);
        requirePublicationAudience(recipients, selectedAtSend);
        var publishedAt = jdbc.sql("select clock_timestamp()").query(OffsetDateTime.class).single();
        validateDeadline(requestedClose, votingDurationMinutes, publishedAt.toInstant());
        var closesAt = requestedClose != null ? requestedClose
                : publishedAt.plusMinutes(votingDurationMinutes == null ? DEFAULT_VOTING_MINUTES : votingDurationMinutes);
        var created = jdbc.sql("""
                insert into rounds (owner_id, title, asset_id, created_at, closes_at, publish_key, publish_fingerprint, collection_enabled)
                values (:owner, :title, :asset, :publishedAt, :closesAt, :key, :fingerprint, :measure)
                on conflict (owner_id, publish_key) do nothing returning id
                """).param("owner", owner).param("title", title).param("asset", request.assetId()).param("key", key)
                .param("publishedAt", publishedAt).param("closesAt", closesAt)
                .param("measure", measure).param("fingerprint", fingerprint).query(UUID.class).optional();
        if (created.isEmpty()) {
            return replayRound(owner, published(owner, key).orElseThrow(), fingerprint);
        }
        UUID id = created.get();
        reviews.enqueue("PHOTO", request.assetId(), 1, owner);
        reviews.enqueue("ROUND", id, 1, owner);
        screening.recordText(ModerationRuleSurface.ROUND, id, questions, title);
        jdbc.sql("""
                insert into round_questions(round_id, position, prompt)
                select :id, position-1, prompt from unnest(:questions::text[]) with ordinality as q(prompt,position)
                """).param("id", id).param("questions", new SqlArrayValue("text", questions.toArray())).update();
        if (sourceAuthor != null) creditTemplate(owner,request,questions);
        invite(owner, id, recipients);
        activity.add(owner, "ROUND_SENT", id);
        summaries.refresh(id);
        return readRound(owner, id);
    }

    private void creditTemplate(UUID owner, PublishRound request, List<String> questions) {
        // Lock the uninterrupted grant and edition before inserting its contribution. A replay
        // returns before this method and withdrawal deletes the total in its own transaction.
        jdbc.sql("""
                with eligible as materialized (
                    select c.audience_id,t.id from product_consent c join moderation_visible_templates t on t.id=:edition
                    join accounts author on author.id=t.owner_id and author.deleted_at is null and author.suspended_at is null
                    where c.account_id=:host and c.enabled and c.notice_version=3 and c.revision=:revision and t.listed
                    and (t.owner_id=:host or exists(select 1 from template_interactions s where s.account_id=:host and s.template_id=t.id and s.saved))
                    and not exists(select 1 from blocks b where (b.blocker_id=:host and b.blocked_id=t.owner_id)
                        or (b.blocked_id=:host and b.blocker_id=t.owner_id))
                    and t.prompts=:prompts
                    for share of c,t
                )
                insert into template_use_contributions(audience_id,template_id,uses) select audience_id,id,1 from eligible
                on conflict(audience_id,template_id) do update set uses=template_use_contributions.uses+1
                """).param("host",owner).param("revision",request.measurementRevision()).param("edition",request.sourceEditionId())
                .param("prompts",new SqlArrayValue("text",questions.toArray())).update();
    }

    private static Set<UUID> confirmedAudience(Audience selection, Boolean confirmed) {
        if (!Boolean.TRUE.equals(confirmed)) return null;
        if (!selection.groupIds().isEmpty()) {
            throw new ApiFailure(HttpStatus.BAD_REQUEST, "INVALID_ROUND", "Use individual friends for a confirmed audience.");
        }
        return Set.copyOf(selection.friendIds());
    }

    private static void requirePublicationAudience(List<UUID> recipients, Set<UUID> confirmed) {
        if (confirmed != null && (recipients.size() != confirmed.size() || !confirmed.containsAll(recipients))) {
            throw new ApiFailure(HttpStatus.CONFLICT, "AUDIENCE_CHANGED", "The confirmed audience changed. Review who can receive invites.");
        }
        if (recipients.isEmpty()) throw Audience.recipientsRequired();
        checkCapacity(recipients.size(), AUDIENCE_LIMIT);
    }

    @Transactional
    public int sendInvites(UUID owner, UUID id, String key, Audience selection) {
        requireProfile(owner);
        RequestFailures.requireKey(key, "Retry from the send screen.");
        String fingerprint = replay.fingerprint(selection.friendIds(), selection.groupIds());
        if (!view(owner, id).host()) {
            throw missing();
        }
        var receipt = jdbc.sql("""
                select added_count, send_fingerprint from round_invite_sends where round_id=:id and send_key=:key
                """).param("id", id).param("key", key).query((row, n) -> {
                    WriteReplay.requireMatch(row.getString(2), fingerprint);
                    return row.getInt(1);
                }).optional();
        if (receipt.isPresent()) return receipt.get();
        var selected = eligible(owner, selection, id, null);
        if (selected.size() > AUDIENCE_LIMIT) checkCapacity(selected.size(), remaining(id));
        List<UUID> candidates = locks.lockActiveAccounts(selected);
        locks.lockAll(owner, candidates);
        RoundState round = locked(id, owner);
        if (!round.host()) {
            throw missing();
        }
        int sending = jdbc.sql("""
                insert into round_invite_sends (round_id, send_key, send_fingerprint)
                values (:id, :key, :fingerprint) on conflict do nothing
                """).param("id", id).param("key", key).param("fingerprint", fingerprint).update();
        if (sending == 0) {
            return jdbc.sql("""
                    select coalesce(added_count, 0), send_fingerprint from round_invite_sends
                    where round_id = :id and send_key = :key
                    """).param("id", id).param("key", key).query((row, index) -> {
                        WriteReplay.requireMatch(row.getString(2), fingerprint);
                        return row.getInt(1);
                    }).single();
        }
        ensureOpen(round.open());
        Set<UUID> lockedCandidates = Set.copyOf(candidates);
        List<UUID> recipients = eligible(owner, selection, id, lockedCandidates);
        checkCapacity(recipients.size(), remaining(id));
        int addedCount = invite(owner, id, recipients);
        if (addedCount > 0) summaries.refresh(id);
        jdbc.sql("update round_invite_sends set added_count = :count where round_id = :id and send_key = :key")
                .param("count", addedCount).param("id", id).param("key", key).update();
        return addedCount;
    }

    @Transactional
    public int sendReminder(UUID owner, UUID id) {
        requireProfile(owner);
        RoundState round = locked(id, owner);
        if (!round.host()) throw missing();
        if (round.remindedCount() != null) return round.remindedCount();
        ensureOpen(round.open());
        List<UUID> waiting = jdbc.sql("""
                select user_id from visible_activity where kind = 'ROUND_INVITE' and entity_id = :id and pending
                order by user_id
                """).param("id", id).query(UUID.class).list();
        if (waiting.isEmpty()) return 0;
        actionBudget.consume(owner, AccountActionBudget.Action.ROUND_INVITES, waiting.size());
        jdbc.sql("update rounds set reminded_count = :count where id = :id")
                .param("id", id).param("count", waiting.size()).update();
        activity.addAll(waiting, "ROUND_REMINDER", id, true);
        return waiting.size();
    }

    @Transactional
    public Round get(UUID viewer, UUID id) {
        PrimarySnapshot.begin(jdbc);
        return readRound(viewer, id);
    }

    private Round readRound(UUID viewer, UUID id) {
        return details(id, view(viewer, id));
    }

    public Round details(UUID id, RoundState state) {
        var questions = jdbc.sql("select id, prompt from round_questions where round_id = :id order by position")
                .param("id", id).query((row, index) -> new Question(row.getObject(1, UUID.class), row.getString(2))).list();
        return new Round(id, state.title(), state.owner(), state.asset(), questions,
                state.open() ? Round.StatusEnum.OPEN : Round.StatusEnum.CLOSED,
                state.host() ? Round.RoleEnum.HOST : Round.RoleEnum.VOTER,
                state.voted(), state.declined(), state.host() && state.hidden(), state.openedAt(), state.closesAt())
                .shareUrl(state.host() ? publicUrl + "/r/" + id : null)
                .remindedCount(state.host() ? Objects.requireNonNullElse(state.remindedCount(), 0) : null);
    }

    public RoundState view(UUID viewer, UUID id) {
        var round = state(id, viewer);
        if (round.declined()) {
            throw missing();
        }
        return round;
    }

    public RoundResultAccess resultAccess(UUID viewer, UUID id) {
        return jdbc.sql("select " + RESULT_FLAGS + ROUND_WITH_BALLOT + VISIBLE_ROUND
                + "and rr.status is distinct from 'DECLINED'\n")
                .param("viewer", viewer).param("id", id)
                .query((row, index) -> new RoundResultAccess(
                        row.getBoolean("host"), row.getBoolean("open"), row.getBoolean("voted")))
                .optional().orElseThrow(RoundService::missing);
    }

    public RoundState locked(UUID id, UUID viewer) {
        lockRound(id, viewer, "for update of r");
        return state(id, viewer);
    }

    public record VoteState(boolean host, boolean declined, boolean open, boolean voted, List<UUID> questions) {}

    public VoteState lockedForVote(UUID id, UUID viewer) {
        lockRound(id, viewer, "for share of r");
        // Fetch only the keys needed for a new ballot. Replays use the stored scores.
        return jdbc.sql("""
                select rr.status = 'DECLINED' as declined,
                    case when b.id is null then array(
                        select q.id from round_questions q where q.round_id=r.id order by q.position
                    ) else '{}'::uuid[] end as questions,
                """ + RESULT_FLAGS + ROUND_WITH_BALLOT + VISIBLE_ROUND)
                .param("viewer", viewer).param("id", id)
                .query((row, index) -> new VoteState(row.getBoolean("host"), row.getBoolean("declined"),
                        row.getBoolean("open"), row.getBoolean("voted"),
                        List.of((UUID[]) row.getArray("questions").getArray())))
                .optional().orElseThrow(RoundService::missing);
    }

    private void lockRound(UUID id, UUID viewer, String lockClause) {
        // LockRows can evaluate projected expressions before it waits for the
        // row lock. Re-read after the lock so the deadline and block predicate
        // are evaluated against the current database state.
        jdbc.sql("select r.id\n" + ROUND_ACCESS + VISIBLE_ROUND + lockClause)
                .param("viewer", viewer).param("id", id).query(UUID.class).optional().orElseThrow(RoundService::missing);
    }

    public void requireProfile(UUID account) {
        requireProfile(account, true);
    }

    private void requireProfile(UUID account, boolean lock) {
        if (jdbc.sql("""
                select id from active_profiles where id = :account
                """ + (lock ? " for share" : "")).param("account", account).query(UUID.class).optional().isEmpty()) {
            throw RequestFailures.profileRequired();
        }
    }

    public static void ensureOpen(boolean open) {
        if (!open) {
            throw new ApiFailure(HttpStatus.CONFLICT, "VOTING_ENDED", "Voting has ended.");
        }
    }

    public static void validateDeadline(OffsetDateTime deadline, Integer durationMinutes, Instant now) {
        if (durationMinutes != null) {
            if (deadline != null) {
                throw new ApiFailure(HttpStatus.UNPROCESSABLE_CONTENT, "ROUND_DEADLINE_INVALID",
                        "Choose either a voting timer or a closing date and time.");
            }
            if (durationMinutes < 1 || durationMinutes > MAX_VOTING_MINUTES) {
                throw new ApiFailure(HttpStatus.UNPROCESSABLE_CONTENT, "ROUND_DEADLINE_INVALID",
                        "Set a voting timer between 1 minute and 14 days.");
            }
        }
        if (deadline != null && !deadline.toInstant().isAfter(now)) {
            throw new ApiFailure(HttpStatus.UNPROCESSABLE_CONTENT, "ROUND_DEADLINE_PASSED",
                    "Choose a closing date and time in the future.");
        }
    }

    @Transactional
    public void close(UUID owner, UUID id) {
        requireHost(owner, id);
        if (jdbc.sql("update rounds set status = 'CLOSED', updated_at = now() where id = :id and status = 'OPEN'")
                .param("id", id).update() > 0) {
            activity.add(owner, "ROUND_CLOSED", id);
        }
    }

    @Transactional
    public void setHidden(UUID owner, UUID id, boolean hidden) {
        requireHost(owner, id);
        jdbc.sql("update rounds set hidden = :hidden, updated_at = now() where id = :id and hidden is distinct from :hidden")
                .param("hidden", hidden).param("id", id).update();
    }

    @Transactional
    public void delete(UUID owner, UUID id) {
        requireProfile(owner);
        if (jdbc.sql("""
                update rounds set status = 'DELETED', updated_at = now()
                where owner_id = :owner and id = :id and status <> 'DELETED'
                """).param("id", id).param("owner", owner).update() != 1) throw missing();
        jdbc.sql("delete from activity_items where entity_id = :id and kind in ('ROUND_INVITE', 'FIRST_BALLOT', 'ALL_VOTES_IN', 'ROUND_CLOSED', 'ROUND_SENT', 'ROUND_REMINDER')")
                .param("id", id).update();
    }

    @Transactional
    public void decline(UUID viewer, UUID id) {
        requireProfile(viewer);
        RoundState state = locked(id, viewer);
        ensureOpen(state.open());
        if (state.host() || state.voted()) {
            throw new ApiFailure(HttpStatus.CONFLICT, "INVITATION_UNAVAILABLE", "This invitation can’t be declined.");
        }
        jdbc.sql("""
                update round_recipients set status = 'DECLINED', responded_at = now()
                where round_id = :id and user_id = :viewer and status = 'INVITED'
                """).param("id", id).param("viewer", viewer).update();
    }

    @Scheduled(fixedDelay = 60_000, initialDelay = 60_000)
    @Transactional
    public void closeExpired() {
        var closed = jdbc.sql("""
                update rounds set status = 'CLOSED', updated_at = now()
                where id in (select id from rounds where status = 'OPEN' and closes_at <= now()
                    order by closes_at limit 100 for update skip locked)
                returning owner_id, id
                """).query((row, index) -> new ActivityWriter.Target(
                        row.getObject("owner_id", UUID.class), row.getObject("id", UUID.class))).list();
        activity.addBatch("ROUND_CLOSED", closed);
    }

    private RoundState state(UUID id, UUID viewer) {
        return jdbc.sql("""
                select r.title, r.asset_id, r.hidden, r.created_at, r.closes_at, r.owner_id, r.reminded_count,
                    rr.status = 'DECLINED' as declined, a.display_name, a.username,
                """ + RESULT_FLAGS + ROUND_WITH_BALLOT + VISIBLE_ROUND)
                .param("viewer", viewer).param("id", id)
                .query((row, index) -> new RoundState(
                        new Person(row.getObject("owner_id", UUID.class), row.getString("display_name"),
                                row.getString("username")),
                        row.getString("title"), row.getObject("asset_id", UUID.class), row.getBoolean("hidden"),
                        row.getBoolean("host"), row.getBoolean("open"), row.getBoolean("voted"),
                        row.getBoolean("declined"), row.getObject("created_at", OffsetDateTime.class),
                        row.getObject("closes_at", OffsetDateTime.class), row.getObject("reminded_count", Integer.class)))
                .optional().orElseThrow(RoundService::missing);
    }

    private void requireHost(UUID owner, UUID id) {
        requireProfile(owner);
        if (!locked(id, owner).host()) {
            throw missing();
        }
    }

    @Transactional
    public Round getPublished(UUID owner, String key) {
        PrimarySnapshot.begin(jdbc);
        requireProfile(owner, false);
        RequestFailures.requireKey(key, "Retry from the send screen.");
        return readRound(owner, published(owner, key).orElseThrow(RoundService::missing).id());
    }

    private java.util.Optional<Published> published(UUID owner, String key) {
        return jdbc.sql("select id, publish_fingerprint from rounds where owner_id = :owner and publish_key = :key")
                .param("owner", owner).param("key", key)
                .query((row, index) -> new Published(row.getObject(1, UUID.class), row.getString(2))).optional();
    }

    private Round replayRound(UUID owner, Published published, String fingerprint) {
        WriteReplay.requireMatch(published.fingerprint(), fingerprint);
        return readRound(owner, published.id());
    }

    private static final String ELIGIBLE = """
                from (
                    select unnest(:friends::uuid[]) as id
                    union
                    select m.user_id from friend_groups g join friend_group_members m on m.group_id = g.id
                    where g.owner_id = :owner and g.id = any(:groups)
                ) selected
                join friendships f on f.user_id = :owner and f.friend_id = selected.id
                join active_profiles a on a.id = selected.id
                where same_account_group(:owner, selected.id)
                    and not exists (select 1 from blocks b where (b.blocker_id = :owner and b.blocked_id = a.id)
                        or (b.blocked_id = :owner and b.blocker_id = a.id))
                and (cast(:round as uuid) is null or not exists (select 1 from round_recipients rr
                    where rr.round_id=:round and rr.user_id=a.id))
                """;

    private JdbcClient.StatementSpec audienceQuery(String columns, String suffix, UUID owner,
            Audience selection, UUID round) {
        return jdbc.sql("select " + columns + " " + ELIGIBLE + suffix).param("owner", owner)
                .param("round", round).param("friends", new SqlArrayValue("uuid", selection.friendIds().toArray()))
                .param("groups", new SqlArrayValue("uuid", selection.groupIds().toArray()));
    }

    private List<UUID> eligible(UUID owner, Audience selection, UUID round, Set<UUID> captured) {
        String filter = captured == null ? "" : " and a.id = any(:captured)";
        var query = audienceQuery("a.id", filter + " order by a.id limit " + (AUDIENCE_LIMIT + 1), owner, selection, round);
        if (captured != null) query = query.param("captured", new SqlArrayValue("uuid", captured.toArray()));
        return query.query(UUID.class).list();
    }

    @Transactional
    public AudiencePreview previewAudience(UUID owner, Audience selection, UUID round) {
        PrimarySnapshot.begin(jdbc);
        if (round != null && !view(owner, round).host()) throw missing();
        int available = round == null ? AUDIENCE_LIMIT : remaining(round);
        // A window count includes every eligible friend even when the response must omit the entire list.
        return audienceQuery("a.id, a.display_name, a.username, count(*) over () as total",
                " order by a.id limit " + Math.max(1, available), owner, selection, round).query(rows -> {
            if (!rows.next()) return new AudiencePreview(List.of(), 0, available);
            int total = rows.getInt("total");
            if (total > available) return new AudiencePreview(List.of(), total, available);
            var people = new ArrayList<Person>(total);
            do {
                people.add(new Person(rows.getObject("id", UUID.class), rows.getString("display_name"),
                        rows.getString("username")));
            } while (rows.next());
            return new AudiencePreview(people, total, available);
        });
    }

    private int remaining(UUID round) {
        int active = jdbc.sql("select count(*) from round_recipients where round_id=:round and status='INVITED'")
                .param("round", round).query(Integer.class).single();
        return Math.max(0, AUDIENCE_LIMIT - active);
    }

    private static void checkCapacity(int added, int remaining) {
        if (added > remaining) throw new ApiFailure(HttpStatus.valueOf(422), "AUDIENCE_LIMIT",
                "There is room for " + remaining + " more friends. Choose fewer recipients.");
    }

    private int invite(UUID owner, UUID id, List<UUID> recipients) {
        List<UUID> added = jdbc.sql("""
                insert into round_recipients (round_id, user_id, collection_enabled)
                select :id, recipient, :measure from unnest(:recipients) as recipient
                on conflict do nothing returning user_id
                """).param("id", id).param("measure", measure).param("recipients", new SqlArrayValue("uuid", recipients.toArray()))
                .query(UUID.class).list();
        actionBudget.consume(owner, AccountActionBudget.Action.ROUND_INVITES, added.size());
        activity.addAll(added, "ROUND_INVITE", id, true);
        return added.size();
    }

    private static ApiFailure missing() {
        return new ApiFailure(HttpStatus.NOT_FOUND, "ROUND_UNAVAILABLE", "This round is unavailable for your account.");
    }

    public record RoundState(Person owner, String title, UUID asset, boolean hidden, boolean host, boolean open,
            boolean voted, boolean declined, OffsetDateTime openedAt, OffsetDateTime closesAt, Integer remindedCount) {
        public RoundResultAccess resultAccess() {
            return new RoundResultAccess(host, open, voted);
        }
    }

    public record RoundResultAccess(boolean host, boolean open, boolean voted) {}

    private record Published(UUID id, String fingerprint) {}
}
