package app.howuliking.people;

import java.time.OffsetDateTime;
import java.util.*;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.util.Base64;

import org.springframework.dao.EmptyResultDataAccessException;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import app.howuliking.ApiFailure;
import app.howuliking.WriteReplay;
import app.howuliking.activity.ActivityWriter;
import app.howuliking.rounds.RoundSummaries;

@Service
public class PeopleService {
    private final JdbcTemplate jdbc;
    private final ActivityWriter activity;
    private final RoundSummaries summaries;
    private final WriteReplay replay;
    private final SecureRandom random = new SecureRandom();

    public PeopleService(JdbcTemplate jdbc, ActivityWriter activity, RoundSummaries summaries, WriteReplay replay) {
        this.jdbc = jdbc;
        this.activity = activity;
        this.summaries = summaries;
        this.replay = replay;
    }

    public List<PersonView> lookup(UUID viewer, String username) {
        if (username == null || username.isBlank()) return List.of();
        return jdbc.query("""
            select a.id, a.username, a.display_name
            from accounts a
            where a.deleted_at is null and a.suspended_at is null
              and lower(a.username) = lower(?) and a.id <> ?
              and not exists (
                  select 1 from blocks b
                  where (b.blocker_id = ? and b.blocked_id = a.id)
                     or (b.blocker_id = a.id and b.blocked_id = ?)
              )
            order by lower(username) limit 20
            """, (rs, n) -> person(rs), username.trim(), viewer, viewer, viewer);
    }

    public List<PersonView> friends(UUID user) {
        return jdbc.query("""
            select a.id, a.username, a.display_name, m.id as avatar_id
            from friendships f join accounts a on a.id = f.friend_id
            left join media_assets m on m.id = a.avatar_id and m.owner_id = a.id
                and m.kind = 'AVATAR' and m.ready
            where f.user_id = ? and a.deleted_at is null and a.suspended_at is null
                and not exists (select 1 from blocks b where
                    (b.blocker_id = f.user_id and b.blocked_id = f.friend_id)
                    or (b.blocker_id = f.friend_id and b.blocked_id = f.user_id))
            order by lower(coalesce(a.display_name, a.username))
            """, (rs, n) -> new PersonView(rs.getObject("id", UUID.class), rs.getString("username"),
                rs.getString("display_name"), rs.getObject("avatar_id", UUID.class)), user);
    }

    public List<FriendRequestView> requests(UUID user) {
        return jdbc.query("""
            select r.id, r.status, r.created_at,
              s.id sender_id, s.username sender_username, s.display_name sender_name,
              t.id recipient_id, t.username recipient_username, t.display_name recipient_name
            from friend_requests r
              join accounts s on s.id = r.sender_id
              join accounts t on t.id = r.recipient_id
            where (r.sender_id = ? or r.recipient_id = ?)
              and r.status = 'PENDING'
              and s.deleted_at is null and s.suspended_at is null
              and t.deleted_at is null and t.suspended_at is null
            order by r.created_at desc
            """, (rs, n) -> new FriendRequestView(
                rs.getObject("id", UUID.class),
                new PersonView(rs.getObject("sender_id", UUID.class), rs.getString("sender_username"),
                    rs.getString("sender_name"), null),
                new PersonView(rs.getObject("recipient_id", UUID.class), rs.getString("recipient_username"),
                    rs.getString("recipient_name"), null),
                rs.getString("status"), rs.getObject("created_at", OffsetDateTime.class)), user, user);
    }

    /** Returns a request by id for the request participants, including completed requests. */
    public FriendRequestView findRequest(UUID viewer, UUID requestId) {
        try {
            return jdbc.queryForObject("""
                select r.id, r.status, r.created_at,
                  s.id sender_id, s.username sender_username, s.display_name sender_name,
                  t.id recipient_id, t.username recipient_username, t.display_name recipient_name
                from friend_requests r
                  join accounts s on s.id = r.sender_id
                  join accounts t on t.id = r.recipient_id
                where r.id = ? and (r.sender_id = ? or r.recipient_id = ?)
                """, (rs, n) -> new FriendRequestView(
                    rs.getObject("id", UUID.class),
                    new PersonView(rs.getObject("sender_id", UUID.class), rs.getString("sender_username"),
                        rs.getString("sender_name"), null),
                    new PersonView(rs.getObject("recipient_id", UUID.class), rs.getString("recipient_username"),
                        rs.getString("recipient_name"), null),
                    rs.getString("status"), rs.getObject("created_at", OffsetDateTime.class)), requestId, viewer, viewer);
        } catch (EmptyResultDataAccessException e) {
            throw new org.springframework.web.server.ResponseStatusException(
                org.springframework.http.HttpStatus.NOT_FOUND, "Friend request not found");
        }
    }

