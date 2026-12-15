package app.howuliking.activity;

import java.time.OffsetDateTime;
import java.time.DateTimeException;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

import app.howuliking.ApiFailure;
import app.howuliking.CurrentAccount;
import app.howuliking.SessionRevocations;
import app.howuliking.generated.model.DeviceStatus;
import app.howuliking.generated.model.NotificationPreferenceChange;
import app.howuliking.ConditionalResponse;
import app.howuliking.DirectoryPage;
import app.howuliking.PageAnchor;
import app.howuliking.PageSizes;
import app.howuliking.generated.api.ActivityApi;
import app.howuliking.generated.model.ActivityFeedView;
import app.howuliking.generated.model.ActivityItem;
import app.howuliking.generated.model.ActivityItem.KindEnum;
import app.howuliking.generated.model.ActivityPage;
import app.howuliking.generated.model.ActivityUnreadCount;
import app.howuliking.generated.model.DeviceInput;
import app.howuliking.generated.model.NotificationPreferences;
import app.howuliking.generated.model.RoundStatusFilter;
import app.howuliking.generated.model.VotingSort;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.ResultSetExtractor;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.RestController;

@RestController
class ActivityController implements ActivityApi {
    private record ActivityFilters(boolean allVotesIn, boolean roundDelivery, boolean dataExports,
            boolean moderation, boolean approvals) {
        static ActivityFilters forFeed(ActivityFeedView view, Boolean allVotesIn, Boolean roundDelivery,
                Boolean dataExports, Boolean moderation, Boolean approvals) {
            boolean notifications = view == ActivityFeedView.NOTIFICATIONS;
            return new ActivityFilters(Boolean.TRUE.equals(allVotesIn), Boolean.TRUE.equals(roundDelivery),
                    notifications && Boolean.TRUE.equals(dataExports), notifications && Boolean.TRUE.equals(moderation),
                    notifications && Boolean.TRUE.equals(approvals));
        }

        static ActivityFilters forInbox(Boolean allVotesIn, Boolean roundDelivery, Boolean dataExports,
                Boolean moderation, Boolean approvals) {
            return new ActivityFilters(Boolean.TRUE.equals(allVotesIn), Boolean.TRUE.equals(roundDelivery),
                    Boolean.TRUE.equals(dataExports), Boolean.TRUE.equals(moderation), Boolean.TRUE.equals(approvals));
        }

        JdbcClient.StatementSpec bind(JdbcClient.StatementSpec query) {
            return query.param("includeAllVotesIn", allVotesIn).param("includeRoundDelivery", roundDelivery)
                    .param("includeDataExports", dataExports).param("includeModeration", moderation)
                    .param("includeApprovals", approvals);
        }
    }

    private final JdbcClient jdbc;
    private final ConditionalResponse conditional;

    private final boolean pushEnabled;

    ActivityController(JdbcClient jdbc, ConditionalResponse conditional,
            @Value("${rating.push-enabled:false}") boolean pushEnabled) {
        this.jdbc = jdbc;
        this.conditional = conditional;
        this.pushEnabled = pushEnabled;
    }

    @Override
    public ResponseEntity<List<ActivityItem>> listActivity(Boolean includeAllVotesIn, Boolean includeRoundDelivery) {
        UUID owner = activeUser();
        var filters = new ActivityFilters(Boolean.TRUE.equals(includeAllVotesIn), Boolean.TRUE.equals(includeRoundDelivery),
                false, false, false);
        return ResponseEntity.ok(filters.bind(jdbc.sql("""
                select id, kind, entity_id, created_at, label, pending, round_asset_id, round_host_name, submitted_at, read_at
                from visible_activity where user_id = :owner
                    and (:includeAllVotesIn or kind <> 'ALL_VOTES_IN')
                    and (:includeRoundDelivery or kind not in ('ROUND_SENT', 'ROUND_REMINDER'))
                    and kind not in ('DATA_EXPORT_READY','ROUND_APPROVED','MODERATION_DECISION','MODERATION_APPEAL_RESULT')
                order by created_at desc, id
                limit 100
                """).param("owner", owner))
                .query((result, row) -> activityItem(result)).list());
    }

