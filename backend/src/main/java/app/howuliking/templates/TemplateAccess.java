package app.howuliking.templates;

import java.util.List;
import java.util.Optional;
import java.util.UUID;

import app.howuliking.RelationshipLocks;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.stereotype.Component;

@Component
class TemplateAccess {
    private final JdbcClient jdbc;
    private final RelationshipLocks relationships;

    TemplateAccess(JdbcClient jdbc, RelationshipLocks relationships) {
        this.jdbc = jdbc;
        this.relationships = relationships;
    }

    void lockAccount(UUID actor) {
        if (relationships.lockActiveAccounts(List.of(actor)).isEmpty()) throw inactive();
    }

    // Lock the caller before touching the edition or their receipts, in the same order as account cleanup.
    // A withdrawn link can still have a successful private-copy replay.
    UUID lockActorAndFindAuthor(UUID actor, String token) {
        return jdbc.sql("""
                select t.owner_id from accounts a left join moderation_visible_templates t on t.public_token=:token and t.visibility='PUBLIC'
                    and same_account_group(:actor, t.owner_id)
                where a.id=:actor and a.deleted_at is null and a.suspended_at is null for share of a
                """).param("actor", actor).param("token", token).query(rs -> {
            if (!rs.next()) throw inactive();
            return Optional.ofNullable(rs.getObject(1, UUID.class));
        }).orElse(null);
    }

    void lockSharingPair(UUID actor, UUID author) {
        if (author == null) throw TemplateService.unavailable();
        relationships.lockShared(actor, author);
    }

    private static AccessDeniedException inactive() {
        return new AccessDeniedException("Template account is unavailable");
    }
}
