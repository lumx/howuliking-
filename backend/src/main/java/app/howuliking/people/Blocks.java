package app.howuliking.people;

import java.util.*;

import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import app.howuliking.ApiFailure;
import app.howuliking.RelationshipLocks;
import app.howuliking.rounds.RoundSummaries;

@Service
public class Blocks {
    private final JdbcTemplate jdbc;
    private final RelationshipLocks locks;
    private final Friendships friendships;
    private final RoundSummaries summaries;

    Blocks(JdbcTemplate jdbc,
            RelationshipLocks locks,
            Friendships friendships,
            RoundSummaries summaries) {
        this.jdbc = jdbc;
        this.locks = locks;
        this.friendships = friendships;
        this.summaries = summaries;
    }

    @Transactional
    public void block(UUID user, UUID blocked) {
        if (user.equals(blocked)) {
            throw new ApiFailure(HttpStatus.BAD_REQUEST, "SELF_BLOCK", "Choose another person to block.");
        }
        friendships.lockAvailablePair(user, blocked);
        blockLocked(user, blocked, null);
    }

    void blockLocked(UUID user, UUID blocked, UUID keepRequest) {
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
        friendships.removeFriendLocked(user, blocked);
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
        summaries.refreshAll(affectedRounds.toArray(UUID[]::new));
    }

    @Transactional
    public void unblock(UUID user, UUID blocked) {
        locks.lock(user, blocked);
        jdbc.update("delete from blocks where blocker_id=? and blocked_id=?", user, blocked);
    }
}