    @Override
    public ResponseEntity<ActivityPage> listActivityFeed(ActivityFeedView view, String cursor, String q, String ifNoneMatch,
            RoundStatusFilter status, VotingSort votingSort, Boolean includeAllVotesIn, Boolean includeRoundDelivery,
            Boolean includeDataExports, Boolean includeModeration, Boolean includeApprovals) {
        UUID owner = CurrentAccount.id();
        VotingSort sort = view == ActivityFeedView.ACTIVE_VOTING ? (votingSort == null ? VotingSort.NEWEST : votingSort) : null;
        PageAnchor anchor;
        boolean closed = false;
        try {
            if (cursor != null && sort == VotingSort.DEADLINE) {
                if (cursor.startsWith("closed~")) {
                    closed = true;
                    cursor = cursor.substring("closed~".length());
                } else if (cursor.startsWith("open~")) {
                    cursor = cursor.substring("open~".length());
                } else {
                    throw new IllegalArgumentException("Invalid deadline cursor");
                }
            }
            anchor = cursor == null ? null : PageAnchor.parse(cursor);
        } catch (DateTimeException | IllegalArgumentException invalid) {
            activeUser();
            throw new ApiFailure(HttpStatus.BAD_REQUEST, "INVALID_CURSOR", "Refresh the activity feed.");
        }
        if (sort != null) {
            return conditional.of(votingInvitations(owner, status == null ? RoundStatusFilter.OPEN : status, sort, anchor, closed, q));
        }
        var filters = ActivityFilters.forFeed(view, includeAllVotesIn, includeRoundDelivery, includeDataExports,
                includeModeration, includeApprovals);
        return conditional.of(view == ActivityFeedView.SUBMITTED_VOTES
                ? submittedVotes(owner, anchor, q) : feedPage(owner, view, anchor, q,
                        filters));
    }

    private ActivityPage votingInvitations(UUID owner, RoundStatusFilter status, VotingSort sort, PageAnchor anchor,
            boolean closed, String q) {
        boolean deadline = sort == VotingSort.DEADLINE;
        String direction = sort == VotingSort.NEWEST ? "desc" : "asc";
        String comparison = sort == VotingSort.NEWEST ? "<" : ">";
        return jdbc.sql("""
                with feed as (
                    select a.*, r.closes_at as round_closes_at,
                        (:deadline and not a.pending) as closed,
                        case when :deadline then r.closes_at else a.created_at end as sort_at
                    from visible_activity a join rounds r on r.id = a.entity_id
                    where a.user_id = :owner and a.kind = 'ROUND_INVITE' and a.submitted_at is null
                        and (:allStates or a.pending = :open)
                        and (:q = '' or strpos(lower(concat_ws(' ', a.label, a.round_host_name, 'Round invite')),
                            lower(:q)) > 0)
                ), page as (
                    select * from feed
                    where cast(:time as timestamptz) is null or (closed, sort_at, id) %1$s (:closed, :time, :id)
                    order by closed, sort_at %2$s, id %2$s
                    limit :limit
                )
                select page.*, (select count(*)::integer from round_questions q
                    where q.round_id = page.entity_id) as round_question_count
                from accounts viewer left join page on true
                where viewer.id = :owner and viewer.deleted_at is null and viewer.suspended_at is null
                order by page.closed, page.sort_at %2$s, page.id %2$s
                """.formatted(comparison, direction)).param("owner", owner).param("q", DirectoryPage.search(q))
                .param("deadline", deadline).param("closed", closed).param("allStates", status == RoundStatusFilter.ALL)
                .param("open", status == RoundStatusFilter.OPEN)
                .param("time", anchor == null ? null : anchor.time()).param("id", anchor == null ? null : anchor.id())
                .param("limit", PageSizes.ACTIVITY + 1).query(result -> { return readPage(result, false, sort); });
    }

