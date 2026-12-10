package app.howuliking.notifications;

import java.util.Objects;
import java.util.UUID;

import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;

@Component
class IntentFanout {
    static final int PAGE_SIZE = 100;
    private final JdbcClient jdbc;

    IntentFanout(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    int expandHint(UUID batch) {
        return expand(Objects.requireNonNull(batch, "batch"));
    }

    int recover() {
        return expand(null);
    }

    private int expand(UUID batch) {
        var query = jdbc.sql("""
                with ready as (
                    select i.activity_id, a.user_id, i.registrations, a.kind, i.origin_trace_id, i.origin_span_id,
                        u.deleted_at is null and u.suspended_at is null and coalesce(case
                            when a.kind in ('FRIEND_REQUEST', 'FRIEND_ACCEPTED') then n.friend_activity
                            when a.kind in ('ROUND_INVITE', 'ROUND_REMINDER') then n.round_invites
                            else n.round_updates end, true) as can_send
                    from notification_intents i
                    join activity_items a on a.id = i.activity_id
                    join accounts u on u.id = a.user_id
                    left join notification_preferences n on n.user_id = a.user_id
                    %s
                    order by i.created_at, i.activity_id limit :limit for update of i skip locked
                ), expanded as (
                    insert into push_deliveries(activity_id, device_id, origin_trace_id, origin_span_id)
                    select r.activity_id, d.id, r.origin_trace_id, r.origin_span_id
                    from ready r join push_devices d on d.user_id = r.user_id
                    where r.can_send and d.expires_at > now()
                      and (d.registered_xid is null or pg_visible_in_snapshot(d.registered_xid, r.registrations))
                      and r.kind <> 'ROUND_APPROVED'
                      and (r.kind not in ('MODERATION_DECISION','MODERATION_APPEAL_RESULT') or d.supports_moderation)
                      and (r.kind not in ('ROUND_SENT', 'ROUND_REMINDER') or d.supports_round_delivery)
                    order by d.id for share of d on conflict do nothing
                )
                delete from notification_intents i using ready r where i.activity_id = r.activity_id
                """.formatted(batch == null ? "" : "where i.batch_id = :batch"))
                .param("limit", PAGE_SIZE);
        if (batch != null) query.param("batch", batch);
        return query.update();
    }
}
