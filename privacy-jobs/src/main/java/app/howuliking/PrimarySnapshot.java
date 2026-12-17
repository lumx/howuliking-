package app.howuliking;

import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.transaction.support.TransactionSynchronizationManager;

/** Start a consistent primary view before the first query of a Spring transaction. */
public final class PrimarySnapshot {
    private PrimarySnapshot() {}

    public static void begin(JdbcClient jdbc) {
        // PgDog can give the next transaction a different server connection. Never set session isolation.
        if (!TransactionSynchronizationManager.isActualTransactionActive()
                || TransactionSynchronizationManager.isCurrentTransactionReadOnly()) {
            throw new IllegalStateException("A primary snapshot requires a read/write transaction");
        }
        jdbc.sql("set transaction isolation level repeatable read, read write").update();
    }
}
