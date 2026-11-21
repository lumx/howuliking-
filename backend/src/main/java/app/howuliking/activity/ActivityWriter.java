package app.howuliking.activity;

import java.util.List;
import java.util.UUID;

import app.howuliking.generated.model.ActivityItem.KindEnum;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.jdbc.support.SqlArrayValue;
import org.springframework.transaction.annotation.Transactional;

@Service
public class ActivityWriter {
    private final JdbcClient jdbc;

    private final boolean pushEnabled;

    ActivityWriter(JdbcClient jdbc, @Value("${rating.push-enabled:false}") boolean pushEnabled) {
        this.jdbc = jdbc;
        this.pushEnabled = pushEnabled;
    }

    @Transactional
    public void add(UUID userId, String kind, UUID entityId) {
        add(userId, kind, entityId, true);
    }

    @Transactional
    public void add(UUID userId, String kind, UUID entityId, boolean push) {
        addAll(List.of(userId), kind, entityId, push);
    }

    @Transactional
    public void addAll(List<UUID> users, String kind, UUID entityId, boolean push) {
        if (users.isEmpty()) return;
        jdbc.sql("""
                with created as (
                    insert into activity_items (user_id, kind, entity_id)
                    select id, :kind, :entity from accounts where id = any(:users) and deleted_at is null
                    order by id on conflict do nothing returning id, user_id
                )
                insert into push_deliveries (activity_id, device_id)
                select c.id, d.id from created c join push_devices d on d.user_id = c.user_id
                left join notification_preferences p on p.user_id = c.user_id
                where :push and coalesce(
                    case
                        when :kind in ('FRIEND_REQUEST', 'FRIEND_ACCEPTED') then p.friend_activity
                        when :kind = 'ROUND_INVITE' then p.round_invites
                        else p.round_updates
                    end, true)
                order by d.id for key share of d
                on conflict do nothing
                """).param("users", new SqlArrayValue("uuid", users.toArray()))
                .param("kind", KindEnum.valueOf(kind).name()).param("entity", entityId)
                .param("push", pushEnabled && push).update();
    }
}
