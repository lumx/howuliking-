package app.howuliking;

import java.time.Duration;
import java.time.OffsetDateTime;
import java.util.UUID;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

/**
 * Transaction-local budgets for account actions which can fan out or create
 * moderation/contact work. The table has one row per account, so the counters
 * do not grow with the number of windows or requests.
 */
@Component
public class AccountActionBudget {
    public enum Action {
        FRIEND_REQUESTS("friend_request_count", "FRIEND_REQUEST_RATE_LIMIT", "friend requests"),
        FRIEND_LINKS("friend_link_count", "FRIEND_LINK_RATE_LIMIT", "friend links"),
        ROUND_INVITES("round_invite_count", "ROUND_INVITE_RATE_LIMIT", "round invitations"),
        REPORTS("report_count", "REPORT_RATE_LIMIT", "reports");

        private final String column;
        private final String code;
        private final String label;

        Action(String column, String code, String label) {
            this.column = column;
            this.code = code;
            this.label = label;
        }
    }

    private final JdbcClient jdbc;
    private final Duration window;
    private final int friendRequests;
    private final int friendLinks;
    private final int roundInvites;
    private final int reports;

    public AccountActionBudget(JdbcClient jdbc,
            @Value("${rating.action-budgets.window:PT24H}") Duration window,
            @Value("${rating.action-budgets.friend-requests:20}") int friendRequests,
            @Value("${rating.action-budgets.friend-links:10}") int friendLinks,
            @Value("${rating.action-budgets.round-invites:100}") int roundInvites,
            @Value("${rating.action-budgets.reports:10}") int reports) {
        if (window.isZero() || window.isNegative()) throw new IllegalArgumentException("Action budget window must be positive");
        if (friendRequests <= 0 || friendLinks <= 0 || roundInvites <= 0 || reports <= 0) {
            throw new IllegalArgumentException("Action budget limits must be positive");
        }
        this.jdbc = jdbc;
        this.window = window;
        this.friendRequests = friendRequests;
        this.friendLinks = friendLinks;
        this.roundInvites = roundInvites;
        this.reports = reports;
    }

    /** Consume units after the corresponding insert has produced new work. */
    @Transactional(propagation = Propagation.MANDATORY)
    public void consume(UUID account, Action action, int units) {
        if (units <= 0) return;
        jdbc.sql("""
                insert into account_action_budgets(account_id, window_started_at)
                values (:account, clock_timestamp())
                on conflict (account_id) do nothing
                """).param("account", account).update();

        // Read the clock after acquiring the lock, including any time spent waiting for a competing write.
        BudgetRow row = jdbc.sql("""
                with locked as materialized (
                    select window_started_at, %s as used from account_action_budgets
                    where account_id = :account for update
                )
                select window_started_at, used, clock_timestamp() from locked
                """.formatted(action.column)).param("account", account)
                .query((rs, index) -> new BudgetRow(rs.getObject(1, OffsetDateTime.class), rs.getInt(2),
                        rs.getObject(3, OffsetDateTime.class))).single();
        OffsetDateTime now = row.now();
        OffsetDateTime resetAt = row.windowStarted().plus(window);
        int used = row.used();
        if (!resetAt.isAfter(now)) {
            used = 0;
            jdbc.sql("""
                    update account_action_budgets set window_started_at = clock_timestamp(),
                        friend_request_count = 0, friend_link_count = 0,
                        round_invite_count = 0, report_count = 0
                    """
                    + "where account_id = :account")
                    .param("account", account).update();
            resetAt = now.plus(window);
        }
        int limit = limit(action);
        if (units > limit - used) {
            long retryAfter = Math.max(1, Math.ceilDiv(Math.max(0, Duration.between(now, resetAt).toNanos()),
                    1_000_000_000L));
            HttpHeaders headers = new HttpHeaders();
            headers.set(HttpHeaders.RETRY_AFTER, Long.toString(retryAfter));
            throw new ApiFailure(HttpStatus.TOO_MANY_REQUESTS, action.code,
                    "Please wait before creating more " + action.label + ".", headers);
        }
        jdbc.sql("update account_action_budgets set " + action.column + " = :used where account_id = :account")
                .param("used", used + units).param("account", account).update();
    }

    private int limit(Action action) {
        return switch (action) {
            case FRIEND_REQUESTS -> friendRequests;
            case FRIEND_LINKS -> friendLinks;
            case ROUND_INVITES -> roundInvites;
            case REPORTS -> reports;
        };
    }

    private record BudgetRow(OffsetDateTime windowStarted, int used, OffsetDateTime now) {}
}