    @Transactional
    public FriendRequestView request(UUID sender, UUID recipient) {
        if (sender.equals(recipient)) {
            throw new ApiFailure(HttpStatus.BAD_REQUEST, "SELF_REQUEST", "Choose another person to add.");
        }
        requireAvailablePerson(recipient);
        if (isBlocked(sender, recipient) || isBlocked(recipient, sender)) {
            throw new ApiFailure(HttpStatus.NOT_FOUND, "PERSON_UNAVAILABLE", "This person is unavailable.");
        }
        if (areFriends(sender, recipient)) {
            throw new ApiFailure(HttpStatus.CONFLICT, "ALREADY_FRIENDS", "You are already friends.");
        }
        try {
            UUID id = jdbc.queryForObject("""
                insert into friend_requests(sender_id, recipient_id)
                values (?, ?) returning id
                """, UUID.class, sender, recipient);
            activity.add(recipient, "FRIEND_REQUEST", id);
            return findRequest(sender, id);
        } catch (org.springframework.dao.DuplicateKeyException e) {
            throw new ApiFailure(HttpStatus.CONFLICT, "REQUEST_PENDING", "A friend request is already pending.");
        }
    }

    @Transactional
    public void decide(UUID actor, UUID requestId, String decision) {
        String normalized = decision == null ? "" : decision.trim().toUpperCase(Locale.ROOT);
        if (!Set.of("ACCEPT", "DECLINE", "DECLINE_AND_BLOCK", "CANCEL").contains(normalized)) {
            throw new ApiFailure(HttpStatus.BAD_REQUEST, "INVALID_DECISION", "Choose a valid friend request action.");
        }
        Map<String, Object> request;
        try {
            request = jdbc.queryForMap("""
                select sender_id, recipient_id from friend_requests
                where id = ? and status = 'PENDING' and (sender_id = ? or recipient_id = ?)
                for update
                """, requestId, actor, actor);
        } catch (EmptyResultDataAccessException e) {
            throw new ApiFailure(HttpStatus.NOT_FOUND, "REQUEST_UNAVAILABLE", "This friend request is unavailable.");
        }
        UUID recipient = (UUID) request.get("recipient_id");
        UUID sender = (UUID) request.get("sender_id");
        if ("CANCEL".equals(normalized)) {
            if (!actor.equals(sender)) throw new org.springframework.security.access.AccessDeniedException("Only the sender can cancel");
            jdbc.update("update friend_requests set status='CANCELLED', responded_at=now() where id=?", requestId);
            return;
        }
        if (!actor.equals(recipient)) throw new org.springframework.security.access.AccessDeniedException("Only the recipient can decide");
        if ("ACCEPT".equals(normalized)) {
            requireAvailablePerson(sender);
            jdbc.update("update friend_requests set status='ACCEPTED', responded_at=now() where id=?", requestId);
            jdbc.update("insert into friendships(user_id, friend_id) values (?, ?), (?, ?) on conflict do nothing",
                sender, recipient, recipient, sender);
            activity.add(sender, "FRIEND_ACCEPTED", requestId);
        } else {
            if ("DECLINE_AND_BLOCK".equals(normalized)) {
                // Keep the completed request row so the generated endpoint can return
                // its final state, while revoking all other pending contact paths.
                block(actor, sender, requestId);
                jdbc.update("update friend_requests set status='BLOCKED', responded_at=now() where id=?", requestId);
            } else {
                jdbc.update("update friend_requests set status='DECLINED', responded_at=now() where id=?", requestId);
            }
        }
    }

    @Transactional
    public void removeFriend(UUID user, UUID friend) {
        jdbc.update("delete from friendships where user_id = ? and friend_id = ?", user, friend);
        jdbc.update("delete from friendships where user_id = ? and friend_id = ?", friend, user);
        jdbc.update("""
            delete from friend_group_members m using friend_groups g
            where m.group_id = g.id
              and ((g.owner_id = ? and m.user_id = ?)
                or (g.owner_id = ? and m.user_id = ?))
            """, user, friend, friend, user);
    }

    public List<PersonView> blocked(UUID user) {
        return jdbc.query("""
            select a.id, a.username, a.display_name
            from blocks b join accounts a on a.id=b.blocked_id
            where b.blocker_id=? and a.deleted_at is null and a.suspended_at is null
            order by b.created_at desc
            """, (rs, n) -> person(rs), user);
    }

    @Transactional
    public void block(UUID user, UUID blocked) {
        block(user, blocked, null);
    }