    private ActivityPage feedPage(UUID owner, ActivityFeedView view, PageAnchor anchor, String q,
            ActivityFilters filters) {
        var query = jdbc.sql("""
                with feed as (
                    select id, kind, entity_id, created_at, label, pending, round_asset_id, round_host_name,
                        submitted_at, read_at, created_at as sort_at
                    from visible_activity where user_id = :owner
                        and (:includeAllVotesIn or kind <> 'ALL_VOTES_IN')
                        and (:includeRoundDelivery or kind not in ('ROUND_SENT', 'ROUND_REMINDER'))
                        and (:includeApprovals or kind <> 'ROUND_APPROVED')
                        and (:includeModeration or kind not in ('MODERATION_DECISION','MODERATION_APPEAL_RESULT'))
                        and (:includeDataExports or kind <> 'DATA_EXPORT_READY')
                        and (:q = '' or strpos(lower(concat_ws(' ', label, round_host_name,
                            case kind when 'ROUND_INVITE' then 'Round invite'
                            when 'ROUND_CLOSED' then 'Voting ended' when 'FIRST_BALLOT' then 'Your round has its first vote'
                            when 'ALL_VOTES_IN' then 'All votes in'
                            when 'ROUND_SENT' then 'Round sent' when 'ROUND_REMINDER' then 'Reminder to vote'
                            when 'FRIEND_REQUEST' then 'Friend request' when 'FRIEND_ACCEPTED' then 'Friend request accepted'
                            when 'ROUND_APPROVED' then 'Round approved'
                            when 'MODERATION_DECISION' then 'Content removed'
                            when 'MODERATION_APPEAL_RESULT' then 'Moderation appeal reviewed'
                            when 'DATA_EXPORT_READY' then 'Your data download is ready' end)),
                            lower(:q)) > 0)
                        and (:allStates or pending = :pending)
                ), page as (
                    select * from feed
                    where cast(:time as timestamptz) is null or (sort_at, id) < (:time, :id)
                    order by sort_at desc, id desc
                    limit :limit
                )
                select page.*
                from accounts viewer left join page on true
                where viewer.id = :owner and viewer.deleted_at is null and viewer.suspended_at is null
                order by page.sort_at desc, page.id desc
                """).param("q", DirectoryPage.search(q)).param("owner", owner).param("pending", view != ActivityFeedView.HISTORY)
                .param("allStates", view == ActivityFeedView.NOTIFICATIONS);
        query = filters.bind(query)
                .param("time", anchor == null ? null : anchor.time())
                .param("id", anchor == null ? null : anchor.id()).param("limit", PageSizes.ACTIVITY + 1);
        return query.query((ResultSetExtractor<ActivityPage>) result -> readPage(result, false, null));
    }

    private ActivityPage submittedVotes(UUID owner, PageAnchor anchor, String q) {
        String boundary = anchor == null ? "" : """
                and b.submitted_at <= :time and (b.submitted_at, a.id) < (:time, :id)
                """;
        var query = jdbc.sql("""
                with page as (
                    select a.id, a.kind, a.entity_id, a.created_at, a.label, false as pending,
                        a.round_asset_id, a.round_host_name, b.submitted_at, a.read_at
                    from ballots b
                    join visible_activity a on a.user_id = b.voter_id and a.kind = 'ROUND_INVITE'
                        and a.entity_id = b.round_id
                    where b.voter_id = :owner
                        and (:q = '' or strpos(lower(concat_ws(' ', a.label, a.round_host_name, 'Round invite')),
                            lower(:q)) > 0)
                        %s
                    order by b.submitted_at desc, a.id desc
                    limit :limit
                )
                select page.* from accounts viewer left join page on true
                where viewer.id = :owner and viewer.deleted_at is null and viewer.suspended_at is null
                order by page.submitted_at desc, page.id desc
                """.formatted(boundary)).param("owner", owner).param("q", DirectoryPage.search(q))
                .param("limit", PageSizes.ACTIVITY + 1);
        if (anchor != null) query.param("time", anchor.time()).param("id", anchor.id());
        return query.query(result -> { return readPage(result, true, null); });
    }

