package app.howuliking.people;

import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.OffsetDateTime;
import java.util.*;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.dao.EmptyResultDataAccessException;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.support.SqlArrayValue;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import app.howuliking.ApiFailure;
import app.howuliking.AccountActionBudget;
import app.howuliking.DirectoryPage;
import app.howuliking.generated.model.FriendRequest;
import app.howuliking.generated.model.GroupChanges;
import app.howuliking.generated.model.GroupSummary;
import app.howuliking.generated.model.Person;
import app.howuliking.generated.model.PersonLookup;
import app.howuliking.RelationshipLocks;
import app.howuliking.WriteReplay;
import app.howuliking.activity.ActivityWriter;
import app.howuliking.rounds.RoundSummaries;

@Service
public class PeopleService {
    private static final String GROUP_VIEW = """
            select g.id, g.name, array(
                select m.user_id from friend_group_members m
                where m.group_id = g.id order by m.created_at, m.user_id
            ) as members
            from friend_groups g
            """;

    private final JdbcTemplate jdbc;
    private final ActivityWriter activity;
    private final RoundSummaries summaries;
    private final WriteReplay replay;
    private final RelationshipLocks locks;
    private final AccountActionBudget actionBudget;
    private final boolean measure;
    private final SecureRandom random = new SecureRandom();

    public PeopleService(JdbcTemplate jdbc, ActivityWriter activity, RoundSummaries summaries, WriteReplay replay,
            RelationshipLocks locks, AccountActionBudget actionBudget,
            @Value("${rating.product-analytics.enabled:false}") boolean measure) {
        this.measure = measure;
        this.jdbc = jdbc;
        this.activity = activity;
        this.summaries = summaries;
        this.replay = replay;
        this.locks = locks;
        this.actionBudget = actionBudget;
    }

    public Optional<PersonLookup> lookup(UUID viewer, String username) {
        if (username == null || username.isBlank()) return Optional.empty();
        return jdbc.query("""
            select a.id, a.username, a.display_name, coalesce(received.id, sent.id) as request_id,
                   case when f.user_id is not null then 'FRIENDS'
                        when received.id is not null then 'INCOMING'
                        when sent.id is not null then 'OUTGOING'
                        else 'NONE' end as relationship
            from active_profiles a cross join (select ?::uuid as id) viewer
            left join friendships f on f.user_id = viewer.id and f.friend_id = a.id
            left join friend_requests received on received.sender_id = a.id
                and received.recipient_id = viewer.id and received.status = 'PENDING'
            left join friend_requests sent on sent.sender_id = viewer.id
                and sent.recipient_id = a.id and sent.status = 'PENDING'
            where lower(a.username) = lower(?) and a.id <> viewer.id
              and not exists (select 1 from blocks b
                  where (b.blocker_id = viewer.id and b.blocked_id = a.id)
                     or (b.blocker_id = a.id and b.blocked_id = viewer.id))
            """, (rs, n) -> new PersonLookup(rs.getObject("id", UUID.class), rs.getString("display_name"),
                rs.getString("username"), PersonLookup.RelationshipEnum.fromValue(rs.getString("relationship")))
                .pendingRequestId(rs.getObject("request_id", UUID.class)), viewer, username.trim()).stream().findFirst();
    }

    public List<PersonView> friends(UUID user) {
        return jdbc.query("""
            select a.id, a.username, a.display_name, m.id as avatar_id
            from friendships f join active_profiles a on a.id = f.friend_id
            left join media_assets m on m.id = a.avatar_id and m.owner_id = a.id
                and m.kind = 'AVATAR' and m.ready
            where f.user_id = ?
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
              join active_profiles s on s.id = r.sender_id
              join active_profiles t on t.id = r.recipient_id
            where (r.sender_id = ? or r.recipient_id = ?)
              and r.status = 'PENDING'
              and not exists (select 1 from blocks b where
                  (b.blocker_id = r.sender_id and b.blocked_id = r.recipient_id)
                  or (b.blocker_id = r.recipient_id and b.blocked_id = r.sender_id))
            order by r.created_at desc
            """, (rs, n) -> new FriendRequestView(
                rs.getObject("id", UUID.class),
                new PersonView(rs.getObject("sender_id", UUID.class), rs.getString("sender_username"),
                    rs.getString("sender_name"), null),
                new PersonView(rs.getObject("recipient_id", UUID.class), rs.getString("recipient_username"),
                    rs.getString("recipient_name"), null),
                rs.getString("status"), rs.getObject("created_at", OffsetDateTime.class)), user, user);
    }