    private void block(UUID user, UUID blocked, UUID keepRequest) {
        if (user.equals(blocked)) {
            throw new ApiFailure(HttpStatus.BAD_REQUEST, "SELF_BLOCK", "Choose another person to block.");
        }
        requireAvailablePerson(blocked);
        jdbc.update("insert into blocks(blocker_id, blocked_id) values (?, ?) on conflict do nothing", user, blocked);
        removeFriend(user, blocked);
        if (keepRequest == null) {
            jdbc.update("delete from friend_requests where (sender_id=? and recipient_id=?) or (sender_id=? and recipient_id=?)",
                user, blocked, blocked, user);
        } else {
            jdbc.update("""
                delete from friend_requests
                where id <> ? and ((sender_id=? and recipient_id=?) or (sender_id=? and recipient_id=?))
                """, keepRequest, user, blocked, blocked, user);
        }
        // Serialize ballot deletion with submissions that already hold a round lock.
        List<UUID> affectedRounds = jdbc.query("""
            select r.id
            from rounds r join round_recipients rr on rr.round_id = r.id
            where (r.owner_id = ? and rr.user_id = ?)
               or (r.owner_id = ? and rr.user_id = ?)
            order by r.id for update of r
            """, (rs, n) -> rs.getObject("id", UUID.class), user, blocked, blocked, user);
        jdbc.update("""
            delete from ballots b using rounds r
            where b.round_id = r.id
              and ((r.owner_id = ? and b.voter_id = ?)
                or (r.owner_id = ? and b.voter_id = ?))
            """, user, blocked, blocked, user);
        jdbc.update("""
            update round_recipients rr
            set status='BLOCKED', responded_at=coalesce(rr.responded_at, now())
            from rounds r
            where rr.round_id = r.id
              and ((r.owner_id = ? and rr.user_id = ?)
                or (r.owner_id = ? and rr.user_id = ?))
            """, user, blocked, blocked, user);
        affectedRounds.forEach(summaries::refresh);
    }

    @Transactional
    public void unblock(UUID user, UUID blocked) {
        jdbc.update("delete from blocks where blocker_id=? and blocked_id=?", user, blocked);
    }

    public boolean areFriends(UUID a, UUID b) {
        Integer count = jdbc.queryForObject("select count(*) from friendships where user_id=? and friend_id=?", Integer.class, a, b);
        return count != null && count > 0;
    }

    public boolean isBlocked(UUID blocker, UUID blocked) {
        Integer count = jdbc.queryForObject("select count(*) from blocks where blocker_id=? and blocked_id=?", Integer.class, blocker, blocked);
        return count != null && count > 0;
    }

    @Transactional
    public FriendLinkView createFriendLink(UUID creator, String baseUrl) {
        byte[] bytes = new byte[32];
        random.nextBytes(bytes);
        String token = Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
        jdbc.update("insert into friend_links(token_hash,creator_id,expires_at) values (?,?,now()+interval '7 days')",
            hash(token), creator);
        return new FriendLinkView(token, baseUrl + "/f/" + token,
            jdbc.queryForObject("select expires_at from friend_links where token_hash=?", OffsetDateTime.class, hash(token)));
    }

    public FriendLinkInfo friendLink(UUID viewer, String token) {
        if (token == null || token.length() != 43) throw unavailableLink();
        try {
            return jdbc.queryForObject("""
                select a.id,a.username,a.display_name,l.expires_at,l.accepted_by
                from friend_links l join accounts a on a.id=l.creator_id
                where l.token_hash=? and l.expires_at > now()
                  and a.deleted_at is null and a.suspended_at is null
                  and (l.accepted_by is null or l.accepted_by = ? or l.creator_id = ?)
                  and not exists (select 1 from blocks b
                    where (b.blocker_id = a.id and b.blocked_id = ?)
                       or (b.blocker_id = ? and b.blocked_id = a.id))
                """, (rs, n) -> new FriendLinkInfo(token, new PersonView(
                    rs.getObject("id", UUID.class), rs.getString("username"),
                    rs.getString("display_name"), null),
                    rs.getObject("expires_at", OffsetDateTime.class), rs.getObject("accepted_by") != null),
                    hash(token), viewer, viewer, viewer, viewer);
        } catch (EmptyResultDataAccessException e) {
            throw unavailableLink();
        }
    }

