package app.howuliking;

import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.autoconfigure.ImportAutoConfiguration;
import org.springframework.boot.flyway.autoconfigure.FlywayAutoConfiguration;
import org.springframework.boot.jdbc.autoconfigure.DataSourceAutoConfiguration;
import org.springframework.boot.jdbc.autoconfigure.DataSourceTransactionManagerAutoConfiguration;
import org.springframework.boot.jdbc.autoconfigure.JdbcClientAutoConfiguration;
import org.springframework.boot.jdbc.autoconfigure.JdbcTemplateAutoConfiguration;
import org.springframework.boot.transaction.autoconfigure.TransactionAutoConfiguration;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.annotation.DirtiesContext;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.transaction.support.TransactionTemplate;

import static org.assertj.core.api.Assertions.assertThat;

@ImportAutoConfiguration({DataSourceAutoConfiguration.class, DataSourceTransactionManagerAutoConfiguration.class,
        JdbcTemplateAutoConfiguration.class, JdbcClientAutoConfiguration.class, TransactionAutoConfiguration.class,
        FlywayAutoConfiguration.class})
@DirtiesContext(classMode = DirtiesContext.ClassMode.AFTER_CLASS)
@SpringBootTest(classes = {PostgresTestConfiguration.class, AccountActionBudget.class},
        webEnvironment = SpringBootTest.WebEnvironment.NONE, properties = {
        "logging.file.name=",
        "rating.action-budgets.window=PT1H",
        "rating.action-budgets.friend-links=2"
})
@ActiveProfiles("local")
class AccountActionBudgetTest {
    @Autowired AccountActionBudget budget;
    @Autowired JdbcClient jdbc;
    @Autowired TransactionTemplate transactions;

    @Test
    void concurrentNewWorkIsCappedAndReturnsRetryAfter() throws Exception {
        UUID account = account("budget");
        var start = new CountDownLatch(1);
        List<Future<Boolean>> results = new ArrayList<>();
        try (var executor = Executors.newVirtualThreadPerTaskExecutor()) {
            for (int i = 0; i < 4; i++) {
                results.add(executor.submit(() -> {
                    assertThat(start.await(5, TimeUnit.SECONDS)).isTrue();
                    try {
                        transactions.executeWithoutResult(status ->
                                budget.consume(account, AccountActionBudget.Action.FRIEND_LINKS, 1));
                        return true;
                    } catch (ApiFailure failure) {
                        assertThat(failure.code()).isEqualTo("FRIEND_LINK_RATE_LIMIT");
                        assertThat(failure.headers().getFirst("Retry-After")).matches("[1-9][0-9]*");
                        return false;
                    }
                }));
            }
            start.countDown();
            assertThat(results.stream().map(this::result).filter(Boolean::booleanValue).count()).isEqualTo(2);
        }
        assertThat(jdbc.sql("select friend_link_count from account_action_budgets where account_id=:account")
                .param("account", account).query(Integer.class).single()).isEqualTo(2);
    }

    @Test
    void expiredWindowResetsAllCountersInTheSingleBoundedRow() {
        UUID account = account("budget-reset");
        transactions.executeWithoutResult(status -> budget.consume(account, AccountActionBudget.Action.FRIEND_LINKS, 1));
        jdbc.sql("""
                update account_action_budgets set window_started_at = clock_timestamp() - interval '2 hours',
                    report_count = 1 where account_id = :account
                """).param("account", account).update();

        transactions.executeWithoutResult(status -> budget.consume(account, AccountActionBudget.Action.FRIEND_LINKS, 1));

        var counts = jdbc.sql("select friend_link_count, report_count from account_action_budgets where account_id=:account")
                .param("account", account).query((row, index) -> List.of(row.getInt(1), row.getInt(2))).single();
        assertThat(counts).containsExactly(1, 0);
    }

    private boolean result(Future<Boolean> future) {
        try {
            return future.get(10, TimeUnit.SECONDS);
        } catch (Exception failure) {
            throw new AssertionError(failure);
        }
    }

    private UUID account(String username) {
        UUID id = UUID.randomUUID();
        jdbc.sql("insert into accounts(id, auth_subject, username, display_name) values (:id, :subject, :username, :name)")
                .param("id", id).param("subject", id.toString()).param("username", id.toString().substring(0, 8))
                .param("name", username).update();
        return id;
    }
}