    private static ActivityPage readPage(ResultSet result, boolean submittedOnly, VotingSort votingSort) throws SQLException {
        if (!result.next()) throw profileRequired();
        var items = new ArrayList<ActivityItem>();
        // The left join supplies an empty row for an existing account with no visible items.
        if (result.getObject("id") != null) {
            do {
                var item = activityItem(result);
                if (votingSort != null) {
                    item.roundQuestionCount(result.getObject("round_question_count", Integer.class))
                            .roundClosesAt(result.getObject("round_closes_at", OffsetDateTime.class));
                }
                items.add(item);
            } while (result.next());
        }
        return activityPage(items, submittedOnly, votingSort);
    }

    private static ActivityPage activityPage(List<ActivityItem> items, boolean submittedOnly, VotingSort votingSort) {
        if (items.size() <= PageSizes.ACTIVITY) {
            return new ActivityPage(items);
        }
        var last = items.get(PageSizes.ACTIVITY - 1);
        boolean deadline = votingSort == VotingSort.DEADLINE;
        var sortAt = deadline ? last.getRoundClosesAt() : submittedOnly ? last.getSubmittedAt() : last.getCreatedAt();
        String prefix = !deadline ? "" : last.getPending() ? "open~" : "closed~";
        return new ActivityPage(items.subList(0, PageSizes.ACTIVITY))
                .nextCursor(prefix + new PageAnchor(sortAt, last.getId()).encode());
    }

    private static ActivityItem activityItem(ResultSet result) throws SQLException {
        var readAt = result.getObject("read_at", OffsetDateTime.class);
        return new ActivityItem(result.getObject("id", UUID.class),
                KindEnum.valueOf(result.getString("kind")), result.getObject("entity_id", UUID.class),
                result.getObject("created_at", OffsetDateTime.class), result.getBoolean("pending"))
                .label(result.getString("label"))
                .roundAssetId(result.getObject("round_asset_id", UUID.class))
                .roundHostName(result.getString("round_host_name"))
                .submittedAt(result.getObject("submitted_at", OffsetDateTime.class))
                .unread(readAt == null).readAt(readAt == null ? null : readAt.toString());
    }

    @Override
    @Transactional
    public ResponseEntity<ActivityPage> openActivityInbox(Boolean includeAllVotesIn, Boolean includeRoundDelivery, Boolean includeDataExports, Boolean includeModeration, Boolean includeApprovals) {
        UUID owner = activeUser(true);
        var filters = ActivityFilters.forInbox(includeAllVotesIn, includeRoundDelivery, includeDataExports, includeModeration, includeApprovals);
        // Both candidate scans use the unread predicate. The write sees one statement snapshot.
        var markQuery = jdbc.sql("""
                with opening as (select statement_timestamp() as read_at),
                marked as (
                    update activity_items a set read_at = opening.read_at
                    from opening
                    where a.user_id = :owner and a.read_at is null
                        and (:includeAllVotesIn or a.kind <> 'ALL_VOTES_IN')
                        and (:includeRoundDelivery or a.kind not in ('ROUND_SENT', 'ROUND_REMINDER'))
                        and (:includeApprovals or a.kind <> 'ROUND_APPROVED')
                        and (:includeModeration or a.kind not in ('MODERATION_DECISION','MODERATION_APPEAL_RESULT'))
                        and (:includeDataExports or a.kind <> 'DATA_EXPORT_READY')
                        and a.id in (select v.id from visible_activity v where v.user_id = :owner and v.read_at is null)
                )
                select read_at from opening
                """).param("owner", owner);
        var markedAt = filters.bind(markQuery).query(OffsetDateTime.class).single();
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
                .body(feedPage(owner, ActivityFeedView.NOTIFICATIONS, null, null, filters)
                        .markedReadAt(markedAt.toString()));
    }

