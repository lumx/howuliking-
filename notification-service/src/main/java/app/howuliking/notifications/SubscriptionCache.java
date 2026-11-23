package app.howuliking.notifications;

import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.stream.Collectors;

import io.micrometer.core.instrument.Counter;
import io.micrometer.core.instrument.MeterRegistry;
import io.micrometer.core.instrument.Timer;
import org.springframework.dao.DataAccessException;
import org.springframework.data.redis.core.RedisCallback;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.jdbc.support.SqlArrayValue;
import org.springframework.stereotype.Component;

@Component
class SubscriptionCache {
    private final MeterRegistry meters;
    private final JdbcClient jdbc;
    private final StringRedisTemplate redis;
    private final Timer readTime;
    private final Timer fillTime;
    private final Counter readFailures;
    private final Counter fillFailures;
    private volatile long retryAfter;

    SubscriptionCache(JdbcClient jdbc, StringRedisTemplate redis, MeterRegistry meters) {
        this.jdbc = jdbc;
        this.redis = redis;
        this.meters = meters;
        readTime = meters.timer("push.redis.operation", "operation", "read");
        fillTime = meters.timer("push.redis.operation", "operation", "fill");
        readFailures = meters.counter("push.redis.failures", "operation", "read");
        fillFailures = meters.counter("push.redis.failures", "operation", "fill");
        for (String result : List.of("hit", "miss", "unavailable")) meters.counter("push.subscription.lookups", "result", result);
    }

    record Snapshot(UUID user, UUID revision, int categories, List<UUID> devices) {
        String encode() {
            return revision + "|" + categories + "|" + devices.stream().map(UUID::toString).collect(Collectors.joining(","));
        }

        static Snapshot decode(UUID user, UUID revision, String value) {
            if (value == null || !value.startsWith(revision + "|")) return null;
            var fields = value.split("\\|", -1);
            if (fields.length != 3) return null;
            try {
                var ids = fields[2].isEmpty() ? List.<UUID>of() :
                        Arrays.stream(fields[2].split(",")).map(UUID::fromString).toList();
                int categories = Integer.parseInt(fields[1]);
                return categories >= 0 && categories <= 7 ? new Snapshot(user, revision, categories, ids) : null;
            } catch (IllegalArgumentException invalid) {
                return null;
            }
        }
    }

    private static String key(UUID user) { return "hul:push:subscriptions:v1:" + user; }

    List<Snapshot> resolve(Map<UUID, UUID> revisions) {
        var users = List.copyOf(revisions.keySet());
        var hits = new ArrayList<Snapshot>();
        var missing = new ArrayList<>(users);
        String fallback = "unavailable";
        if (redisAvailable()) {
            try {
                var keys = users.stream().map(SubscriptionCache::key).toList();
                var values = readTime.record(() -> redis.opsForValue().multiGet(keys));
                if (values != null) {
                    fallback = "miss";
                    missing.clear();
                    for (int i = 0; i < users.size(); i++) {
                        UUID user = users.get(i);
                        var row = Snapshot.decode(user, revisions.get(user), values.get(i));
                        if (row == null) missing.add(user);
                        else hits.add(row);
                    }
                }
            } catch (DataAccessException unavailable) {
                readFailures.increment();
                backOff();
            }
        }
        meters.counter("push.subscription.lookups", "result", "hit").increment(hits.size());
        if (!missing.isEmpty()) {
            meters.counter("push.subscription.lookups", "result", fallback).increment(missing.size());
            hits.addAll(loadAndCache(missing));
        }
        return hits;
    }

    void refreshChanged() {
        if (!redisAvailable()) return;
        var dirty = jdbc.sql("select user_id from push_subscription_versions where dirty order by user_id limit 100")
                .query(UUID.class).list();
        if (!dirty.isEmpty()) loadAndCache(dirty);
    }

    private List<Snapshot> loadAndCache(List<UUID> users) {
        var rows = jdbc.sql("""
                select s.user_id, s.revision,
                    (case when coalesce(n.friend_activity, true) then 1 else 0 end +
                     case when coalesce(n.round_invites, true) then 2 else 0 end +
                     case when coalesce(n.round_updates, true) then 4 else 0 end) as categories,
                    array(select d.id from push_devices d where d.user_id=s.user_id
                        and a.deleted_at is null and a.suspended_at is null order by d.id) devices
                from push_subscription_versions s join accounts a on a.id=s.user_id
                left join notification_preferences n on n.user_id=s.user_id where s.user_id=any(:users)
                """).param("users", new SqlArrayValue("uuid", users.toArray()))
                .query((rs, i) -> new Snapshot(rs.getObject(1, UUID.class), rs.getObject(2, UUID.class),
                        rs.getInt(3), List.of((UUID[]) rs.getArray(4).getArray()))).list();
        if (rows.isEmpty() || !redisAvailable()) return rows;
        try {
            fillTime.record(() -> redis.executePipelined((RedisCallback<Object>) connection -> {
                for (var row : rows) connection.stringCommands().setEx(key(row.user()).getBytes(StandardCharsets.UTF_8),
                        Duration.ofDays(1).toSeconds(), row.encode().getBytes(StandardCharsets.UTF_8));
                return null;
            }));
        } catch (DataAccessException unavailable) {
            fillFailures.increment();
            backOff();
            return rows;
        }
        jdbc.sql("update push_subscription_versions set dirty=false where user_id=any(:users) and dirty and revision=any(:versions)")
                .param("users", new SqlArrayValue("uuid", users.toArray()))
                .param("versions", new SqlArrayValue("uuid", rows.stream().map(Snapshot::revision).toArray())).update();
        return rows;
    }

    private boolean redisAvailable() { return System.currentTimeMillis() >= retryAfter; }
    private void backOff() { retryAfter = System.currentTimeMillis() + 15_000; }
}