    @Transactional
    public FriendLinkInfo acceptFriendLink(UUID recipient, String token) {
        FriendLinkInfo link = friendLink(recipient, token);
        UUID creator = link.creator().id();
        if (creator.equals(recipient)) {
            throw new ApiFailure(HttpStatus.BAD_REQUEST, "SELF_REQUEST", "Share this link with another person.");
        }
        if (link.accepted()) return link;
        int updated = jdbc.update("""
            update friend_links set accepted_by=?, accepted_at=now()
            where token_hash=? and accepted_by is null and expires_at > now()
            """, recipient, hash(token));
        if (updated == 0) return friendLink(recipient, token);
        jdbc.update("insert into friendships(user_id,friend_id) values (?,?),(?,?) on conflict do nothing",
            creator, recipient, recipient, creator);
        return link;
    }

    private static ApiFailure unavailableLink() {
        return new ApiFailure(HttpStatus.NOT_FOUND, "LINK_UNAVAILABLE", "This friend link has expired or is unavailable.");
    }

    private void requireAvailablePerson(UUID user) {
        Boolean active = jdbc.queryForObject("""
            select exists (select 1 from accounts where id = ? and deleted_at is null
                and suspended_at is null and username is not null)
            """, Boolean.class, user);
        if (!Boolean.TRUE.equals(active)) {
            throw new ApiFailure(HttpStatus.NOT_FOUND, "PERSON_UNAVAILABLE", "This person is unavailable.");
        }
    }

    private static String hash(String token) {
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256").digest(token.getBytes(java.nio.charset.StandardCharsets.UTF_8));
            return java.util.HexFormat.of().formatHex(digest);
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    public List<GroupView> groups(UUID owner) {
        return jdbc.query("""
            select id, name from friend_groups
            where owner_id=? order by lower(name)
            """, (rs, n) -> group(owner, rs.getObject("id", UUID.class)),
            owner);
    }

    @Transactional
    public GroupView createGroup(UUID owner, GroupRequest request, String key) {
        validateGroupName(request.name());
        if (key != null && key.isBlank()) {
            throw new ApiFailure(HttpStatus.BAD_REQUEST, "IDEMPOTENCY_KEY_REQUIRED", "Retry from the groups screen.");
        }
        String name = request.name().trim();
        var members = request.memberIds().stream().distinct().sorted().toList();
        String fingerprint = key == null ? null : replay.fingerprint(name, members);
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
        replaceMembers(owner, group, request.memberIds());
        return group(owner, group);
    }

    @Transactional
    public GroupView updateGroup(UUID owner, UUID group, GroupRequest request) {
        validateGroupName(request.name());
        ownGroup(owner, group);
        jdbc.update("update friend_groups set name=?, updated_at=now() where id=?", request.name().trim(), group);
        replaceMembers(owner, group, request.memberIds());
        return group(owner, group);
    }

    @Transactional
    public void deleteGroup(UUID owner, UUID group) {
        ownGroup(owner, group);
        jdbc.update("delete from friend_groups where id=?", group);
    }

    public GroupView getGroup(UUID owner, UUID group) {
        ownGroup(owner, group);
        return group(owner, group);
    }

    private void replaceMembers(UUID owner, UUID group, List<UUID> members) {
        jdbc.update("delete from friend_group_members where group_id=?", group);
        if (members == null) return;
        for (UUID member : members.stream().distinct().toList()) {
            if (areFriends(owner, member) && !isBlocked(owner, member) && !isBlocked(member, owner)) {
                jdbc.update("insert into friend_group_members(group_id,user_id) values (?,?) on conflict do nothing", group, member);
            }
        }
        jdbc.update("update friend_groups set updated_at=now() where id=?", group);
    }

    private GroupView group(UUID owner, UUID id) {
        String name = jdbc.queryForObject("select name from friend_groups where id=?", String.class, id);
        List<UUID> members = jdbc.query("""
            select user_id from friend_group_members where group_id=? order by created_at
            """, (rs, n) -> rs.getObject("user_id", UUID.class), id);
        return new GroupView(id, name, members);
    }

    private void ownGroup(UUID owner, UUID group) {
        try {
            jdbc.queryForObject("select id from friend_groups where id=? and owner_id=?", UUID.class, group, owner);
        } catch (EmptyResultDataAccessException e) {
            throw new org.springframework.security.access.AccessDeniedException("Group is not owned by this account");
        }
    }

    private static void validateGroupName(String name) {
        if (name == null || name.isBlank()) {
            throw new ApiFailure(HttpStatus.BAD_REQUEST, "GROUP_NAME_REQUIRED", "Enter a group name.");
        }
    }

    private static PersonView person(java.sql.ResultSet rs) throws java.sql.SQLException {
        return new PersonView(rs.getObject("id", UUID.class), rs.getString("username"),
            rs.getString("display_name"), null);
    }
}
