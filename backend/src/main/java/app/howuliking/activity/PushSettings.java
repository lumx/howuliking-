package app.howuliking.activity;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.UUID;

import app.howuliking.ApiFailure;
import app.howuliking.RequestFailures;
import app.howuliking.CurrentAccount;
import app.howuliking.SessionRevocations;
import app.howuliking.generated.model.DeviceStatus;
import app.howuliking.generated.model.NotificationPreferences;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
class PushSettings {
    private final JdbcClient jdbc;
    private final ActivityAccess access;
    private final boolean pushEnabled;

    PushSettings(JdbcClient jdbc, ActivityAccess access, @Value("${rating.push-enabled:false}") boolean pushEnabled) {
        this.jdbc = jdbc;
        this.access = access;
        this.pushEnabled = pushEnabled;
    }

    NotificationPreferences preferences() {
        return jdbc.sql("""
                select coalesce(p.friend_activity, true), coalesce(p.round_invites, true), coalesce(p.round_updates, true)
                from accounts a left join notification_preferences p on p.user_id = a.id
                where a.id = :owner and a.deleted_at is null and a.suspended_at is null
                """).param("owner", CurrentAccount.id()).query(PushSettings::mapPreferences)
                .optional().orElseThrow(RequestFailures::profileRequired);
    }

    private static NotificationPreferences mapPreferences(ResultSet row, int index) throws SQLException {
        return new NotificationPreferences(row.getBoolean(1), row.getBoolean(2), row.getBoolean(3));
    }

    record Preferences(Boolean friendActivity, Boolean roundInvites, Boolean roundUpdates) {}
    record Registration(String token, boolean moderation, boolean roundDelivery) {}

    /** Null leaves a preference unchanged. A new row uses the same defaults as preferences(). */
    @Transactional
    public NotificationPreferences update(Preferences changes) {
        return jdbc.sql("""
                insert into notification_preferences as p (user_id, friend_activity, round_invites, round_updates)
                values (:owner, coalesce(:friends, true), coalesce(:invites, true), coalesce(:updates, true))
                on conflict (user_id) do update set friend_activity = coalesce(:friends, p.friend_activity),
                    round_invites = coalesce(:invites, p.round_invites), round_updates = coalesce(:updates, p.round_updates)
                returning friend_activity, round_invites, round_updates
                """).param("owner", access.lockActiveUser()).param("friends", changes.friendActivity())
                .param("invites", changes.roundInvites()).param("updates", changes.roundUpdates())
                .query(PushSettings::mapPreferences).single();
    }

    DeviceStatus status(UUID id) {
        boolean registered = jdbc.sql("""
                select exists(select 1 from push_devices where id = :id and user_id = :owner
                    and expires_at > now() and (session_id = :session or session_id is null))
                from accounts where id = :owner and deleted_at is null and suspended_at is null
                """).param("id", id).param("owner", CurrentAccount.id()).param("session", SessionRevocations.sessionId(CurrentAccount.jwt()))
                .query(Boolean.class).optional().orElseThrow(RequestFailures::profileRequired);
        return new DeviceStatus(pushEnabled, registered);
    }

    @Transactional
    public void register(UUID id, Registration input) {
        UUID owner = access.lockActiveUser();
        if (!pushEnabled) {
            return;
        }
        UUID session = SessionRevocations.sessionId(CurrentAccount.jwt());
        var sessionEnd = SessionRevocations.sessionEnd(CurrentAccount.jwt());
        if (jdbc.sql("""
                select :sessionEnd <= now() or exists(select 1 from api_session_revocations
                    where account_id = :owner and session_id = :session and expires_at > now())
                """).param("owner", owner).param("session", session)
                .param("sessionEnd", sessionEnd).query(Boolean.class).single()) {
            throw new ApiFailure(HttpStatus.FORBIDDEN, "ACCESS_DENIED", "Sign in again.");
        }
        // Serialize registration for a token even when no device row exists yet.
        jdbc.sql("select pg_advisory_xact_lock(hashtextextended('push-token:' || :token, 0))")
                .param("token", input.token()).query((row, index) -> true).single();
        // A token move can touch two device rows. Lock both in the same order as other moves.
        jdbc.sql("select id from push_devices where id = :id or token = :token order by id for update")
                .param("id", id).param("token", input.token()).query(UUID.class).list();
        jdbc.sql("delete from push_devices where token = :token and id <> :id")
                .param("token", input.token()).param("id", id).update();
        int registered = jdbc.sql("""
                insert into push_devices (id, user_id, token, session_id, expires_at, supports_round_delivery, supports_moderation)
                values (:id, :owner, :token, :session, least(:sessionEnd, now() + interval '30 days'), :roundDelivery, :moderation)
                on conflict(id) do update set user_id = excluded.user_id, token = excluded.token,
                    session_id = excluded.session_id, expires_at = excluded.expires_at,
                    supports_round_delivery = excluded.supports_round_delivery, supports_moderation = excluded.supports_moderation
                where push_devices.user_id = excluded.user_id or push_devices.token = excluded.token
                """).param("id", id).param("owner", owner).param("session", session).param("token", input.token())
                .param("moderation", input.moderation())
                .param("sessionEnd", sessionEnd).param("roundDelivery", input.roundDelivery()).update();
        if (registered == 0) {
            throw new ApiFailure(HttpStatus.CONFLICT, "DEVICE_ALREADY_REGISTERED", "Register this device again.");
        }
        jdbc.sql("""
                delete from push_deliveries d using activity_items a
                where d.device_id = :device and a.id = d.activity_id and a.user_id <> :owner
                """).param("device", id).param("owner", owner).update();
    }

    void unregister(UUID id) {
        jdbc.sql("""
                delete from push_devices where id = :id and user_id = :owner
                    and (session_id = :session or session_id is null)
                """).param("id", id).param("owner", CurrentAccount.id())
                .param("session", SessionRevocations.sessionId(CurrentAccount.jwt())).update();
    }
}