    public DirectoryPage<Person> friendsPage(UUID owner, String q, String cursor, UUID groupId, boolean membersOnly) {
        String query = """
                select a.id, a.username, a.display_name, media.id as avatar_id, lower(coalesce(a.display_name, a.username)) page_key,
                    exists (select 1 from friend_group_members m where m.group_id = :group and m.user_id = a.id) member
                from friendships f join active_profiles a on a.id = f.friend_id
                left join media_assets media on media.id = a.avatar_id and media.owner_id = a.id and media.kind = 'AVATAR' and media.ready
                where f.user_id = :owner
                    and (cast(:group as uuid) is null or exists (select 1 from friend_groups g where g.id = :group and g.owner_id = :owner))
                    and (not :membersOnly or exists (
                        select 1 from friend_group_members m where m.group_id = :group and m.user_id = a.id))
                    and not exists (select 1 from blocks b where (b.blocker_id, b.blocked_id) in ((:owner, a.id), (a.id, :owner)))
                    and strpos(lower(concat_ws(' ', a.display_name, a.username)), lower(:q)) > 0
                """;
        var params = new HashMap<String, Object>(Map.of("owner", owner, "q", DirectoryPage.search(q), "membersOnly", membersOnly));
        params.put("group", groupId);
        return DirectoryPage.read(jdbc, query, params, cursor, false, (row, index) ->
                new Person(row.getObject("id", UUID.class), row.getString("display_name"), row.getString("username"))
                    .avatarId(row.getObject("avatar_id", UUID.class)).groupMember(row.getBoolean("member")));
    }

    public DirectoryPage<FriendRequest> requestsPage(UUID owner, String q, String cursor, UUID requestId) {
        String query = """
                select r.id, r.created_at page_key, s.id sender, s.display_name sender_name, s.username sender_username,
                    t.id recipient, t.display_name recipient_name, t.username recipient_username
                from friend_requests r join active_profiles s on s.id = r.sender_id join active_profiles t on t.id = r.recipient_id
                where :owner in (s.id,t.id) and r.status = 'PENDING'
                    and (cast(:requestId as uuid) is null or r.id = :requestId)
                    and not exists (select 1 from blocks b where (b.blocker_id, b.blocked_id) in ((s.id,t.id),(t.id,s.id)))
                    and strpos(lower(case when s.id = :owner then concat_ws(' ',t.display_name,t.username)
                        else concat_ws(' ',s.display_name,s.username) end), lower(:q)) > 0
                """;
        var params = new HashMap<String, Object>(Map.of("owner", owner, "q", DirectoryPage.search(q)));
        params.put("requestId", requestId);
        return DirectoryPage.read(jdbc, query, params, cursor, true,
                (rs, n) -> new FriendRequest(rs.getObject("id", UUID.class),
                        new Person(rs.getObject("sender", UUID.class), rs.getString("sender_name"), rs.getString("sender_username")),
                        new Person(rs.getObject("recipient", UUID.class), rs.getString("recipient_name"), rs.getString("recipient_username")),
                        FriendRequest.StateEnum.PENDING, rs.getObject("page_key", OffsetDateTime.class)));
    }