    @Override
    public ResponseEntity<ActivityUnreadCount> getActivityUnreadCount(Boolean includeAllVotesIn, Boolean includeRoundDelivery, Boolean includeDataExports, Boolean includeModeration, Boolean includeApprovals) {
        var filters = ActivityFilters.forInbox(includeAllVotesIn, includeRoundDelivery, includeDataExports, includeModeration, includeApprovals);
        long count = filters.bind(jdbc.sql("""
                select count(*) from visible_activity where user_id = :owner and read_at is null
                    and (:includeAllVotesIn or kind <> 'ALL_VOTES_IN')
                    and (:includeRoundDelivery or kind not in ('ROUND_SENT', 'ROUND_REMINDER'))
                    and (:includeApprovals or kind <> 'ROUND_APPROVED')
                        and (:includeModeration or kind not in ('MODERATION_DECISION','MODERATION_APPEAL_RESULT'))
                        and (:includeDataExports or kind <> 'DATA_EXPORT_READY')
                """).param("owner", activeUser()))
                .query(Long.class).single();
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(new ActivityUnreadCount(count));
    }

    @Override
    @Transactional
    public ResponseEntity<Void> markActivityRead(UUID id) {
        jdbc.sql("""
                update activity_items a set read_at = clock_timestamp()
                where a.id = :id and a.user_id = :owner and a.read_at is null
                    and exists (select 1 from visible_activity v where v.id = a.id and v.user_id = :owner)
                """).param("id", id).param("owner", activeUser(true)).update();
        return ResponseEntity.noContent().build();
    }

    @Override
    public ResponseEntity<NotificationPreferences> getNotificationPreferences() {
        return ResponseEntity.ok(jdbc.sql("""
                select friend_activity, round_invites, round_updates
                from notification_preferences where user_id = :owner
                """).param("owner", activeUser()).query((result, row) -> new NotificationPreferences(
                        result.getBoolean(1), result.getBoolean(2), result.getBoolean(3)))
                .optional().orElseGet(() -> new NotificationPreferences(true, true, true)));
    }

    @Override
    @Transactional
    public ResponseEntity<NotificationPreferences> saveNotificationPreferences(NotificationPreferences preferences) {
        jdbc.sql("""
                insert into notification_preferences (user_id, friend_activity, round_invites, round_updates)
                values (:owner, :friends, :invites, :updates)
                on conflict (user_id) do update set friend_activity = excluded.friend_activity,
                    round_invites = excluded.round_invites, round_updates = excluded.round_updates
                """).param("owner", activeUser(true)).param("friends", preferences.getFriendActivity())
                .param("invites", preferences.getRoundInvites()).param("updates", preferences.getRoundUpdates()).update();
        return ResponseEntity.ok(preferences);
    }

    @Override
    @Transactional
    public ResponseEntity<NotificationPreferences> updateNotificationPreference(NotificationPreferenceChange change) {
        String column = switch (change.getCategory()) {
            case FRIEND_ACTIVITY -> "friend_activity";
            case ROUND_INVITES -> "round_invites";
            case ROUND_UPDATES -> "round_updates";
        };
        jdbc.sql("""
                insert into notification_preferences (user_id, %1$s) values (:owner, :enabled)
                on conflict (user_id) do update set %1$s = excluded.%1$s
                """.formatted(column)).param("owner", activeUser(true)).param("enabled", change.getEnabled()).update();
        return getNotificationPreferences();
    }

    @Override
    public ResponseEntity<DeviceStatus> getDeviceStatus(UUID id) {
        boolean registered = jdbc.sql("""
                select exists(select 1 from push_devices where id = :id and user_id = :owner
                    and expires_at > now() and (session_id = :session or session_id is null))
                """).param("id", id).param("owner", activeUser()).param("session", SessionRevocations.sessionId(CurrentAccount.jwt()))
                .query(Boolean.class).single();
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
                .body(new DeviceStatus(pushEnabled, registered));
    }

