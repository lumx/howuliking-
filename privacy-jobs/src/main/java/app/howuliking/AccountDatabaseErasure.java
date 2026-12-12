package app.howuliking;

import java.util.UUID;

import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.jdbc.support.SqlArrayValue;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

@Component
class AccountDatabaseErasure {
    private final JdbcClient jdbc;

    AccountDatabaseErasure(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    @Transactional(timeout = 45)
    public boolean erase(UUID account, UUID claim) {
        if (jdbc.sql("""
                select account_id from account_deletions where account_id=:account
                    and database_pending and cleanup_claim=:claim and database_after>now()
                for update
                """).param("account", account).param("claim", claim).query(UUID.class).optional().isEmpty()) {
            return false;
        }
        var affected = jdbc.sql("""
                with locked as materialized (
                    select r.id, r.owner_id from rounds r join (
                        select id as round_id from rounds where owner_id = :account
                        union
                        select round_id from round_recipients where user_id = :account
                        union
                        select round_id from ballots where voter_id = :account
                    ) affected on affected.round_id = r.id
                    order by r.id for update of r
                )
                select id from locked where owner_id <> :account
                """).param("account", account).query(UUID.class).list().toArray(UUID[]::new);
        update("delete from activity_items where user_id = :account", account);
        update("""
                delete from activity_items a using rounds r
                where r.owner_id = :account and a.entity_id = r.id
                    and a.kind in ('ROUND_INVITE', 'FIRST_BALLOT', 'ALL_VOTES_IN', 'ROUND_CLOSED', 'ROUND_SENT', 'ROUND_REMINDER')
                """, account);
        update("""
                delete from activity_items a using friend_requests f
                where (f.sender_id = :account or f.recipient_id = :account) and a.entity_id = f.id
                    and a.kind in ('FRIEND_REQUEST', 'FRIEND_ACCEPTED')
                """, account);
        update("delete from rounds where owner_id = :account", account);
        update("delete from ballots where voter_id = :account", account);
        update("delete from round_recipients where user_id = :account", account);
        if (affected.length > 0) {
            jdbc.sql("select 1 from refresh_round_summaries(:rounds::uuid[])")
                    .param("rounds", new SqlArrayValue("uuid", affected)).query(Integer.class).single();
        }
        update("delete from friend_group_members where user_id = :account", account);
        update("delete from friend_groups where owner_id = :account", account);
        update("delete from friendships where user_id = :account or friend_id = :account", account);
        update("delete from friend_requests where sender_id = :account or recipient_id = :account", account);
        update("delete from friend_links where creator_id = :account or accepted_by = :account", account);
        update("delete from blocks where blocker_id = :account or blocked_id = :account", account);
        // Counter triggers and source-link cleanup also write editions owned by other people.
        // Match template deletion and consent withdrawal: editions first, in UUID order.
        jdbc.sql("""
                with owned as materialized (select id from templates where owner_id=:account),
                targets as (
                    select id from owned
                    union all select t.id from templates t join owned on owned.id=t.source_id
                    union all select template_id from template_ratings where account_id=:account
                    union all select template_id from template_favourites where account_id=:account
                    union all select c.template_id from template_use_contributions c join product_consent p using(audience_id)
                        where p.account_id=:account
                )
                select count(*) from (select t.id from templates t where t.id in (select id from targets)
                    order by t.id for no key update of t) locked
                """).param("account", account).query(Long.class).single();
        update("delete from template_ratings where account_id=:account", account);
        update("delete from template_favourites where account_id=:account", account);
        update("delete from template_saves where account_id=:account", account);
        update("delete from templates where owner_id = :account", account);
        update("delete from product_consent where account_id = :account", account);
        update("delete from mobile_diagnostics_consent where account_id = :account", account);
        update("delete from notification_preferences where user_id = :account", account);
        update("delete from account_action_budgets where account_id = :account", account);
        update("delete from media_upload_buckets where id = :account", account);
        update("delete from creator_warnings where owner_id=:account", account);
        update("delete from review_batches where reviewer=:account", account);
        update("update review_events set reviewer=null where reviewer=:account", account);
        update("delete from moderation_reviews where owner_id=:account", account);
        update("update moderation_reviews set reviewer_id=null where reviewer_id=:account", account);
        update("update moderation_appeal_access set reviewer_id=null where reviewer_id=:account", account);
        update("update reports set reporter_id = null, submission_key = null where reporter_id = :account", account);
        update("update report_review_access set moderator_id = null where moderator_id = :account", account);
        update("update moderation_text_rule_revisions set created_by = null where created_by = :account", account);
        update("update reports set resolved_by = null where resolved_by = :account", account);
        jdbc.sql("""
                update account_deletions set database_pending=false, cleanup_claim=null, next_attempt_at=now()
                where account_id=:account
                """).param("account", account).update();
        return true;
    }

    private int update(String sql, UUID account) {
        return jdbc.sql(sql).param("account", account).update();
    }
}
