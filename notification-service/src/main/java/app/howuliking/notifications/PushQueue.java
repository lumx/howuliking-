package app.howuliking.notifications;

import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.UUID;

import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.jdbc.support.SqlArrayValue;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

@Component
class PushQueue {
    static final int BATCH_SIZE = 25;
    static final int MAX_ATTEMPTS = 6;
    private final JdbcClient jdbc;
    private final boolean measure;
    private final String firebaseProject;

    PushQueue(JdbcClient jdbc) {
        this(jdbc, false);
    }

    PushQueue(JdbcClient jdbc, boolean measure) {
        this(jdbc, measure, "");
    }

    @Autowired
    PushQueue(JdbcClient jdbc, @Value("${RATING_PRODUCT_ANALYTICS_ENABLED:false}") boolean measure,
            @Value("${RATING_FIREBASE_PROJECT_ID:}") String firebaseProject) {
        this.measure = measure;
        this.jdbc = jdbc;
        this.firebaseProject = firebaseProject;
    }

    Instant nextWake() {
        // A cooldown takes precedence over jobs that are already due. Include abandoned leases.
        return jdbc.sql("""
                select greatest(d.next_attempt_at, (select blocked_until from push_firebase_cooldowns
                    where project_id=:project and blocked_until > now()))
                from push_deliveries d order by d.next_attempt_at limit 1
                """).param("project", firebaseProject).query(OffsetDateTime.class).optional()
                .map(OffsetDateTime::toInstant).orElse(null);
    }

    int claimDue(UUID claim) {
        return jdbc.sql("""
                with due as (
                    select activity_id, device_id from push_deliveries where next_attempt_at <= now()
                      and not exists (select from push_firebase_cooldowns
                          where project_id = :project and blocked_until > now())
                    order by next_attempt_at, activity_id, device_id limit :limit for update skip locked
                )
                update push_deliveries d set delivery_claim = :claim, next_attempt_at = now() + interval '2 minutes'
                from due where (d.activity_id, d.device_id) = (due.activity_id, due.device_id)
                """).param("claim", claim).param("limit", BATCH_SIZE).param("project", firebaseProject).update();
    }

    @Transactional
    List<Delivery> forDispatch(UUID claim) {
        // The committed claim releases the row locks before eligibility is checked and FCM is called.
        return jdbc.sql("""
                with cooldown as (
                    select blocked_until from push_firebase_cooldowns
                    where project_id = :project and blocked_until > now()
                ), deferred as (
                    update push_deliveries d set delivery_claim = null, next_attempt_at = c.blocked_until
                    from cooldown c where d.delivery_claim = :claim and d.next_attempt_at > now()
                )
                select d.activity_id, d.device_id, p.token, a.kind, a.entity_id, a.user_id,
                    d.attempts, v.id is not null and (%s) and (%s)
                    and (a.kind not in ('FRIEND_REQUEST','ROUND_INVITE','ROUND_REMINDER') or v.pending)
                    and p.user_id = a.user_id and d.attempts < :maxAttempts
                    and expiry.deadline > now() as eligible, expiry.deadline, d.origin_trace_id, d.origin_span_id, a.created_at
                from push_deliveries d join activity_items a on a.id = d.activity_id
                join push_devices p on p.id = d.device_id
                left join rounds r on r.id=a.entity_id and a.kind in ('ROUND_INVITE', 'ROUND_REMINDER')
                cross join lateral (select least(p.expires_at, r.closes_at, %s) as deadline) expiry
                left join visible_activity v on v.id = a.id
                left join notification_preferences n on n.user_id = a.user_id
                where d.delivery_claim = :claim and d.next_attempt_at > now() and not exists (select from cooldown)
                """.formatted(PushPolicy.PREFERENCE, PushPolicy.SUPPORTED, PushPolicy.DEADLINE))
                .param("claim", claim).param("project", firebaseProject)
                .param("maxAttempts", MAX_ATTEMPTS).query((rs, row) -> new Delivery(rs.getObject(1, UUID.class),
                        rs.getObject(2, UUID.class), rs.getString(3), rs.getString(4), rs.getObject(5, UUID.class),
                        rs.getObject(6, UUID.class), rs.getInt(7), rs.getBoolean(8), rs.getTimestamp(9).toInstant(),
                        rs.getString(10), rs.getString(11), rs.getTimestamp(12).toInstant())).list();
    }

    void prepareMeasurements(UUID claim, List<Delivery> jobs) {
        if (!measure || jobs.isEmpty()) return;
        batch("""
                insert into product_push_receipts(dispatch_id,audience_id,activity_id)
                select j.dispatch,c.audience_id,a.id
                from unnest(cast(:activities as uuid[]),cast(:devices as uuid[]),cast(:dispatches as uuid[])) j(activity,device,dispatch)
                join push_deliveries d on d.activity_id=j.activity and d.device_id=j.device and d.delivery_claim=:claim
                join activity_items a on a.id=d.activity_id and a.kind not in ('ROUND_APPROVED','MODERATION_DECISION','MODERATION_APPEAL_RESULT','ROUND_SENT', 'ROUND_REMINDER')
                join measured_accounts m on m.account_id=a.user_id and a.created_at>=m.changed_at
                join product_consent c on c.audience_id=m.audience_id and c.enabled and c.notice_version=m.notice_version
                order by c.account_id for share of c
                on conflict(dispatch_id) do nothing
                """, claim, jobs)
                .param("dispatches", new SqlArrayValue("uuid", jobs.stream().map(Delivery::dispatchId).toArray())).update();
    }

