package app.howuliking.people;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.*;

import org.springframework.dao.EmptyResultDataAccessException;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.support.SqlArrayValue;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import app.howuliking.ApiFailure;
import app.howuliking.RelationshipLocks;
import app.howuliking.WriteReplay;
import app.howuliking.RequestFailures;

@Service
class FriendGroups {
    private final JdbcTemplate jdbc;
    private final RelationshipLocks locks;
    private final WriteReplay replay;

    FriendGroups(JdbcTemplate jdbc,
            RelationshipLocks locks,
            WriteReplay replay) {
        this.jdbc = jdbc;
        this.locks = locks;
        this.replay = replay;
    }

    static final String VISIBLE_MEMBERS = """
            from friend_group_members m
            join accounts a on a.id=m.user_id and a.deleted_at is null and a.suspended_at is null
            where m.group_id=g.id and a.store_review_group is not distinct from viewer.store_review_group
            """;

    private static final String GROUP_VIEW = "select g.id, g.name, array(select m.user_id " + VISIBLE_MEMBERS + """
                order by m.created_at, m.user_id
            ) as members
            from friend_groups g join accounts viewer on viewer.id=g.owner_id
            """;

    @Transactional
    public void editMembers(UUID owner, UUID group, MemberChanges changes) {
        validateGroupName(changes.name());
        var adding = lockGroupMembers(owner, changes.add());
        lockGroup(owner, group);
        jdbc.update("update friend_groups set name=?, updated_at=now() where id=?", changes.name().strip(), group);
        if (!changes.remove().isEmpty()) {
            jdbc.update("delete from friend_group_members where group_id=? and user_id=any(?)", group,
                    new SqlArrayValue("uuid", changes.remove().toArray()));
        }
        insertMembers(owner, group, adding);
    }

    @Transactional
    public GroupView createGroup(UUID owner, GroupRequest request, String key) {
        validateGroupName(request.name());
        if (key != null) RequestFailures.requireKey(key, "Retry from the groups screen.");
        String name = request.name().trim();
        var members = request.memberIds().stream().distinct().sorted().toList();
        String fingerprint = key == null ? null : replay.fingerprint(name, members);
        var lockedMembers = lockGroupMembers(owner, request.memberIds());
        var created = jdbc.query("""
            insert into friend_groups (owner_id, name, create_key, create_fingerprint) values (?, ?, ?, ?)
            on conflict (owner_id, create_key) do nothing returning id
            """, (row, index) -> row.getObject(1, UUID.class), owner, name, key, fingerprint);
        if (created.isEmpty()) {
            var existing = jdbc.queryForObject("""
                select id, create_fingerprint from friend_groups where owner_id = ? and create_key = ? for share
                """, (row, index) -> {
                    WriteReplay.requireMatch(row.getString(2), fingerprint);
                    return row.getObject(1, UUID.class);
                }, owner, key);
            return group(owner, existing);
        }
        UUID group = created.getFirst();
        insertMembers(owner, group, lockedMembers);
        return group(owner, group);
    }

    @Transactional
    public void updateGroup(UUID owner, UUID group, GroupRequest request) {
        validateGroupName(request.name());
        var lockedMembers = lockGroupMembers(owner, request.memberIds());
        lockGroup(owner, group);
        jdbc.update("update friend_groups set name=?, updated_at=now() where id=?", request.name().trim(), group);
        replaceMembers(owner, group, lockedMembers);
    }

    @Transactional
    public void deleteGroup(UUID owner, UUID group) {
        lockGroup(owner, group);
        jdbc.update("delete from friend_groups where id=?", group);
    }

    public GroupView getGroup(UUID owner, UUID group) {
        return group(owner, group);
    }

    private List<UUID> lockGroupMembers(UUID owner, List<UUID> members) {
        var accounts = new ArrayList<>(members);
        accounts.add(owner);
        var active = Set.copyOf(locks.lockActiveAccounts(accounts));
        if (!active.contains(owner)) throw Friendships.unavailablePerson();
        var eligible = members.stream().filter(active::contains).distinct().toList();
        locks.lockAll(owner, eligible);
        return eligible;
    }

    private void replaceMembers(UUID owner, UUID group, List<UUID> members) {
        jdbc.update("delete from friend_group_members where group_id = ?", group);
        insertMembers(owner, group, members);
    }

    private void insertMembers(UUID owner, UUID group, List<UUID> members) {
        if (members.isEmpty()) return;
        // Member reads use created_at to preserve the caller's order.
        jdbc.update("""
                insert into friend_group_members (group_id, user_id, created_at)
                select ?, candidate.id, now() + candidate.position * interval '1 microsecond'
                from unnest(?::uuid[]) with ordinality as candidate(id, position)
                where exists (
                    select 1 from friendships f
                    join accounts viewer on viewer.id=f.user_id
                    join accounts a on a.id=f.friend_id
                    where f.user_id = ? and f.friend_id = candidate.id
                        and a.store_review_group is not distinct from viewer.store_review_group
                ) and not exists (
                    select 1 from blocks b where (b.blocker_id = ? and b.blocked_id = candidate.id)
                        or (b.blocker_id = candidate.id and b.blocked_id = ?)
                )
                on conflict do nothing
                """, group, new SqlArrayValue("uuid", members.toArray()), owner, owner, owner);
    }

    private GroupView group(UUID owner, UUID id) {
        try {
            return jdbc.queryForObject(GROUP_VIEW + "where g.id = ? and g.owner_id = ?",
                    FriendGroups::groupView, id, owner);
        } catch (EmptyResultDataAccessException e) {
            throw new org.springframework.security.access.AccessDeniedException("Group is not owned by this account");
        }
    }

    private static GroupView groupView(ResultSet row, int index) throws SQLException {
        return new GroupView(row.getObject("id", UUID.class), row.getString("name"),
                List.of((UUID[]) row.getArray("members").getArray()));
    }

    private void lockGroup(UUID owner, UUID group) {
        try {
            jdbc.queryForObject("select id from friend_groups where id=? and owner_id=? for update", UUID.class, group, owner);
        } catch (EmptyResultDataAccessException e) {
            throw new org.springframework.security.access.AccessDeniedException("Group is not owned by this account");
        }
    }

    private static void validateGroupName(String name) {
        if (name == null || name.isBlank()) {
            throw new ApiFailure(HttpStatus.BAD_REQUEST, "GROUP_NAME_REQUIRED", "Enter a group name.");
        }
    }
}
