package app.howuliking.rounds;

import java.math.BigDecimal;
import java.time.DateTimeException;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.YearMonth;
import java.time.ZoneId;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;

import app.howuliking.ApiFailure;
import app.howuliking.AccountActionBudget;
import app.howuliking.DirectoryPage;
import app.howuliking.PageAnchor;
import app.howuliking.PageSizes;
import app.howuliking.RelationshipLocks;
import app.howuliking.WriteReplay;
import app.howuliking.activity.ActivityWriter;
import app.howuliking.generated.model.Person;
import app.howuliking.generated.model.AudiencePreview;
import app.howuliking.generated.model.ModerationRuleSurface;
import app.howuliking.generated.model.PublishRoundRequest;
import app.howuliking.generated.model.Question;
import app.howuliking.generated.model.RecipientSelection;
import app.howuliking.generated.model.Round;
import app.howuliking.generated.model.RoundCard;
import app.howuliking.generated.model.RoundPage;
import app.howuliking.generated.model.RoundSort;
import app.howuliking.generated.model.RoundStatusFilter;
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
    private static final int DEFAULT_VOTING_MINUTES = 14 * 24 * 60;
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
                where r.id = :id and same_account_group(:viewer, r.owner_id) and r.status <> 'DELETED' and moderation_round_visible(r.id,r.asset_id)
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

    public Round publish(UUID owner, String key, PublishRoundRequest request) {
        var text = new RoundText(request.getTitle(), request.getQuestions());
        publicationModeration.prepareText(ModerationRuleSurface.ROUND,
                Map.of("title", text.title(), "questions", text.questions()));
        return transactions.execute(tx -> publish(owner, key, request,
                confirmedAudience(request.getRecipients(), request.getAudienceConfirmed()), false));
    }

    @Transactional
    public Round publishQueued(UUID owner, String key, PublishRoundRequest request, Set<UUID> selectedAtSend) {
        return publish(owner, key, request, selectedAtSend, true);
    }

    public List<UUID> queuedAudience(UUID owner, String title, List<String> questions, RecipientSelection selection,
            Boolean audienceConfirmed) {
        requireProfile(owner);
        screening.checkText(ModerationRuleSurface.ROUND, questions, title);
        selection = normalizeSelection(selection);
        var confirmed = confirmedAudience(selection, audienceConfirmed);
        var recipients = eligible(owner, selection, null, null);
        requirePublicationAudience(recipients, confirmed);
        return recipients;
    }

    private Round publish(UUID owner, String key, PublishRoundRequest request, Set<UUID> selectedAtSend, boolean queued) {
        requireProfile(owner);
        requireKey(key);
        var text = new RoundText(request.getTitle(), request.getQuestions());
        String title = text.title();
        List<String> questions = text.questions();
        var selection = normalizeSelection(request.getRecipients());
        String fingerprint = replay.fingerprint(title, request.getAssetId(), questions,
                selection.getFriendIds(), selection.getGroupIds());
        if (request.getSourceEditionId()!=null || request.getMeasurementRevision()!=null)
            fingerprint=replay.fingerprint(fingerprint,request.getSourceEditionId(),request.getMeasurementRevision());
        var requestedClose = request.getClosesAt();
        var votingDurationMinutes = request.getVotingDurationMinutes();
        if (requestedClose != null)
            fingerprint = replay.fingerprint(fingerprint, requestedClose.toInstant().toString());
        if (votingDurationMinutes != null)
            fingerprint = replay.fingerprint(fingerprint, "votingDurationMinutes", votingDurationMinutes);
        screening.checkText(ModerationRuleSurface.ROUND, questions, title);
        var existing = published(owner, key);
        if (existing.isPresent()) {
            return replayRound(owner, existing.get(), fingerprint);
        }
        var audience = selectedAtSend == null ? selection : new RecipientSelection(List.copyOf(selectedAtSend), List.of());
        var selected = selectedAtSend == null ? eligible(owner, audience, null, null) : List.copyOf(selectedAtSend);
        checkCapacity(selected.size(), AUDIENCE_LIMIT);
        List<UUID> candidates = locks.lockActiveAccounts(selected);
        if (candidates.isEmpty() && selectedAtSend == null) {
            throw recipientsRequired();
        }
        media.requireOwnedPhoto(owner, request.getAssetId());
        var fields = Map.of("title", title, "questions", questions);
        if (!queued) publicationModeration.requireTextAllowed(ModerationRuleSurface.ROUND, fields);
        publicationModeration.requirePhotoAsset(request.getAssetId(), queued ? fields : null);
        // Hold every relationship lock before creating the round. A concurrent
        // block then waits for this transaction and removes the invitation after
        // commit; a block that won the lock is observed by the fresh recheck.
        UUID sourceAuthor = null;
        if (measure && request.getSourceEditionId() != null && request.getMeasurementRevision() != null)
            sourceAuthor = jdbc.sql("select owner_id from moderation_visible_templates where id=:edition and listed and same_account_group(:host,owner_id)")
                    .param("host", owner)
                    .param("edition", request.getSourceEditionId()).query(UUID.class).optional().orElse(null);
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
                """).param("owner", owner).param("title", title).param("asset", request.getAssetId()).param("key", key)
                .param("publishedAt", publishedAt).param("closesAt", closesAt)
                .param("measure", measure).param("fingerprint", fingerprint).query(UUID.class).optional();
        if (created.isEmpty()) {
            return replayRound(owner, published(owner, key).orElseThrow(), fingerprint);
        }
        UUID id = created.get();
        reviews.enqueue("PHOTO", request.getAssetId(), 1, owner);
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

    private void creditTemplate(UUID owner, PublishRoundRequest request, List<String> questions) {
        // Lock the uninterrupted grant and edition before inserting its contribution. A replay
        // returns before this method and withdrawal deletes the total in its own transaction.
        jdbc.sql("""
                with eligible as materialized (
                    select c.audience_id,t.id from product_consent c join moderation_visible_templates t on t.id=:edition
                    join accounts author on author.id=t.owner_id and author.deleted_at is null and author.suspended_at is null
                    where c.account_id=:host and c.enabled and c.notice_version=3 and c.revision=:revision and t.listed
                    and (t.owner_id=:host or exists(select 1 from template_saves s where s.account_id=:host and s.template_id=t.id))
                    and not exists(select 1 from blocks b where (b.blocker_id=:host and b.blocked_id=t.owner_id)
                        or (b.blocked_id=:host and b.blocker_id=t.owner_id))
                    and array(select q.prompt::text from template_questions q where q.template_id=t.id order by position)=:prompts
                    for share of c,t
                )
                insert into template_use_contributions(audience_id,template_id,uses) select audience_id,id,1 from eligible
                on conflict(audience_id,template_id) do update set uses=template_use_contributions.uses+1
                """).param("host",owner).param("revision",request.getMeasurementRevision()).param("edition",request.getSourceEditionId())
                .param("prompts",new SqlArrayValue("text",questions.toArray())).update();
    }

    private static ApiFailure recipientsRequired() {
        return new ApiFailure(HttpStatus.BAD_REQUEST, "RECIPIENT_REQUIRED", "Choose at least one accepted friend.");
    }

    private static Set<UUID> confirmedAudience(RecipientSelection selection, Boolean confirmed) {
        if (!Boolean.TRUE.equals(confirmed)) return null;
        if (!selection.getGroupIds().isEmpty()) {
            throw new ApiFailure(HttpStatus.BAD_REQUEST, "INVALID_ROUND", "Use individual friends for a confirmed audience.");
        }
        return Set.copyOf(selection.getFriendIds());
    }

    private static void requirePublicationAudience(List<UUID> recipients, Set<UUID> confirmed) {
        if (confirmed != null && (recipients.size() != confirmed.size() || !confirmed.containsAll(recipients))) {
            throw new ApiFailure(HttpStatus.CONFLICT, "AUDIENCE_CHANGED", "The confirmed audience changed. Review who can receive invites.");
        }
        if (recipients.isEmpty()) throw recipientsRequired();
        checkCapacity(recipients.size(), AUDIENCE_LIMIT);
    }

    @Transactional
    public int sendInvites(UUID owner, UUID id, String key, RecipientSelection selection) {
        requireProfile(owner);
        requireKey(key);
        selection = normalizeSelection(selection);
        String fingerprint = replay.fingerprint(selection.getFriendIds(), selection.getGroupIds());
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
        ensureOpen(round);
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
        ensureOpen(round);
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
        beginPrimarySnapshot();
        return readRound(viewer, id);
    }

    /** PgDog reuses server connections after commit. JDBC session isolation can leak to the next writer. */
    public void beginPrimarySnapshot() {
        jdbc.sql("set transaction isolation level repeatable read").update();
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
        return lockAndRead(id, viewer, "for update of r");
    }

    public RoundState lockedForVote(UUID id, UUID viewer) {
        return lockAndRead(id, viewer, "for share of r");
    }

    private RoundState lockAndRead(UUID id, UUID viewer, String lockClause) {
        // LockRows can evaluate projected expressions before it waits for the
        // row lock. Re-read after the lock so the deadline and block predicate
        // are evaluated against the current database state.
        jdbc.sql("select r.id\n" + ROUND_ACCESS + VISIBLE_ROUND + lockClause)
                .param("viewer", viewer).param("id", id).query(UUID.class).optional().orElseThrow(RoundService::missing);
        return state(id, viewer);
    }

    public void requireProfile(UUID account) {
        requireProfile(account, true);
    }

    private void requireProfile(UUID account, boolean lock) {
        if (jdbc.sql("""
                select id from active_profiles where id = :account
                """ + (lock ? " for share" : "")).param("account", account).query(UUID.class).optional().isEmpty()) {
            throw new ApiFailure(HttpStatus.NOT_FOUND, "PROFILE_REQUIRED", "Finish setting up your profile.");
        }
    }

    public static void ensureOpen(RoundState round) {
        if (!round.open()) {
            throw new ApiFailure(HttpStatus.CONFLICT, "VOTING_ENDED", "Voting has ended.");
        }
    }

    public static void validateDeadline(OffsetDateTime deadline, Integer durationMinutes, Instant now) {
        if (durationMinutes != null) {
            if (deadline != null) {
                throw new ApiFailure(HttpStatus.UNPROCESSABLE_CONTENT, "ROUND_DEADLINE_INVALID",
                        "Choose either a voting timer or a closing date and time.");
            }
            if (durationMinutes < 1 || durationMinutes > DEFAULT_VOTING_MINUTES) {
                throw new ApiFailure(HttpStatus.UNPROCESSABLE_CONTENT, "ROUND_DEADLINE_INVALID",
                        "Set a voting timer between 1 minute and 14 days.");
            }
        }
        if (deadline != null && !deadline.toInstant().isAfter(now)) {
            throw new ApiFailure(HttpStatus.UNPROCESSABLE_CONTENT, "ROUND_DEADLINE_PASSED",
                    "Choose a closing date and time in the future.");
        }
    }

    public RoundPage list(UUID owner, RoundSort sort, boolean includeHidden, RoundStatusFilter status, String month, Integer year,
            String timeZone, String cursor, String q) {
        OffsetDateTime start = null;
        OffsetDateTime end = null;
        int legacyOffset = 0;
        PageAnchor anchor = null;
        BigDecimal rank = null;
        RoundSort sortOrder = sort == null ? RoundSort.DATE : sort;
        try {
            if (cursor != null) {
                if (cursor.matches("[0-9]{1,10}")) {
                    legacyOffset = Integer.parseInt(cursor);
                } else {
                    var fields = cursor.split("~", 3);
                    if (fields.length != 3 || !sortOrder.getValue().equals(fields[0])) {
                        throw new IllegalArgumentException("Invalid round cursor");
                    }
                    rank = new BigDecimal(fields[1]);
                    if (rank.scale() < 0 || rank.scale() > 40 || (sortOrder == RoundSort.DATE && rank.signum() != 0)
                            || rank.abs().compareTo(BigDecimal.valueOf(5)) > 0) {
                        throw new IllegalArgumentException("Invalid round rank");
                    }
                    anchor = PageAnchor.parse(fields[2]);
                }
            }
            if (month != null || year != null) {
                var zone = timeZone == null ? ZoneId.of("UTC") : ZoneId.of(timeZone);
                var period = month == null ? YearMonth.of(year, 1) : YearMonth.parse(month);
                start = period.atDay(1).atStartOfDay(zone).toOffsetDateTime();
                end = period.plusMonths(month == null ? 12 : 1).atDay(1).atStartOfDay(zone).toOffsetDateTime();
            }
        } catch (DateTimeException | IllegalArgumentException invalid) {
            throw new ApiFailure(HttpStatus.BAD_REQUEST, "INVALID_ROUND_FILTER", "Choose a valid month and date range.");
        }
        String order = switch (sortOrder) {
            case COMPLETION -> "coalesce(s.voted_count::numeric / nullif(s.invited_count, 0), -1)";
            case AVERAGE -> "coalesce(round(s.score_total::numeric / nullif(s.score_count, 0), 1), -1)";
            case DATE -> "0::numeric";
        };
        // Keep the date cursor directly comparable to the owner/created_at/id index.
        String boundary = anchor == null ? "" : sortOrder == RoundSort.DATE
                ? "and (created_at, id) < (:time, :id)"
                : "and (sort_rank, created_at, id) < (:rank, :time, :id)";
        var query = jdbc.sql("""
                with filtered as (
                select r.id, r.title, r.asset_id, r.hidden, r.created_at, r.closes_at,
                    r.status = 'OPEN' and r.closes_at > now() as open, r.reminded_count,
                    s.invited_count, s.voted_count, round(s.score_total::numeric / nullif(s.score_count, 0), 1)::float8 average,
                    %s as sort_rank
                from rounds r join round_summaries s on s.round_id = r.id
                where r.owner_id = :owner and r.status <> 'DELETED'
                    and not exists (select from moderation_holds h where h.surface='ROUND' and h.target_id=r.id)
                    and not exists (select from moderation_holds h where h.surface='PHOTO' and h.target_id=r.asset_id)
                    and strpos(lower(r.title),lower(:q)) > 0 and (:includeHidden or not r.hidden)
                    and (cast(:start as timestamptz) is null or r.created_at >= :start and r.created_at < :end)
                )
                select * from filtered
                where (:allStates or open = :open)
                    %s
                order by %s created_at desc, id desc limit :limit offset :offset
                """.formatted(order, boundary, sortOrder == RoundSort.DATE ? "" : "sort_rank desc,"))
                .param("q", DirectoryPage.search(q)).param("owner", owner).param("includeHidden", includeHidden)
                .param("allStates", status == RoundStatusFilter.ALL).param("open", status == RoundStatusFilter.OPEN)
                .param("start", start).param("end", end)
                .param("limit", PageSizes.ROUNDS + 1).param("offset", legacyOffset);
        if (anchor != null) {
            query.param("time", anchor.time()).param("id", anchor.id());
            if (sortOrder != RoundSort.DATE) query.param("rank", rank);
        }
        List<RankedRound> rows = query.query((row, index) -> new RankedRound(new RoundCard(row.getObject("id", UUID.class), row.getString("title"),
                        row.getObject("asset_id", UUID.class),
                        row.getBoolean("open") ? RoundCard.StatusEnum.OPEN : RoundCard.StatusEnum.CLOSED,
                        row.getBoolean("hidden"), row.getObject("created_at", OffsetDateTime.class),
                        row.getObject("closes_at", OffsetDateTime.class), row.getInt("invited_count"),
                        row.getInt("voted_count"), row.getObject("average", Double.class)), row.getBigDecimal("sort_rank"))).list();
        var page = new RoundPage(rows.stream().limit(PageSizes.ROUNDS).map(RankedRound::card).toList());
        if (rows.size() > PageSizes.ROUNDS) {
            var last = rows.get(PageSizes.ROUNDS - 1);
            var position = new PageAnchor(last.card().getOpenedAt(), last.card().getId());
            page.nextCursor(sortOrder.getValue() + "~" + last.rank().toPlainString() + "~" + position.encode());
        }
        return page;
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
        jdbc.sql("update rounds set hidden = :hidden, updated_at = now() where id = :id")
                .param("hidden", hidden).param("id", id).update();
    }

    @Transactional
    public void delete(UUID owner, UUID id) {
        requireProfile(owner);
        jdbc.sql("select id from rounds where owner_id=:owner and id=:id and status <> 'DELETED' for update")
                .param("id",id).param("owner",owner).query(UUID.class).optional().orElseThrow(RoundService::missing);
        jdbc.sql("update rounds set status = 'DELETED', updated_at = now() where id = :id")
                .param("id", id).update();
        jdbc.sql("delete from activity_items where entity_id = :id and kind in ('ROUND_INVITE', 'FIRST_BALLOT', 'ALL_VOTES_IN', 'ROUND_CLOSED', 'ROUND_SENT', 'ROUND_REMINDER')")
                .param("id", id).update();
    }

    @Transactional
    public void decline(UUID viewer, UUID id) {
        requireProfile(viewer);
        RoundState state = locked(id, viewer);
        ensureOpen(state);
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
        beginPrimarySnapshot();
        requireProfile(owner, false);
        requireKey(key);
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
                from active_profiles a join friendships f on f.friend_id = a.id and f.user_id = :owner and same_account_group(:owner, a.id)
                where (
                    a.id = any(:friends) or exists (select 1 from friend_group_members m
                        join friend_groups g on g.id = m.group_id
                        where g.owner_id = :owner and g.id = any(:groups) and m.user_id = a.id))
                    and not exists (select 1 from blocks b where (b.blocker_id = :owner and b.blocked_id = a.id)
                        or (b.blocked_id = :owner and b.blocker_id = a.id))
                and (cast(:round as uuid) is null or not exists (select 1 from round_recipients rr
                    where rr.round_id=:round and rr.user_id=a.id))
                """;

    private JdbcClient.StatementSpec audienceQuery(String columns, String suffix, UUID owner,
            RecipientSelection selection, UUID round) {
        return jdbc.sql("select " + columns + " " + ELIGIBLE + suffix).param("owner", owner)
                .param("round", round).param("friends", new SqlArrayValue("uuid", selection.getFriendIds().toArray()))
                .param("groups", new SqlArrayValue("uuid", selection.getGroupIds().toArray()));
    }

    private List<UUID> eligible(UUID owner, RecipientSelection selection, UUID round, Set<UUID> captured) {
        String filter = captured == null ? "" : " and a.id = any(:captured)";
        var query = audienceQuery("a.id", filter + " order by a.id limit " + (AUDIENCE_LIMIT + 1), owner, selection, round);
        if (captured != null) query = query.param("captured", new SqlArrayValue("uuid", captured.toArray()));
        return query.query(UUID.class).list();
    }

    @Transactional
    public AudiencePreview previewAudience(UUID owner, RecipientSelection selection, UUID round) {
        beginPrimarySnapshot();
        if (round != null && !view(owner, round).host()) throw missing();
        int available = round == null ? AUDIENCE_LIMIT : remaining(round);
        selection = normalizeSelection(selection);
        var recipients = audienceQuery("a.id, a.display_name, a.username",
                " order by a.id limit " + (available + 1), owner, selection, round).query((row, n) ->
                    new Person(row.getObject(1, UUID.class), row.getString(2), row.getString(3))).list();
        if (recipients.size() <= available) return new AudiencePreview(recipients, recipients.size(), available);
        int count = audienceQuery("count(*)", "", owner, selection, round).query(Integer.class).single();
        return new AudiencePreview(List.of(), count, available);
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

    private static List<UUID> sortedIds(List<UUID> ids) {
        if (ids == null || ids.stream().anyMatch(Objects::isNull)) throw recipientsRequired();
        return ids.stream().distinct().sorted().toList();
    }

    static RecipientSelection normalizeSelection(RecipientSelection selection) {
        if (selection == null) throw recipientsRequired();
        return new RecipientSelection(sortedIds(selection.getFriendIds()), sortedIds(selection.getGroupIds()));
    }

    private static void requireKey(String key) {
        if (key == null || key.isBlank()) {
            throw new ApiFailure(HttpStatus.BAD_REQUEST, "IDEMPOTENCY_KEY_REQUIRED", "Retry from the send screen.");
        }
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
    private record RankedRound(RoundCard card, BigDecimal rank) {}
}
