package app.howuliking;

import org.springframework.boot.autoconfigure.ImportAutoConfiguration;
import org.springframework.boot.flyway.autoconfigure.FlywayAutoConfiguration;
import org.springframework.boot.jdbc.autoconfigure.DataSourceAutoConfiguration;
import org.springframework.boot.jdbc.autoconfigure.DataSourceTransactionManagerAutoConfiguration;
import org.springframework.boot.jdbc.autoconfigure.JdbcClientAutoConfiguration;
import org.springframework.boot.jdbc.autoconfigure.JdbcTemplateAutoConfiguration;
import org.springframework.boot.transaction.autoconfigure.TransactionAutoConfiguration;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.jdbc.Sql;

/** No web or scheduled work. Keep real Flyway, transaction proxies and independent commits. */
@ImportAutoConfiguration({DataSourceAutoConfiguration.class, DataSourceTransactionManagerAutoConfiguration.class,
        JdbcTemplateAutoConfiguration.class, JdbcClientAutoConfiguration.class, TransactionAutoConfiguration.class,
        FlywayAutoConfiguration.class})
@SpringBootTest(classes = {PostgresTestConfiguration.class, DatabaseReadiness.class,
        AccountActionBudget.class, GdprSupportCases.class},
        webEnvironment = SpringBootTest.WebEnvironment.NONE, properties = {
        "logging.file.name=",
        "rating.action-budgets.window=PT1H",
        "rating.action-budgets.friend-links=2"
})
@ActiveProfiles("local")
@Sql(statements = "truncate accounts cascade", executionPhase = Sql.ExecutionPhase.AFTER_TEST_CLASS)
abstract class JdbcServiceFixture {}
