package app.howuliking.activity;

import java.util.List;
import java.util.UUID;

import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

@Component
class PushQueue {
    private final JdbcClient jdbc;

    PushQueue(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    List<Delivery> claim(UUID claim) {
        int claimed = jdbc.sql("""
                with due as (
                    select activity_id, device_id from push_deliveries where next_attempt_at <= now()
                    order by next_attempt_at, activity_id, device_id limit 25 for update skip locked
                )
                update push_deliveries d set delivery_claim = :claim, next_attempt_at = now() + interval '2 minutes'
                from due where (d.activity_id, d.device_id) = (due.activity_id, due.device_id)
                """).param("claim", claim).update();
        if (claimed == 0) return List.of();

        // The committed claim releases the row locks before eligibility is checked and FCM is called.
        return jdbc.sql("""
                select d.activity_id, d.device_id, p.token, a.kind, a.entity_id, a.user_id,
                    d.attempts, v.id is not null and coalesce(case a.kind
                        when 'FRIEND_REQUEST' then v.pending and coalesce(n.friend_activity, true)
                        when 'FRIEND_ACCEPTED' then coalesce(n.friend_activity, true)
                        when 'ROUND_INVITE' then v.pending and coalesce(n.round_invites, true)
                        else coalesce(n.round_updates, true)
                    end, false) and p.user_id = a.user_id and d.attempts < 6
                    and a.created_at >= now() - interval '24 hours' as eligible
                from push_deliveries d join activity_items a on a.id = d.activity_id
                join push_devices p on p.id = d.device_id
                left join visible_activity v on v.id = a.id
                left join notification_preferences n on n.user_id = a.user_id
                where d.delivery_claim = :claim and d.next_attempt_at > now()
                """).param("claim", claim).query((rs, row) -> new Delivery(rs.getObject(1, UUID.class),
                        rs.getObject(2, UUID.class), rs.getString(3), rs.getString(4), rs.getObject(5, UUID.class),
                        rs.getObject(6, UUID.class), rs.getInt(7), rs.getBoolean(8))).list();
    }

    void complete(UUID claim, Delivery job) {
        removeDelivery(claim, job);
    }

    void retry(UUID claim, Delivery job) {
        if (job.attempts() >= 5) {
            complete(claim, job);
            return;
        }
        jdbc.sql("""
                update push_deliveries set attempts = attempts + 1, delivery_claim = null,
                    next_attempt_at = now() + (interval '1 minute' * power(2, attempts))
                where activity_id = :activity and device_id = :device and delivery_claim = :claim
                """).param("activity", job.activityId()).param("device", job.deviceId()).param("claim", claim).update();
    }

    @Transactional
    void removeInvalidDevice(UUID claim, Delivery job) {
        // Cascade in device -> delivery order and validate the claim after taking the device lock.
        boolean sameDevice = jdbc.sql("""
                select id from push_devices where id = :device and token = :token and user_id = :user for update
                """).param("device", job.deviceId()).param("token", job.token()).param("user", job.userId())
                .query(UUID.class).optional().isPresent();
        int removed = removeDelivery(claim, job);
        if (sameDevice && removed == 1) {
            jdbc.sql("delete from push_devices where id = :device").param("device", job.deviceId()).update();
        }
    }

    private int removeDelivery(UUID claim, Delivery job) {
        return jdbc.sql("""
                delete from push_deliveries where activity_id = :activity and device_id = :device and delivery_claim = :claim
                """).param("activity", job.activityId()).param("device", job.deviceId()).param("claim", claim).update();
    }

    record Delivery(UUID activityId, UUID deviceId, String token, String kind, UUID entityId, UUID userId,
                    int attempts, boolean eligible) {}
}
