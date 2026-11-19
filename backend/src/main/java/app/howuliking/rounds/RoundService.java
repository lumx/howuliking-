package app.howuliking.rounds;

import java.time.DateTimeException;
import java.time.OffsetDateTime;
import java.time.YearMonth;
import java.time.ZoneId;
import java.util.List;
import java.util.UUID;

import app.howuliking.ApiFailure;
import app.howuliking.activity.ActivityWriter;
import app.howuliking.generated.model.Person;
import app.howuliking.generated.model.PublishRoundRequest;
import app.howuliking.generated.model.Question;
import app.howuliking.generated.model.RecipientSelection;
import app.howuliking.generated.model.Round;
import app.howuliking.generated.model.RoundCard;
import app.howuliking.generated.model.RoundPage;
import app.howuliking.media.ContentScreeningService;
import app.howuliking.media.MediaService;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.jdbc.support.SqlArrayValue;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class RoundService {
    private static final int PAGE_SIZE = 100;
    private final JdbcClient jdbc;
    private final MediaService media;
    private final ContentScreeningService screening;
    private final ActivityWriter activity;
    private final RoundSummaries summaries;
    private final String publicUrl;

    RoundService(JdbcClient jdbc, MediaService media, ContentScreeningService screening, ActivityWriter activity,
            RoundSummaries summaries, @Value("${rating.public-url}") String publicUrl) {
        this.jdbc = jdbc;
        this.media = media;
        this.screening = screening;
        this.activity = activity;
        this.summaries = summaries;
        this.publicUrl = publicUrl.replaceFirst("/+$", "");
    }

    @Transactional
    public Round publish(UUID owner, String key, PublishRoundRequest request) {
        requireProfile(owner);
        requireKey(key);
        var existing = published(owner, key);
        if (existing.isPresent()) {
            return get(owner, existing.get());
        }
        String title = request.getTitle().strip();
        List<String> questions = request.getQuestions().stream().map(String::strip).toList();
        if (title.isEmpty() || questions.stream().anyMatch(String::isEmpty)) {
            throw new ApiFailure(HttpStatus.BAD_REQUEST, "INVALID_PROMPT", "Add a title and a prompt for each question.");
        }
        List<UUID> recipients = eligible(owner, request.getRecipients());
        if (recipients.isEmpty()) {
            throw new ApiFailure(HttpStatus.BAD_REQUEST, "RECIPIENT_REQUIRED", "Choose at least one accepted friend.");
        }
        media.requireOwnedPhoto(owner, request.getAssetId());
        screening.checkText(title, String.join(" ", questions));
        var created = jdbc.sql("""
                insert into rounds (owner_id, title, asset_id, closes_at, publish_key)
                values (:owner, :title, :asset, now() + interval '24 hours', :key)
                on conflict (owner_id, publish_key) do nothing returning id
                """).param("owner", owner).param("title", title).param("asset", request.getAssetId()).param("key", key)
                .query(UUID.class).optional();
        if (created.isEmpty()) {
            return get(owner, published(owner, key).orElseThrow());
        }
        UUID id = created.get();
        for (int position = 0; position < questions.size(); position++) {
            jdbc.sql("insert into round_questions (round_id, position, prompt) values (:id, :position, :prompt)")
                    .param("id", id).param("position", position).param("prompt", questions.get(position)).update();
        }
        invite(id, recipients);
        summaries.refresh(id);
        return get(owner, id);
    }

    @Transactional
    public Round sendInvites(UUID owner, UUID id, String key, RecipientSelection selection) {
        requireProfile(owner);
        requireKey(key);
        List<UUID> recipients = eligible(owner, selection);
        RoundState round = locked(id, owner);
        if (!round.host()) {
            throw missing();
        }
        int sending = jdbc.sql("""
                insert into round_invite_sends (round_id, send_key) values (:id, :key) on conflict do nothing
                """).param("id", id).param("key", key).update();
        if (sending > 0) {
            ensureOpen(round);
            invite(id, recipients);
            summaries.refresh(id);
        }
        return get(owner, id);
    }

    public Round get(UUID viewer, UUID id) {
        RoundState state = state(id, viewer, false);
        var questions = jdbc.sql("select id, prompt from round_questions where round_id = :id order by position")
                .param("id", id).query((row, index) -> new Question(row.getObject(1, UUID.class), row.getString(2))).list();
        return new Round(id, state.title(), state.owner(), state.asset(), questions,
                state.open() ? Round.StatusEnum.OPEN : Round.StatusEnum.CLOSED,
                state.host() ? Round.RoleEnum.HOST : Round.RoleEnum.VOTER,
                state.voted(), state.declined(), state.host() && state.hidden(), state.openedAt(), state.closesAt())
                .shareUrl(state.host() ? publicUrl + "/r/" + id : null);
    }

    public RoundState view(UUID viewer, UUID id) {
        return state(id, viewer, false);
    }

    public RoundState locked(UUID id, UUID viewer) {
        state(id, viewer, true);
        return state(id, viewer, false);
    }

    public void requireProfile(UUID account) {
        if (jdbc.sql("""
                select id from accounts where id = :account and username is not null
                    and deleted_at is null and suspended_at is null for share
                """).param("account", account).query(UUID.class).optional().isEmpty()) {
            throw new ApiFailure(HttpStatus.NOT_FOUND, "PROFILE_REQUIRED", "Finish setting up your profile.");
        }
    }

    public static void ensureOpen(RoundState round) {
        if (!round.open()) {
            throw new ApiFailure(HttpStatus.CONFLICT, "VOTING_ENDED", "Voting has ended.");
        }
    }

    public RoundPage list(UUID owner, String sort, boolean includeHidden, String month, Integer year,
            String timeZone, String cursor) {
        OffsetDateTime start = null;
        OffsetDateTime end = null;
        int offset;
        try {
            offset = cursor == null ? 0 : Integer.parseInt(cursor);
            if (offset < 0) {
                throw new NumberFormatException();
            }
            if (month != null || year != null) {
                var zone = timeZone == null ? ZoneId.of("UTC") : ZoneId.of(timeZone);
                var period = month == null ? YearMonth.of(year, 1) : YearMonth.parse(month);
                start = period.atDay(1).atStartOfDay(zone).toOffsetDateTime();
                end = period.plusMonths(month == null ? 12 : 1).atDay(1).atStartOfDay(zone).toOffsetDateTime();
            }
        } catch (DateTimeException | NumberFormatException invalid) {
            throw new ApiFailure(HttpStatus.BAD_REQUEST, "INVALID_ROUND_FILTER", "Choose a valid month and date range.");
        }
        String order = switch (sort == null ? "DATE" : sort) {
            case "COMPLETION" -> "s.voted_count::numeric / nullif(s.invited_count, 0) desc nulls last,";
            case "AVERAGE" -> "average desc nulls last,";
            default -> "";
        };
        List<RoundCard> cards = jdbc.sql("""
                select r.id, r.title, r.asset_id, r.hidden, r.created_at, r.closes_at,
                    r.status = 'OPEN' and r.closes_at > now() as open,
                    s.invited_count, s.voted_count, round(s.score_total::numeric / nullif(s.score_count, 0), 1)::float8 average
                from rounds r join round_summaries s on s.round_id = r.id
                where r.owner_id = :owner and r.status <> 'DELETED'
                    and (:includeHidden or not r.hidden)
                    and (cast(:start as timestamptz) is null or r.created_at >= :start and r.created_at < :end)
                order by %s r.created_at desc, r.id desc limit :limit offset :offset
                """.formatted(order)).param("owner", owner).param("includeHidden", includeHidden)
                .param("start", start).param("end", end).param("limit", PAGE_SIZE + 1).param("offset", offset)
                .query((row, index) -> new RoundCard(row.getObject("id", UUID.class), row.getString("title"),
                        row.getObject("asset_id", UUID.class),
                        row.getBoolean("open") ? RoundCard.StatusEnum.OPEN : RoundCard.StatusEnum.CLOSED,
                        row.getBoolean("hidden"), row.getObject("created_at", OffsetDateTime.class),
                        row.getObject("closes_at", OffsetDateTime.class), row.getInt("invited_count"),
                        row.getInt("voted_count"), row.getObject("average", Double.class))).list();
        if (cards.size() <= PAGE_SIZE) {
            return new RoundPage(cards);
        }
        return new RoundPage(cards.subList(0, PAGE_SIZE)).nextCursor(Integer.toString(offset + PAGE_SIZE));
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
        requireHost(owner, id);
        jdbc.sql("update rounds set status = 'DELETED', updated_at = now() where id = :id")
                .param("id", id).update();
        jdbc.sql("delete from activity_items where entity_id = :id and kind in ('ROUND_INVITE', 'FIRST_BALLOT', 'ROUND_CLOSED')")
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
                returning id, owner_id
                """).query((row, index) -> new ClosedRound(row.getObject(1, UUID.class), row.getObject(2, UUID.class))).list();
        closed.forEach(round -> activity.add(round.owner(), "ROUND_CLOSED", round.id()));
    }

    private RoundState state(UUID id, UUID viewer, boolean lock) {
        return jdbc.sql("""
                select r.title, r.asset_id, r.hidden, r.created_at, r.closes_at, r.owner_id, r.owner_id = :viewer as host,
                    r.status = 'OPEN' and r.closes_at > now() as open,
                    rr.status = 'DECLINED' as declined, b.id is not null as voted,
                    a.display_name, a.username
                from rounds r join accounts a on a.id = r.owner_id
                left join round_recipients rr on rr.round_id = r.id and rr.user_id = :viewer
                left join ballots b on b.round_id = r.id and b.voter_id = :viewer
                where r.id = :id and r.status <> 'DELETED' and a.deleted_at is null and a.suspended_at is null
                    and (r.owner_id = :viewer or (rr.status in ('INVITED', 'DECLINED')
                        and not exists (select 1 from blocks z
                            where (z.blocker_id = r.owner_id and z.blocked_id = :viewer)
                               or (z.blocker_id = :viewer and z.blocked_id = r.owner_id))))
                """ + (lock ? " for update of r" : "")).param("viewer", viewer).param("id", id)
                .query((row, index) -> new RoundState(
                        new Person(row.getObject("owner_id", UUID.class), row.getString("display_name"),
                                row.getString("username")),
                        row.getString("title"), row.getObject("asset_id", UUID.class), row.getBoolean("hidden"),
                        row.getBoolean("host"), row.getBoolean("open"), row.getBoolean("voted"),
                        row.getBoolean("declined"), row.getObject("created_at", OffsetDateTime.class),
                        row.getObject("closes_at", OffsetDateTime.class))).optional().orElseThrow(RoundService::missing);
    }

    private void requireHost(UUID owner, UUID id) {
        requireProfile(owner);
        if (!locked(id, owner).host()) {
            throw missing();
        }
    }

    private java.util.Optional<UUID> published(UUID owner, String key) {
        return jdbc.sql("select id from rounds where owner_id = :owner and publish_key = :key")
                .param("owner", owner).param("key", key).query(UUID.class).optional();
    }

    private List<UUID> eligible(UUID owner, RecipientSelection selection) {
        return jdbc.sql("""
                select a.id from accounts a join friendships f on f.friend_id = a.id and f.user_id = :owner
                where a.deleted_at is null and a.suspended_at is null and (
                    a.id = any(:friends) or exists (select 1 from friend_group_members m
                        join friend_groups g on g.id = m.group_id
                        where g.owner_id = :owner and g.id = any(:groups) and m.user_id = a.id))
                    and not exists (select 1 from blocks b where (b.blocker_id = :owner and b.blocked_id = a.id)
                        or (b.blocked_id = :owner and b.blocker_id = a.id))
                order by a.id for share of a
                """).param("owner", owner).param("friends", new SqlArrayValue("uuid", selection.getFriendIds().toArray()))
                .param("groups", new SqlArrayValue("uuid", selection.getGroupIds().toArray())).query(UUID.class).list();
    }

    private void invite(UUID id, List<UUID> recipients) {
        for (UUID recipient : recipients) {
            if (jdbc.sql("""
                    insert into round_recipients (round_id, user_id) values (:id, :recipient) on conflict do nothing
                    """).param("id", id).param("recipient", recipient).update() > 0) {
                activity.add(recipient, "ROUND_INVITE", id);
            }
        }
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
            boolean voted, boolean declined, OffsetDateTime openedAt, OffsetDateTime closesAt) {}

    private record ClosedRound(UUID id, UUID owner) {}
}
