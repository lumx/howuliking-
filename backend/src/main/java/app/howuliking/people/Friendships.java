package app.howuliking.people;

import java.util.*;

import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import app.howuliking.RequestFailures;
import app.howuliking.ApiFailure;
import app.howuliking.RelationshipLocks;

@Service
class Friendships {
    private final JdbcTemplate jdbc;
    private final RelationshipLocks locks;

    Friendships(JdbcTemplate jdbc,
            RelationshipLocks locks) {
        this.jdbc = jdbc;
        this.locks = locks;
    }

    void addFriendship(UUID first, UUID second) {
        jdbc.update("insert into friendships(user_id, friend_id) values (?, ?), (?, ?) on conflict do nothing",
                first, second, second, first);
    }

    @Transactional
    public void removeFriend(UUID user, UUID friend) {
        locks.lock(user, friend);
        removeFriendLocked(user, friend);
    }

    void removeFriendLocked(UUID user, UUID friend) {
        jdbc.update("delete from friendships where (user_id, friend_id) in ((?, ?), (?, ?))",
                user, friend, friend, user);
        jdbc.update("""
            delete from friend_group_members m using friend_groups g
            where m.group_id = g.id
              and ((g.owner_id = ? and m.user_id = ?)
                or (g.owner_id = ? and m.user_id = ?))
            """, user, friend, friend, user);
    }

    void requireCompleteProfile(UUID user) {
        if (!Boolean.TRUE.equals(jdbc.queryForObject(
                "select exists (select 1 from active_profiles where id=?)", Boolean.class, user))) throw RequestFailures.profileRequired();
    }

    void lockAvailablePair(UUID first, UUID second) {
        if (locks.lockActiveAccounts(List.of(first, second)).size() != 2) throw unavailablePerson();
        if (!Boolean.TRUE.equals(jdbc.queryForObject("select same_account_group(?, ?)", Boolean.class, first, second))) {
            throw unavailablePerson();
        }
        locks.lock(first, second);
    }

    static ApiFailure unavailablePerson() {
        return new ApiFailure(HttpStatus.NOT_FOUND, "PERSON_UNAVAILABLE", "This person is unavailable.");
    }
}