    public DirectoryPage<Person> blocksPage(UUID owner, String q, String cursor) {
        return DirectoryPage.read(jdbc, """
                select a.id, a.display_name, a.username, b.created_at page_key
                from blocks b join active_profiles a on a.id=b.blocked_id
                where b.blocker_id=:owner
                    and strpos(lower(concat_ws(' ', a.display_name, a.username)), lower(:q)) > 0
                """, Map.of("owner", owner, "q", DirectoryPage.search(q)), cursor, true,
                (rs, n) -> new Person(rs.getObject("id", UUID.class), rs.getString("display_name"), rs.getString("username")));
    }

    public DirectoryPage<GroupSummary> groupsPage(UUID owner, String q, String cursor) {
        return DirectoryPage.read(jdbc, """
                select g.id, g.name, lower(g.name) page_key, (select count(*) from friend_group_members m
                    join accounts a on a.id=m.user_id and a.deleted_at is null and a.suspended_at is null
                    where m.group_id=g.id) member_count
                from friend_groups g where g.owner_id=:owner and strpos(lower(g.name), lower(:q)) > 0
                """, Map.of("owner", owner, "q", DirectoryPage.search(q)), cursor, false,
                (rs, n) -> new GroupSummary(rs.getObject("id", UUID.class), rs.getString("name"), rs.getInt("member_count")));
    }

    @Transactional
    public void editMembers(UUID owner, UUID group, GroupChanges changes) {
        validateGroupName(changes.getName());
        GroupRequest.validateMembers(changes.getAdd());
        GroupRequest.validateMembers(changes.getRemove());
        var adding = lockGroupMembers(owner, changes.getAdd());
        lockGroup(owner, group);
        jdbc.update("update friend_groups set name=?, updated_at=now() where id=?", changes.getName().strip(), group);
        jdbc.update("delete from friend_group_members where group_id=? and user_id=any(?)", group,
                new SqlArrayValue("uuid", changes.getRemove().toArray()));
        insertMembers(owner, group, adding);
    }

