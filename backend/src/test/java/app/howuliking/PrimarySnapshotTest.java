package app.howuliking;

import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.SingleConnectionDataSource;
import org.springframework.transaction.support.TransactionTemplate;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class PrimarySnapshotTest extends ContainerActivityApiFixture {
    @Test
    void isolationEndsWithTheTransactionEvenOnTheSameServerConnection() {
        try (var source = new SingleConnectionDataSource(postgres.getJdbcUrl(), postgres.getUsername(), postgres.getPassword(), true)) {
            var client = JdbcClient.create(source);
            var transaction = new TransactionTemplate(new DataSourceTransactionManager(source));
            assertThatThrownBy(() -> PrimarySnapshot.begin(client)).isInstanceOf(IllegalStateException.class);
            transaction.executeWithoutResult(tx -> {
                PrimarySnapshot.begin(client);
                assertThat(client.sql("show transaction_isolation").query(String.class).single()).isEqualTo("repeatable read");
                assertThat(client.sql("show transaction_read_only").query(String.class).single()).isEqualTo("off");
            });
            transaction.executeWithoutResult(tx ->
                    assertThat(client.sql("show transaction_isolation").query(String.class).single()).isEqualTo("read committed"));
            transaction.setReadOnly(true);
            transaction.executeWithoutResult(tx ->
                    assertThatThrownBy(() -> PrimarySnapshot.begin(client)).isInstanceOf(IllegalStateException.class));
        }
    }
}
