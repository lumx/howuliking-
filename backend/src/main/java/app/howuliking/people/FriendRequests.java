package app.howuliking.people;

import java.util.*;

import org.springframework.dao.EmptyResultDataAccessException;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import app.howuliking.RequestFailures;
import app.howuliking.ApiFailure;
import app.howuliking.AccountActionBudget;
import app.howuliking.activity.ActivityWriter;

@Service
class FriendRequests {
    private final JdbcTemplate jdbc;
    private final Friendships friendships;
    private final Blocks blocks;
    private final ActivityWriter activity;
    private final AccountActionBudget actionBudget;

    FriendRequests(JdbcTemplate jdbc,
            Friendships friendships,
            Blocks blocks,
            ActivityWriter activity,
            AccountActionBudget actionBudget) {
        this.jdbc = jdbc;
        this.friendships = friendships;
        this.blocks = blocks;
        this.activity = activity;
        this.actionBudget = actionBudget;
    }

    private FriendRequestView findRequest(UUID viewer, UUID requestId) {
        try {
            return jdbc.queryForObject("select r.status, " + RequestRows.COLUMNS_AND_JOINS + """
                    where r.id = ? and (r.sender_id = ? or r.recipient_id = ?)
                    """, (row, index) -> RequestRows.request(row, RequestState.valueOf(row.getString("status"))),
                    requestId, viewer, viewer);
        } catch (EmptyResultDataAccessException e) {
            throw unavailableRequest();
        }
    }

    @Transactional
    public FriendRequestView request(UUID sender, UUID recipient) {
        if (sender.equals(recipient)) {
            throw new ApiFailure(HttpStatus.BAD_REQUEST, "SELF_REQUEST", "Choose another person to add.");
        }
        friendships.lockAvailablePair(sender, recipient);
        var pair = jdbc.queryForObject("""
                select exists(select from active_profiles where id=p.sender) as sender_ready,
                       exists(select from active_profiles where id=p.recipient) as recipient_ready,
                       exists(select from blocks where (blocker_id, blocked_id) in
                           ((p.sender, p.recipient), (p.recipient, p.sender))) as blocked,
                       exists(select from friendships where user_id=p.sender and friend_id=p.recipient) as friends,
                       (select id from friend_requests where sender_id=p.recipient and recipient_id=p.sender
                           and status='PENDING') as incoming
                from (values (?::uuid, ?::uuid)) p(sender, recipient)
                """, (row, n) -> new PairState(row.getBoolean("sender_ready"), row.getBoolean("recipient_ready"),
                        row.getBoolean("blocked"), row.getBoolean("friends"), row.getObject("incoming", UUID.class)),
                sender, recipient);
        if (!pair.senderReady()) throw RequestFailures.profileRequired();
        if (!pair.recipientReady() || pair.blocked()) throw Friendships.unavailablePerson();
        if (pair.friends()) {
            throw new ApiFailure(HttpStatus.CONFLICT, "ALREADY_FRIENDS", "You are already friends.");
        }
        if (pair.incoming() != null) {
            acceptRequests(sender, recipient, pair.incoming());
            return findRequest(sender, pair.incoming());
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
    public FriendRequestView decide(UUID actor, UUID requestId, FriendAction decision) {
        Objects.requireNonNull(decision);
        Participants pair;
        try {
            pair = jdbc.queryForObject("""
                    select r.sender_id, r.recipient_id from friend_requests r
                    join active_profiles s on s.id = r.sender_id
                    join active_profiles t on t.id = r.recipient_id
                    where r.id = ? and r.status = 'PENDING' and ? in (r.sender_id, r.recipient_id)
                    """, (row, n) -> new Participants(row.getObject(1, UUID.class), row.getObject(2, UUID.class)),
                    requestId, actor);
        } catch (EmptyResultDataAccessException missing) {
            throw unavailableRequest();
        }
        UUID sender = pair.sender();
        UUID recipient = pair.recipient();
        boolean cancel = decision == FriendAction.CANCEL;
        if (!actor.equals(cancel ? sender : recipient)) {
            throw new org.springframework.security.access.AccessDeniedException(
                    cancel ? "Only the sender can cancel" : "Only the recipient can decide");
        }
        friendships.lockAvailablePair(sender, recipient);
        if (decision == FriendAction.ACCEPT) {
            if (Boolean.TRUE.equals(jdbc.queryForObject("""
                    select exists(select from blocks where (blocker_id, blocked_id) in ((?, ?), (?, ?)))
                    """, Boolean.class, sender, recipient, recipient, sender))) throw Friendships.unavailablePerson();
            acceptRequests(sender, recipient, requestId);
        } else {
            boolean block = decision == FriendAction.DECLINE_AND_BLOCK;
            // Lock rounds before request rows, matching account erasure. A stale decision rolls back the block.
            if (block) blocks.blockLocked(recipient, sender, requestId);
            RequestState state = cancel ? RequestState.CANCELLED : block ? RequestState.BLOCKED : RequestState.DECLINED;
            if (jdbc.update("""
                    update friend_requests set status=?, responded_at=now()
                    where id=? and sender_id=? and recipient_id=? and status='PENDING'
                    """, state.name(), requestId, sender, recipient) != 1) throw unavailableRequest();
        }
        return findRequest(actor, requestId);
    }

    // Both paths hold the account and pair locks. Only the exact pending request may establish a friendship.
    private void acceptRequests(UUID first, UUID second, UUID expected) {
        var accepted = jdbc.query("""
                update friend_requests set status='ACCEPTED', responded_at=now()
                where status='PENDING' and (sender_id, recipient_id) in ((?, ?), (?, ?))
                returning sender_id, id
                """, (row, n) -> new ActivityWriter.Target(row.getObject(1, UUID.class), row.getObject(2, UUID.class)),
                first, second, second, first);
        if (accepted.stream().noneMatch(target -> target.entityId().equals(expected))) throw unavailableRequest();
        friendships.addFriendship(first, second);
        activity.addBatch("FRIEND_ACCEPTED", accepted);
    }

    private static ApiFailure unavailableRequest() {
        return new ApiFailure(HttpStatus.NOT_FOUND, "REQUEST_UNAVAILABLE", "This friend request is unavailable.");
    }

    private record Participants(UUID sender, UUID recipient) {}
    private record PairState(boolean senderReady, boolean recipientReady, boolean blocked, boolean friends, UUID incoming) {}
}
