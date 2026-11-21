package app.howuliking;

import java.util.Collection;
import java.util.Comparator;
import java.util.List;
import java.util.UUID;

import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;

/**
 * The transaction-wide lock shared by all relationship/contact operations.
 *
 * PostgreSQL advisory locks avoid adding a lock table to the public schema and
 * make the order independent of the direction of a relationship. Callers must
 * acquire this lock before taking request or round row locks.
 */
@Component
public final class RelationshipLocks {
    private final JdbcClient jdbc;

    public RelationshipLocks(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    public List<UUID> lockActiveAccounts(Collection<UUID> ids) {
        if (ids.isEmpty()) return List.of();
        return jdbc.sql("""
                select id from accounts where id in (:ids) and deleted_at is null and suspended_at is null
                order by id for share
                """).param("ids", ids).query(UUID.class).list();
    }

    public void lock(UUID left, UUID right) {
        if (left.equals(right)) {
            return;
        }
        UUID first = left.compareTo(right) < 0 ? left : right;
        UUID second = left.compareTo(right) < 0 ? right : left;
        String key = first + ":" + second;
        jdbc.sql("select pg_advisory_xact_lock(hashtextextended(:key, 0))")
                .param("key", key)
                .query((row, index) -> Boolean.TRUE)
                .single();
    }

    public void lockAll(UUID owner, Collection<UUID> others) {
        others.stream()
                .filter(other -> !owner.equals(other))
                .distinct()
                .sorted(Comparator.naturalOrder())
                .forEach(other -> lock(owner, other));
    }
}
