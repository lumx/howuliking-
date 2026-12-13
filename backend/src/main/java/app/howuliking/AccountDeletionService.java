package app.howuliking;

import java.time.Clock;
import java.util.UUID;

import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

@Service
public class AccountDeletionService {
    private final JdbcClient jdbc;
    private final Clock clock;
    private final PrivacyRequests requests;

    AccountDeletionService(JdbcClient jdbc, Clock clock, PrivacyRequests requests) {
        this.jdbc = jdbc;
        this.clock = clock;
        this.requests = requests;
    }

    @Transactional(timeout = 15)
    public void delete(UUID account) {
        if (!CurrentAccount.hasFreshAuthentication(clock.instant())) {
            throw new ApiFailure(HttpStatus.FORBIDDEN, "FRESH_CODE_REQUIRED", "Verify a new email code to delete your account.");
        }
        lockDeletion();
        scheduleDeletion(account, null);
    }

    @Transactional(propagation = Propagation.MANDATORY)
    void scheduleVerifiedDeletion(UUID account, UUID operator) {
        // Support an externally verified Kratos identity that has never used the
        // app. The tombstone supplies the local FK target for the same cleanup
        // and makes retries follow the normal deleted-account path.
        jdbc.sql("""
                insert into accounts(id, auth_subject, display_name)
                select :account, cast(:account as text), ''
                where not exists (select 1 from accounts where id = :account)
                on conflict do nothing
                """).param("account", account).update();
        scheduleDeletion(account, operator);
    }

    void lockDeletion() {
        // Moderator actions can lock the operator and target accounts in opposite orders.
        jdbc.sql("select pg_advisory_xact_lock(81241, 1)").query((row, index) -> true).single();
    }

    private void scheduleDeletion(UUID account, UUID operator) {
        if (update("""
                update accounts set username = null, display_name = null, email = null, avatar_id = null,
                    avatar_url = null, accepted_terms_version = 0, accepted_terms_at = null,
                    deleted_at = now(), updated_at = now()
                where id = :account and deleted_at is null
                """, account) == 0) {
            return;
        }
        requests.revoke(account);
        // Revoke active devices and uploads with the account so in-flight work cannot restart.
        update("delete from push_devices where user_id = :account", account);
        update("""
                update media_uploads set status = 'CANCELLED', claim_id = null, payload = null
                where owner_id = :account and status in ('UPLOADING', 'PROCESSING')
                """, account);
        requests.enqueue(new PrivacyRequests.ErasureRequest(account, operator));
    }

    private int update(String sql, UUID account) {
        return jdbc.sql(sql).param("account", account).update();
    }
}