    void acknowledgeAccepted(UUID claim, List<Delivery> jobs) {
        if (jobs.isEmpty()) return;
        if (!measure) {
            completeBatch(claim, jobs);
            return;
        }
        batch("""
                with batch as (
                    select * from unnest(cast(:activities as uuid[]),cast(:devices as uuid[]),cast(:dispatches as uuid[]))
                        as j(activity,device,dispatch)
                ), acknowledged as (
                    delete from push_deliveries d using batch j
                    where d.delivery_claim=:claim and d.activity_id=j.activity and d.device_id=j.device
                    returning j.dispatch
                )
                update product_push_receipts p set accepted_at=clock_timestamp()
                from acknowledged where p.dispatch_id=acknowledged.dispatch and p.accepted_at is null
                """, claim, jobs)
                .param("dispatches", new SqlArrayValue("uuid", jobs.stream().map(Delivery::dispatchId).toArray())).update();
    }

    void completeBatch(UUID claim, List<Delivery> jobs) {
        if (jobs.isEmpty()) return;
        batch("""
                delete from push_deliveries d using unnest(cast(:activities as uuid[]), cast(:devices as uuid[])) j(activity, device)
                where d.delivery_claim=:claim and d.activity_id=j.activity and d.device_id=j.device
                """, claim, jobs).update();
    }

    boolean extendCooldown(Instant until) {
        if (until == null || firebaseProject.isEmpty()) return false;
        return jdbc.sql("""
                insert into push_firebase_cooldowns(project_id, blocked_until) values (:project, :until)
                on conflict (project_id) do update set blocked_until = excluded.blocked_until
                where push_firebase_cooldowns.blocked_until < excluded.blocked_until
                """).param("project", firebaseProject).param("until", until.atOffset(ZoneOffset.UTC)).update() > 0;
    }

    record Retry(Delivery job, Instant notBefore) {}

    void retryBatch(UUID claim, List<Retry> retries) {
        if (retries.isEmpty()) return;
        jdbc.sql("""
                update push_deliveries d set attempts = d.attempts + 1, delivery_claim = null,
                    next_attempt_at = greatest(j.not_before,
                        now() + (interval '1 minute' * power(2, d.attempts) * (1 + random() * 0.25)))
                from unnest(cast(:activities as uuid[]), cast(:devices as uuid[]), cast(:notBefore as timestamptz[]))
                    j(activity, device, not_before)
                where d.delivery_claim=:claim and d.activity_id=j.activity and d.device_id=j.device
                """).param("claim", claim)
                .param("activities", new SqlArrayValue("uuid", retries.stream().map(retry -> retry.job().activityId()).toArray()))
                .param("devices", new SqlArrayValue("uuid", retries.stream().map(retry -> retry.job().deviceId()).toArray()))
                .param("notBefore", new SqlArrayValue("timestamptz", retries.stream()
                        .map(retry -> retry.notBefore() == null ? null : retry.notBefore().atOffset(ZoneOffset.UTC)).toArray()))
                .update();
    }

    @Transactional
    boolean removeInvalidDevices(UUID claim, List<Delivery> jobs) {
        if (jobs.isEmpty()) return false;
        // Match registration's device lock order before checking claims. A rotated token needs a fresh attempt.
        record Registration(UUID user, String token) {}
        var devices = new HashMap<UUID, Registration>();
        jdbc.sql("""
                select id, user_id, token from push_devices where id = any(:devices) order by id for update
                """).param("devices", new SqlArrayValue("uuid", jobs.stream().map(Delivery::deviceId).toArray()))
                .query(rows -> {
                    while (rows.next()) {
                        devices.put(rows.getObject(1, UUID.class), new Registration(rows.getObject(2, UUID.class), rows.getString(3)));
                    }
                    return true;
                });
        var invalid = new ArrayList<Delivery>();
        var rotated = new ArrayList<Delivery>();
        for (var job : jobs) {
            var device = devices.get(job.deviceId());
            if (device == null || !device.user().equals(job.userId())) continue;
            if (device.token().equals(job.token())) invalid.add(job);
            else rotated.add(job);
        }
        if (!invalid.isEmpty()) {
            // Lock the exact delivery before invoking the device's ON DELETE CASCADE.
            batch("""
                    delete from push_devices where id in (
                        select d.device_id from push_deliveries d
                        join unnest(:activities::uuid[], :devices::uuid[]) j(activity, device)
                            on d.activity_id=j.activity and d.device_id=j.device
                        where d.delivery_claim=:claim and d.next_attempt_at > now() for update of d
                    )
                    """, claim, invalid).update();
        }
        return !rotated.isEmpty() && batch("""
                update push_deliveries d set delivery_claim = null, next_attempt_at = now()
                from unnest(:activities::uuid[], :devices::uuid[]) j(activity, device)
                where d.delivery_claim=:claim and d.activity_id=j.activity and d.device_id=j.device
                """, claim, rotated).update() > 0;
    }

    private JdbcClient.StatementSpec batch(String sql, UUID claim, List<Delivery> jobs) {
        return jdbc.sql(sql).param("claim", claim)
                .param("activities", new SqlArrayValue("uuid", jobs.stream().map(Delivery::activityId).toArray()))
                .param("devices", new SqlArrayValue("uuid", jobs.stream().map(Delivery::deviceId).toArray()));
    }

    record Delivery(UUID activityId, UUID deviceId, String token, String kind, UUID entityId, UUID userId,
                    int attempts, boolean eligible, Instant expiresAt, String originTraceId, String originSpanId,
                    Instant createdAt) {
        UUID dispatchId() {
            return UUID.nameUUIDFromBytes((activityId + ":" + deviceId).getBytes(StandardCharsets.US_ASCII));
        }
    }
}
