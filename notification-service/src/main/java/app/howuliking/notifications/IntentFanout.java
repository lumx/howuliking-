package app.howuliking.notifications;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Objects;
import java.util.UUID;

import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.jdbc.support.SqlArrayValue;
import org.springframework.stereotype.Component;

@Component
class IntentFanout {
    static final int PAGE_SIZE = 100;
    private final JdbcClient jdbc;
    private final SubscriptionCache subscriptions;

    IntentFanout(JdbcClient jdbc, SubscriptionCache subscriptions) {
        this.jdbc = jdbc;
        this.subscriptions = subscriptions;
    }

    record Pending(UUID activity, UUID owner, UUID revision) {}

    int expandHint(UUID batch) {
        Objects.requireNonNull(batch, "batch");
        return expand(pending("where i.batch_id = :batch", batch));
    }

    int recover() {
        return expand(pending("", null));
    }

    private List<Pending> pending(String scope, UUID batch) {
        var query = jdbc.sql("""
                select i.activity_id, a.user_id, s.revision from notification_intents i
                join activity_items a on a.id=i.activity_id join push_subscription_versions s on s.user_id=a.user_id
                %s
                order by i.created_at, i.activity_id limit :limit
                """.formatted(scope)).param("limit", PAGE_SIZE);
        if (batch != null) query.param("batch", batch);
        return query.query((r, i) -> new Pending(r.getObject(1, UUID.class),
                r.getObject(2, UUID.class), r.getObject(3, UUID.class))).list();
    }

    private int expand(List<Pending> pending) {
        if (pending.isEmpty()) return 0;
        var owners = new LinkedHashMap<UUID, UUID>();
        pending.forEach(row -> owners.put(row.owner(), row.revision()));
        var snapshots = subscriptions.resolve(owners);
        // The revision comparison covers changes racing a cache hit or refill. Leave those intents for retry.
        return jdbc.sql("""
                with resolved as (
                    select * from unnest(cast(:users as uuid[]), cast(:versions as uuid[]), cast(:masks as integer[]))
                        as r(user_id, revision, categories)
                ), ready as (
                    select i.activity_id, a.user_id, i.registrations, a.kind, r.categories, i.origin_trace_id, i.origin_span_id from notification_intents i
                    join activity_items a on a.id=i.activity_id join push_subscription_versions s on s.user_id=a.user_id
                    join resolved r on r.user_id=s.user_id and r.revision=s.revision
                    where i.activity_id=any(:activities) order by i.activity_id for update of i skip locked
                ), expanded as (
                    insert into push_deliveries(activity_id, device_id, origin_trace_id, origin_span_id)
                    select r.activity_id, d.id, r.origin_trace_id, r.origin_span_id from ready r join push_devices d on d.user_id=r.user_id
                    where d.id=any(:devices) and d.expires_at > now()
                      and (d.registered_xid is null or pg_visible_in_snapshot(d.registered_xid, r.registrations))
                      and (r.kind not in ('ROUND_SENT', 'ROUND_REMINDER') or d.supports_round_delivery)
                      and (r.categories & case when r.kind in ('FRIEND_REQUEST','FRIEND_ACCEPTED') then 1
                           when r.kind in ('ROUND_INVITE', 'ROUND_REMINDER') then 2 else 4 end) <> 0
                    order by d.id for share of d on conflict do nothing
                )
                delete from notification_intents i using ready r where i.activity_id=r.activity_id
                """).param("activities", new SqlArrayValue("uuid", pending.stream().map(Pending::activity).toArray()))
                .param("users", new SqlArrayValue("uuid", snapshots.stream().map(SubscriptionCache.Snapshot::user).toArray()))
                .param("versions", new SqlArrayValue("uuid", snapshots.stream().map(SubscriptionCache.Snapshot::revision).toArray()))
                .param("masks", new SqlArrayValue("integer", snapshots.stream().map(SubscriptionCache.Snapshot::categories).toArray()))
                .param("devices", new SqlArrayValue("uuid", snapshots.stream().flatMap(s -> s.devices().stream()).toArray()))
                .update();
    }
}
