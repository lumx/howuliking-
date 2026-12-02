package app.howuliking.activity;

import java.util.List;
import java.util.UUID;

import app.howuliking.events.NotificationEvent;
import io.opentelemetry.api.trace.Span;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.jdbc.support.SqlArrayValue;
import org.springframework.transaction.annotation.Transactional;

@Service
public class ActivityWriter {
    private final JdbcClient jdbc;
    private final boolean pushEnabled;
    private final ApplicationEventPublisher events;

    ActivityWriter(JdbcClient jdbc, @Value("${rating.push-enabled:false}") boolean pushEnabled, ApplicationEventPublisher events) {
        this.jdbc = jdbc;
        this.events = events;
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
        UUID batch = UUID.randomUUID();
        var origin = Span.current().getSpanContext();
        int enqueued = jdbc.sql("""
                with created as (
                    insert into activity_items (user_id, kind, entity_id)
                    select id, :kind, :entity from accounts where id = any(:users) and deleted_at is null
                    order by id on conflict do nothing returning id, user_id
                )
                insert into notification_intents (activity_id, batch_id, origin_trace_id, origin_span_id)
                select c.id, :batch, :trace, :span from created c
                left join notification_preferences p on p.user_id = c.user_id
                where :push and coalesce(
                    case
                        when :kind in ('FRIEND_REQUEST', 'FRIEND_ACCEPTED') then p.friend_activity
                        when :kind in ('ROUND_INVITE', 'ROUND_REMINDER') then p.round_invites
                        else p.round_updates
                    end, true)
                on conflict do nothing
                """).param("users", new SqlArrayValue("uuid", users.toArray()))
                .param("kind", NotificationEvent.Kind.valueOf(kind).name()).param("entity", entityId)
                .param("trace", origin.isValid() ? origin.getTraceId() : null)
                .param("span", origin.isValid() ? origin.getSpanId() : null)
                .param("push", pushEnabled && push).param("batch", batch).update();
        if (enqueued > 0) events.publishEvent(new NotificationEvent(batch));
    }
}
