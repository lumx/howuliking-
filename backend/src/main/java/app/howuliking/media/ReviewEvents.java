package app.howuliking.media;

import java.util.UUID;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

@Service
public class ReviewEvents {
    static final String CHANNEL = "howuliking.moderation.ready.v1";
    record Ready(UUID id) {}
    record PhotoPublished() {}

    private final JdbcClient jdbc;
    private final ApplicationEventPublisher events;
    private final boolean enabled;

    ReviewEvents(JdbcClient jdbc, ApplicationEventPublisher events,
                 @Value("${rating.moderation.async:false}") boolean enabled) {
        this.jdbc = jdbc;
        this.events = events;
        this.enabled = enabled;
    }

    boolean enabled() { return enabled; }

    @Transactional(propagation = Propagation.MANDATORY)
    void photoPublished() {
        events.publishEvent(new PhotoPublished());
    }

    @Transactional(propagation = Propagation.MANDATORY)
    public void enqueue(String surface, UUID target, long revision, UUID owner) {
        if (!enabled) return;
        jdbc.sql("""
                insert into moderation_reviews(owner_id,surface,target_id,revision,rule_revision)
                values (:owner,:surface,:target,:revision,
                    coalesce((select max(revision) from moderation_text_rule_revisions),0))
                on conflict do nothing returning id
                """).param("owner", owner).param("surface", surface).param("target", target)
                .param("revision", revision).query(UUID.class).optional()
                .ifPresent(id -> events.publishEvent(new Ready(id)));
    }
}
