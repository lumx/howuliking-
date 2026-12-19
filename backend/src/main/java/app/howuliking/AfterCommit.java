package app.howuliking;

import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

/** Report committed changes only. Registering outside a transaction is a caller error. */
@FunctionalInterface
public interface AfterCommit extends TransactionSynchronization {
    @Override
    void afterCommit();

    static void register(AfterCommit action) {
        TransactionSynchronizationManager.registerSynchronization(action);
    }
}