    @Override
    @Transactional
    public ResponseEntity<Void> registerDevice(UUID id, DeviceInput input) {
        UUID owner = activeUser(true);
        if (!pushEnabled) {
            return ResponseEntity.noContent().build();
        }
        UUID session = SessionRevocations.sessionId(CurrentAccount.jwt());
        var sessionEnd = SessionRevocations.sessionEnd(CurrentAccount.jwt());
        if (jdbc.sql("""
                select :sessionEnd <= now() or exists(select 1 from api_session_revocations
                    where account_id = :owner and session_id = :session and expires_at > now())
                """).param("owner", owner).param("session", session).param("moderation", Boolean.TRUE.equals(input.getSupportsModeration()))
                .param("sessionEnd", sessionEnd).query(Boolean.class).single()) {
            throw new ApiFailure(HttpStatus.FORBIDDEN, "ACCESS_DENIED", "Sign in again.");
        }
        // Serialize registration for a token even when no device row exists yet.
        jdbc.sql("select pg_advisory_xact_lock(hashtextextended('push-token:' || :token, 0))")
                .param("token", input.getFcmToken()).query((row, index) -> true).single();
        // A token move can touch two device rows. Lock both in the same order as other moves.
        jdbc.sql("select id from push_devices where id = :id or token = :token order by id for update")
                .param("id", id).param("token", input.getFcmToken()).query(UUID.class).list();
        jdbc.sql("delete from push_devices where token = :token and id <> :id")
                .param("token", input.getFcmToken()).param("id", id).update();
        int registered = jdbc.sql("""
                insert into push_devices (id, user_id, token, session_id, expires_at, supports_round_delivery, supports_moderation)
                values (:id, :owner, :token, :session, least(:sessionEnd, now() + interval '30 days'), :roundDelivery, :moderation)
                on conflict(id) do update set user_id = excluded.user_id, token = excluded.token,
                    session_id = excluded.session_id, expires_at = excluded.expires_at,
                    supports_round_delivery = excluded.supports_round_delivery, supports_moderation = excluded.supports_moderation
                where push_devices.user_id = excluded.user_id or push_devices.token = excluded.token
                """).param("id", id).param("owner", owner).param("session", session).param("token", input.getFcmToken())
                .param("moderation", Boolean.TRUE.equals(input.getSupportsModeration()))
                .param("sessionEnd", sessionEnd).param("roundDelivery", Boolean.TRUE.equals(input.getSupportsRoundDelivery())).update();
        if (registered == 0) {
            throw new ApiFailure(HttpStatus.CONFLICT, "DEVICE_ALREADY_REGISTERED", "Register this device again.");
        }
        jdbc.sql("""
                delete from push_deliveries d using activity_items a
                where d.device_id = :device and a.id = d.activity_id and a.user_id <> :owner
                """).param("device", id).param("owner", owner).update();
        return ResponseEntity.noContent().build();
    }

    @Override
    public ResponseEntity<Void> unregisterDevice(UUID id) {
        jdbc.sql("""
                delete from push_devices where id = :id and user_id = :owner
                    and (session_id = :session or session_id is null)
                """).param("id", id).param("owner", CurrentAccount.id())
                .param("session", SessionRevocations.sessionId(CurrentAccount.jwt())).update();
        return ResponseEntity.noContent().build();
    }

    private UUID activeUser() {
        return activeUser(false);
    }

    private UUID activeUser(boolean lock) {
        UUID id = CurrentAccount.id();
        if (jdbc.sql("select id from accounts where id = :id and deleted_at is null and suspended_at is null"
                + (lock ? " for share" : ""))
                .param("id", id).query(UUID.class).optional().isEmpty()) {
            throw profileRequired();
        }
        return id;
    }

    private static ApiFailure profileRequired() {
        return new ApiFailure(HttpStatus.NOT_FOUND, "PROFILE_REQUIRED", "Finish setting up your profile.");
    }
}
