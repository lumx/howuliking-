package app.howuliking.people;

import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.time.OffsetDateTime;
import java.util.*;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.dao.EmptyResultDataAccessException;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import app.howuliking.ApiFailure;
import app.howuliking.AccountActionBudget;
import app.howuliking.RelationshipLocks;

@Service
class FriendLinks {
    private final JdbcTemplate jdbc;
    private final RelationshipLocks locks;
    private final Friendships friendships;
    private final AccountActionBudget actionBudget;
    private final boolean measure;

    FriendLinks(JdbcTemplate jdbc,
            RelationshipLocks locks,
            Friendships friendships,
            AccountActionBudget actionBudget,
            @Value("${rating.product-analytics.enabled:false}") boolean measure) {
        this.jdbc = jdbc;
        this.locks = locks;
        this.friendships = friendships;
        this.actionBudget = actionBudget;
        this.measure = measure;
    }

    private final SecureRandom random = new SecureRandom();
    @Transactional
    public FriendLinkView createFriendLink(UUID creator) {
        if (locks.lockActiveAccounts(List.of(creator)).isEmpty()) throw Friendships.unavailablePerson();
        friendships.requireCompleteProfile(creator);
        byte[] bytes = new byte[32];
        random.nextBytes(bytes);
        String token = Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
        var expiry = jdbc.queryForObject("""
                insert into friend_links(token_hash, creator_id, expires_at) values (?, ?, now() + interval '7 days')
                returning expires_at
                """, OffsetDateTime.class, hash(token), creator);
        actionBudget.consume(creator, AccountActionBudget.Action.FRIEND_LINKS, 1);
        return new FriendLinkView(token, expiry);
    }

    public FriendLinkInfo friendLink(UUID viewer, String token) {
        if (token == null || token.length() != 43) throw unavailableLink();
        try {
            return jdbc.queryForObject("""
                select a.id,a.username,a.display_name,l.accepted_by is not null as accepted
                from friend_links l join active_profiles a on a.id=l.creator_id
                where l.token_hash=? and l.expires_at > clock_timestamp() and same_account_group(?, a.id)
                  and (l.accepted_by is null or l.creator_id = ? or (l.accepted_by = ? and exists (
                    select 1 from friendships f where f.user_id = l.creator_id and f.friend_id = l.accepted_by)))
                  and not exists (select 1 from blocks b
                    where (b.blocker_id = a.id and b.blocked_id = ?)
                       or (b.blocker_id = ? and b.blocked_id = a.id))
                """, (rs, n) -> new FriendLinkInfo(new PersonView(
                    rs.getObject("id", UUID.class), rs.getString("username"),
                    rs.getString("display_name")), rs.getBoolean("accepted")),
                    hash(token), viewer, viewer, viewer, viewer, viewer);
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
        friendships.requireCompleteProfile(recipient);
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
        friendships.addFriendship(creator, recipient);
        jdbc.update("""
            update friend_requests set status='ACCEPTED', responded_at=coalesce(responded_at, now())
            where status='PENDING' and ((sender_id=? and recipient_id=?) or (sender_id=? and recipient_id=?))
            """, creator, recipient, recipient, creator);
        return friendLink(recipient, token);
    }

    private static ApiFailure unavailableLink() {
        return new ApiFailure(HttpStatus.NOT_FOUND, "LINK_UNAVAILABLE", "This friend link has expired or is unavailable.");
    }

    private static String hash(String token) {
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256").digest(token.getBytes(java.nio.charset.StandardCharsets.UTF_8));
            return java.util.HexFormat.of().formatHex(digest);
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }
}