    /** Returns a request by id for the request participants, including completed requests. */
    public FriendRequestView findRequest(UUID viewer, UUID requestId) {
        try {
            return jdbc.queryForObject("""
                select r.id, r.status, r.created_at,
                  s.id sender_id, s.username sender_username, s.display_name sender_name,
                  t.id recipient_id, t.username recipient_username, t.display_name recipient_name
                from friend_requests r
                  join active_profiles s on s.id = r.sender_id
                  join active_profiles t on t.id = r.recipient_id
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
        lockAvailablePair(sender, recipient);
        requireCompleteProfile(sender);
        requireAvailableProfile(recipient);
        if (isBlocked(sender, recipient) || isBlocked(recipient, sender)) {
            throw new ApiFailure(HttpStatus.NOT_FOUND, "PERSON_UNAVAILABLE", "This person is unavailable.");
        }
        if (areFriends(sender, recipient)) {
            throw new ApiFailure(HttpStatus.CONFLICT, "ALREADY_FRIENDS", "You are already friends.");
        }
        var crossed = jdbc.query("""
                select id, sender_id
                from friend_requests
                where status = 'PENDING'
                  and ((sender_id = ? and recipient_id = ?)
                    or (sender_id = ? and recipient_id = ?))
                order by id
                for update
                """, (rs, n) -> new PendingRequest(rs.getObject("id", UUID.class),
                        rs.getObject("sender_id", UUID.class)), sender, recipient, recipient, sender);
        UUID reverse = crossed.stream().filter(value -> value.sender().equals(recipient))
                .findFirst().map(PendingRequest::id).orElse(null);
        if (reverse != null) {
            crossed.forEach(value -> jdbc.update(
                    "update friend_requests set status='ACCEPTED', responded_at=now() where id=?", value.id()));
            jdbc.update("insert into friendships(user_id, friend_id) values (?, ?), (?, ?) on conflict do nothing",
                    sender, recipient, recipient, sender);
            crossed.forEach(value -> activity.add(value.sender(), "FRIEND_ACCEPTED", value.id()));
            return findRequest(sender, reverse);
        }
        try {
            UUID id = jdbc.queryForObject("""
                insert into friend_requests(sender_id, recipient_id)
                values (?, ?) returning id
                """, UUID.class, sender, recipient);
            actionBudget.consume(sender, AccountActionBudget.Action.FRIEND_REQUESTS, 1);
            activity.add(recipient, "FRIEND_REQUEST", id);
            return findRequest(sender, id);
        } catch (org.springframework.dao.DuplicateKeyException e) {
            throw new ApiFailure(HttpStatus.CONFLICT, "REQUEST_PENDING", "A friend request is already pending.");
        }
    }

    @Transactional
    public FriendRequestView decide(UUID actor, UUID requestId, String decision) {
        String normalized = decision == null ? "" : decision.trim().toUpperCase(Locale.ROOT);
        if (!Set.of("ACCEPT", "DECLINE", "DECLINE_AND_BLOCK", "CANCEL").contains(normalized)) {
            throw new ApiFailure(HttpStatus.BAD_REQUEST, "INVALID_DECISION", "Choose a valid friend request action.");
        }
        Map<String, Object> participants;
        try {
            participants = jdbc.queryForMap("""
                select sender_id, recipient_id from friend_requests
                where id = ? and (sender_id = ? or recipient_id = ?)
                  and exists (select 1 from active_profiles where id = sender_id)
                  and exists (select 1 from active_profiles where id = recipient_id)
                """, requestId, actor, actor);
        } catch (EmptyResultDataAccessException e) {
            throw new ApiFailure(HttpStatus.NOT_FOUND, "REQUEST_UNAVAILABLE", "This friend request is unavailable.");
        }
        UUID participantA = (UUID) participants.get("sender_id");
        UUID participantB = (UUID) participants.get("recipient_id");
        lockAvailablePair(participantA, participantB);
        if ("DECLINE_AND_BLOCK".equals(normalized)) {
            Map<String, Object> pending;
            try {
                pending = jdbc.queryForMap("""
                    select sender_id, recipient_id from friend_requests
                    where id = ? and status = 'PENDING' and (sender_id = ? or recipient_id = ?)
                    """, requestId, actor, actor);
            } catch (EmptyResultDataAccessException e) {
                throw new ApiFailure(HttpStatus.NOT_FOUND, "REQUEST_UNAVAILABLE", "This friend request is unavailable.");
            }
            UUID pendingRecipient = (UUID) pending.get("recipient_id");
            UUID pendingSender = (UUID) pending.get("sender_id");
            if (!actor.equals(pendingRecipient)) {
                throw new org.springframework.security.access.AccessDeniedException("Only the recipient can decide");
            }
            // block() takes the round locks before request rows. Keeping this
            // branch out of the generic request-row lock path avoids the
            // account-deletion order (rounds, then requests) deadlock.
            block(actor, pendingSender, requestId);
            jdbc.update("update friend_requests set status='BLOCKED', responded_at=now() where id=?", requestId);
            return findRequest(actor, requestId);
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
            return findRequest(actor, requestId);
        }
        if (!actor.equals(recipient)) throw new org.springframework.security.access.AccessDeniedException("Only the recipient can decide");
        if ("ACCEPT".equals(normalized)) {
            if (isBlocked(sender, recipient) || isBlocked(recipient, sender)) {
                throw new ApiFailure(HttpStatus.NOT_FOUND, "PERSON_UNAVAILABLE", "This person is unavailable.");
            }
            List<PendingRequest> pending = jdbc.query("""
                select id, sender_id from friend_requests
                where status='PENDING'
                  and ((sender_id=? and recipient_id=?) or (sender_id=? and recipient_id=?))
                order by id for update
                """, (rs, n) -> new PendingRequest(rs.getObject("id", UUID.class),
                        rs.getObject("sender_id", UUID.class)), sender, recipient, recipient, sender);
            pending.forEach(value -> jdbc.update(
                    "update friend_requests set status='ACCEPTED', responded_at=now() where id=?", value.id()));
            jdbc.update("insert into friendships(user_id, friend_id) values (?, ?), (?, ?) on conflict do nothing",
                sender, recipient, recipient, sender);
            pending.forEach(value -> activity.add(value.sender(), "FRIEND_ACCEPTED", value.id()));
        } else {
            jdbc.update("update friend_requests set status='DECLINED', responded_at=now() where id=?", requestId);
        }
        return findRequest(actor, requestId);
    }

    @Transactional
    public void removeFriend(UUID user, UUID friend) {
        locks.lock(user, friend);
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
            from blocks b join active_profiles a on a.id=b.blocked_id
            where b.blocker_id=?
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
        lockAvailablePair(user, blocked);
        // Acquire rounds before contact rows, matching account-deletion cleanup.
        // Every caller takes the pair lock first, so reverse-direction requests
        // cannot interleave partial updates here.
        List<UUID> affectedRounds = jdbc.query("""
            select r.id
            from rounds r join round_recipients rr on rr.round_id = r.id
            where (r.owner_id = ? and rr.user_id = ?)
               or (r.owner_id = ? and rr.user_id = ?)
            order by r.id for update of r
            """, (rs, n) -> rs.getObject("id", UUID.class), user, blocked, blocked, user);
        jdbc.query("""
            select id from friend_requests
            where (sender_id=? and recipient_id=?) or (sender_id=? and recipient_id=?)
            order by id for update
            """, (rs, n) -> rs.getObject("id", UUID.class), user, blocked, blocked, user);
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
        // Round locks above serialize ballot deletion with submissions.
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
        locks.lock(user, blocked);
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
        if (locks.lockActiveAccounts(List.of(creator)).isEmpty()) throw unavailablePerson();
        requireCompleteProfile(creator);
        byte[] bytes = new byte[32];
        random.nextBytes(bytes);
        String token = Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
        jdbc.update("insert into friend_links(token_hash,creator_id,expires_at) values (?,?,now()+interval '7 days')",
            hash(token), creator);
        actionBudget.consume(creator, AccountActionBudget.Action.FRIEND_LINKS, 1);
        return new FriendLinkView(token, baseUrl + "/f/" + token,
            jdbc.queryForObject("select expires_at from friend_links where token_hash=?", OffsetDateTime.class, hash(token)));
    }

    public FriendLinkInfo friendLink(UUID viewer, String token) {
        if (token == null || token.length() != 43) throw unavailableLink();
        try {
            return jdbc.queryForObject("""
                select a.id,a.username,a.display_name,l.expires_at,l.accepted_by
                from friend_links l join active_profiles a on a.id=l.creator_id
                where l.token_hash=? and l.expires_at > clock_timestamp()
                  and (l.accepted_by is null or l.creator_id = ? or (l.accepted_by = ? and exists (
                    select 1 from friendships f where f.user_id = l.creator_id and f.friend_id = l.accepted_by)))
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
        if (token == null || token.length() != 43) throw unavailableLink();
        UUID creator;
        try {
            creator = jdbc.queryForObject("""
                select creator_id from friend_links
                where token_hash=? and expires_at > clock_timestamp()
                """, UUID.class, hash(token));
        } catch (EmptyResultDataAccessException e) {
            throw unavailableLink();
        }
        if (creator.equals(recipient)) {
            throw new ApiFailure(HttpStatus.BAD_REQUEST, "SELF_REQUEST", "Share this link with another person.");
        }
        if (locks.lockActiveAccounts(List.of(creator, recipient)).size() != 2) throw unavailableLink();
        locks.lock(creator, recipient);
        FriendLinkInfo link = friendLink(recipient, token);
        requireCompleteProfile(recipient);
        if (link.accepted()) return link;
        int updated = jdbc.update("""
            update friend_links set accepted_by=?, accepted_at=now(), collection_enabled=?
            where token_hash=? and accepted_by is null and expires_at > clock_timestamp()
            """, recipient, measure, hash(token));
        if (updated == 0) {
            // The link may have been consumed by a concurrent recipient before
            // this transaction acquired the pair lock. Re-read the row under the
            // same lock instead of using the stale pre-lock view.
            FriendLinkInfo replayed = friendLink(recipient, token);
            if (replayed.accepted()) return replayed;
            throw unavailableLink();
        }
        jdbc.update("insert into friendships(user_id,friend_id) values (?,?),(?,?) on conflict do nothing",
            creator, recipient, recipient, creator);
        jdbc.update("""
            update friend_requests set status='ACCEPTED', responded_at=coalesce(responded_at, now())
            where status='PENDING' and ((sender_id=? and recipient_id=?) or (sender_id=? and recipient_id=?))
            """, creator, recipient, recipient, creator);
        return friendLink(recipient, token);
    }

    private static ApiFailure unavailableLink() {
        return new ApiFailure(HttpStatus.NOT_FOUND, "LINK_UNAVAILABLE", "This friend link has expired or is unavailable.");
    }

    private void requireCompleteProfile(UUID user) {
        if (!hasCompleteProfile(user)) {
            throw new ApiFailure(HttpStatus.NOT_FOUND, "PROFILE_REQUIRED", "Finish setting up your profile.");
        }
    }

    private void requireAvailableProfile(UUID user) {
        if (!hasCompleteProfile(user)) {
            throw unavailablePerson();
        }
    }

    private boolean hasCompleteProfile(UUID user) {
        return Boolean.TRUE.equals(jdbc.queryForObject(
                "select exists (select 1 from active_profiles where id=?)", Boolean.class, user));
    }

    private void lockAvailablePair(UUID first, UUID second) {
        if (locks.lockActiveAccounts(List.of(first, second)).size() != 2) throw unavailablePerson();
        locks.lock(first, second);
    }

    private static ApiFailure unavailablePerson() {
        return new ApiFailure(HttpStatus.NOT_FOUND, "PERSON_UNAVAILABLE", "This person is unavailable.");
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
        return jdbc.query(GROUP_VIEW + "where g.owner_id = ? order by lower(g.name), g.id",
                PeopleService::groupView, owner);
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
        replaceMembers(owner, group, lockedMembers);
        return group(owner, group);
    }

    @Transactional
    public GroupView updateGroup(UUID owner, UUID group, GroupRequest request) {
        validateGroupName(request.name());
        var lockedMembers = lockGroupMembers(owner, request.memberIds());
        lockGroup(owner, group);
        jdbc.update("update friend_groups set name=?, updated_at=now() where id=?", request.name().trim(), group);
        replaceMembers(owner, group, lockedMembers);
        return group(owner, group);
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
        if (!active.contains(owner)) throw unavailablePerson();
        var eligible = members.stream().filter(active::contains).distinct().toList();
        locks.lockAll(owner, eligible);
        return eligible;
    }

    private void replaceMembers(UUID owner, UUID group, List<UUID> members) {
        jdbc.update("delete from friend_group_members where group_id = ?", group);
        insertMembers(owner, group, members);
    }

    private void insertMembers(UUID owner, UUID group, List<UUID> members) {
        // Member reads use created_at to preserve the caller's order.
        jdbc.update("""
                insert into friend_group_members (group_id, user_id, created_at)
                select ?, candidate.id, now() + candidate.position * interval '1 microsecond'
                from unnest(?::uuid[]) with ordinality as candidate(id, position)
                where exists (
                    select 1 from friendships f where f.user_id = ? and f.friend_id = candidate.id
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
                    PeopleService::groupView, id, owner);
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

    private static PersonView person(ResultSet rs) throws SQLException {
        return new PersonView(rs.getObject("id", UUID.class), rs.getString("username"),
            rs.getString("display_name"), null);
    }

    private record PendingRequest(UUID id, UUID sender) {}
}
