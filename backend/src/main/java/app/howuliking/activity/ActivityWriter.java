package app.howuliking.activity;

import java.util.UUID;

import app.howuliking.generated.model.ActivityItem.KindEnum;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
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
        String checkedKind = KindEnum.valueOf(kind).name();
        var created = jdbc.sql("""
                insert into activity_items (user_id, kind, entity_id)
                select id, :kind, :entity from accounts where id = :owner and deleted_at is null
                on conflict do nothing returning id
                """).param("owner", userId).param("kind", checkedKind).param("entity", entityId)
                .query(UUID.class).optional();
        if (pushEnabled && push && created.isPresent()) {
            jdbc.sql("""
                    insert into push_deliveries (activity_id, device_id)
                    select :activity, d.id from push_devices d
                    left join notification_preferences p on p.user_id = d.user_id
                    where d.user_id = :owner and coalesce(
                        case
                            when :kind in ('FRIEND_REQUEST', 'FRIEND_ACCEPTED') then p.friend_activity
                            when :kind = 'ROUND_INVITE' then p.round_invites
                            else p.round_updates
                        end, true)
                    order by d.id for key share of d
                    on conflict do nothing
                    """).param("activity", created.get()).param("owner", userId).param("kind", checkedKind).update();
        }
    }
}
