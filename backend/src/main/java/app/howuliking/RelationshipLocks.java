package app.howuliking;

import java.util.Collection;
import java.util.List;
import java.util.TreeSet;
import java.util.UUID;

import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.jdbc.support.SqlArrayValue;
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
        lockAll(left, List.of(right));
    }

    public void lockShared(UUID left, UUID right) {
        if (left.equals(right)) return;
        jdbc.sql("select pg_advisory_xact_lock_shared(hashtextextended(:pair,0))")
                .param("pair", key(left, right)).query((rs, n) -> true).single();
    }

    private static String key(UUID left, UUID right) {
        UUID first = left.compareTo(right) < 0 ? left : right;
        UUID second = left.compareTo(right) < 0 ? right : left;
        return first + ":" + second;
    }

    public void lockAll(UUID owner, Collection<UUID> others) {
        lockAll(owner, others, null);
    }

    public void lockAll(UUID owner, Collection<UUID> others, UUID readOnlyAuthor) {
        // Include an optional source author in the same order as recipient locks.
        // A recipient always takes the exclusive lock, even when they wrote the template.
        var peers = new TreeSet<>(others);
        peers.remove(owner);
        String readKey = null;
        if (readOnlyAuthor != null && !owner.equals(readOnlyAuthor) && peers.add(readOnlyAuthor))
            readKey = key(owner, readOnlyAuthor);
        if (peers.isEmpty()) return;
        Object[] keys = peers.stream().map(peer -> key(owner, peer)).toArray();
        String lock = readKey == null ? "pg_advisory_xact_lock(hashtextextended(k,0))"
                : "case when k=:shared then pg_advisory_xact_lock_shared(hashtextextended(k,0)) else pg_advisory_xact_lock(hashtextextended(k,0)) end";
        var query = jdbc.sql("select " + lock + " from unnest(:keys::text[]) with ordinality t(k,pos) order by pos")
                .param("keys", new SqlArrayValue("text", keys));
        if (readKey != null) query = query.param("shared", readKey);
        query.query((row, index) -> Boolean.TRUE).list();
    }
}
