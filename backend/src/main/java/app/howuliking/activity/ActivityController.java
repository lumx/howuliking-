package app.howuliking.activity;

import java.time.OffsetDateTime;
import java.time.DateTimeException;
import java.sql.ResultSet;
import java.sql.SQLException;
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
import app.howuliking.generated.model.ActivityItem;
import app.howuliking.generated.model.ActivityItem.KindEnum;
import app.howuliking.generated.model.ActivityPage;
import app.howuliking.generated.model.DeviceInput;
import app.howuliking.generated.model.NotificationPreferences;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.RestController;

@RestController
class ActivityController implements ActivityApi {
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
    public ResponseEntity<List<ActivityItem>> listActivity() {
        UUID owner = activeUser();
        return ResponseEntity.ok(jdbc.sql("""
                select id, kind, entity_id, created_at, label, pending, round_asset_id, round_host_name, submitted_at
                from visible_activity where user_id = :owner
                order by created_at desc, id
                limit 100
                """).param("owner", owner)
                .query((result, row) -> activityItem(result)).list());
    }

    @Override
    public ResponseEntity<ActivityPage> listActivityFeed(String view, String cursor, String q, String ifNoneMatch) {
        UUID owner = activeUser();
        if (!List.of("ACTIVE_VOTING", "PENDING", "HISTORY", "NOTIFICATIONS", "SUBMITTED_VOTES").contains(view)) {
            throw new ApiFailure(HttpStatus.BAD_REQUEST, "INVALID_ACTIVITY_VIEW", "Choose an activity view.");
        }
        PageAnchor anchor;
        try {
            anchor = cursor == null ? null : PageAnchor.parse(cursor);
        } catch (DateTimeException | IllegalArgumentException invalid) {
            throw new ApiFailure(HttpStatus.BAD_REQUEST, "INVALID_CURSOR", "Refresh the activity feed.");
        }
        boolean submittedOnly = "SUBMITTED_VOTES".equals(view);
        var items = jdbc.sql("""
                with feed as (
                    select id, kind, entity_id, created_at, label, pending, round_asset_id, round_host_name,
                        submitted_at, case when :submittedOnly then submitted_at else created_at end as sort_at
                    from visible_activity where user_id = :owner
                        and (:q = '' or strpos(lower(concat_ws(' ', label, round_host_name,
                            case kind when 'ROUND_INVITE' then 'Round invite'
                            when 'ROUND_CLOSED' then 'Voting ended' when 'FIRST_BALLOT' then 'Your round has its first rating'
                            when 'FRIEND_REQUEST' then 'Friend request' when 'FRIEND_ACCEPTED' then 'Friend request accepted' end)),
                            lower(:q)) > 0)
                        and (:allStates or pending = :pending)
                        and (not :votingOnly or kind = 'ROUND_INVITE')
                        and (not :submittedOnly or (kind = 'ROUND_INVITE' and submitted_at is not null))
                ), page as (
                    select * from feed
                    where cast(:time as timestamptz) is null or (sort_at, id) < (:time, :id)
                    order by sort_at desc, id desc
                    limit :limit
                )
                select page.*, r.closes_at as round_closes_at, case when r.id is not null then
                    (select count(*)::integer from round_questions q where q.round_id = r.id)
                    end as round_question_count
                from page left join rounds r on :votingOnly and r.id = page.entity_id
                order by page.sort_at desc, page.id desc
                """).param("q", DirectoryPage.search(q)).param("owner", owner).param("pending", !"HISTORY".equals(view))
                .param("allStates", submittedOnly || "NOTIFICATIONS".equals(view))
                .param("submittedOnly", submittedOnly)
                .param("votingOnly", "ACTIVE_VOTING".equals(view))
                .param("time", anchor == null ? null : anchor.time())
                .param("id", anchor == null ? null : anchor.id()).param("limit", PageSizes.ACTIVITY + 1)
                .query((result, row) -> activityItem(result)
                        .roundQuestionCount(result.getObject("round_question_count", Integer.class))
                        .roundClosesAt(result.getObject("round_closes_at", OffsetDateTime.class))).list();
        if (items.size() <= PageSizes.ACTIVITY) {
            return conditional.of(new ActivityPage(items));
        }
        var last = items.get(PageSizes.ACTIVITY - 1);
        var sortAt = submittedOnly ? last.getSubmittedAt() : last.getCreatedAt();
        return conditional.of(new ActivityPage(items.subList(0, PageSizes.ACTIVITY))
                .nextCursor(new PageAnchor(sortAt, last.getId()).encode()));
    }

    private static ActivityItem activityItem(ResultSet result) throws SQLException {
        return new ActivityItem(result.getObject("id", UUID.class),
                KindEnum.valueOf(result.getString("kind")), result.getObject("entity_id", UUID.class),
                result.getObject("created_at", OffsetDateTime.class), result.getBoolean("pending"))
                .label(result.getString("label"))
                .roundAssetId(result.getObject("round_asset_id", UUID.class))
                .roundHostName(result.getString("round_host_name"))
                .submittedAt(result.getObject("submitted_at", OffsetDateTime.class));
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
                """).param("owner", owner).param("session", session).param("sessionEnd", sessionEnd).query(Boolean.class).single()) {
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
                insert into push_devices (id, user_id, token, session_id, expires_at)
                values (:id, :owner, :token, :session, least(:sessionEnd, now() + interval '30 days'))
                on conflict(id) do update set user_id = excluded.user_id, token = excluded.token,
                    session_id = excluded.session_id, expires_at = excluded.expires_at
                where push_devices.user_id = excluded.user_id or push_devices.token = excluded.token
                """).param("id", id).param("owner", owner).param("session", session).param("token", input.getFcmToken())
                .param("sessionEnd", sessionEnd).update();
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
            throw new ApiFailure(HttpStatus.NOT_FOUND, "PROFILE_REQUIRED", "Finish setting up your profile.");
        }
        return id;
    }
}
