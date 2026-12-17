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
                        u.deleted_at is null and u.suspended_at is null
                            and (%s) and (%s) > now() as can_send
                    from notification_intents i
                    join activity_items a on a.id = i.activity_id
                    join accounts u on u.id = a.user_id
                    left join notification_preferences n on n.user_id = a.user_id
                    %s
                    order by i.created_at, i.activity_id limit :limit for update of i skip locked
                ), expanded as (
                    insert into push_deliveries(activity_id, device_id, origin_trace_id, origin_span_id)
                    select a.activity_id, p.id, a.origin_trace_id, a.origin_span_id
                    from ready a join push_devices p on p.user_id = a.user_id
                    where a.can_send and p.expires_at > now()
                      and (p.registered_xid is null or pg_visible_in_snapshot(p.registered_xid, a.registrations))
                      and %s
                    order by p.id for share of p on conflict do nothing
                )
                delete from notification_intents i using ready r where i.activity_id = r.activity_id
                """.formatted(PushPolicy.PREFERENCE, PushPolicy.DEADLINE,
                        batch == null ? "" : "where i.batch_id = :batch", PushPolicy.SUPPORTED))
                .param("limit", PAGE_SIZE);
        if (batch != null) query.param("batch", batch);
        return query.update();
    }
}
