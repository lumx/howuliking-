package app.howuliking.activity;

import java.util.UUID;

import app.howuliking.RequestFailures;
import app.howuliking.CurrentAccount;

import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;

@Service
class ActivityAccess {
    private final JdbcClient jdbc;

    ActivityAccess(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    UUID lockActiveUser() {
        return activeUser(true);
    }

    UUID activeUser() {
        return activeUser(false);
    }

    private UUID activeUser(boolean lock) {
        UUID id = CurrentAccount.id();
        if (jdbc.sql("select id from accounts where id = :id and deleted_at is null and suspended_at is null"
                + (lock ? " for share" : ""))
                .param("id", id).query(UUID.class).optional().isEmpty()) {
            throw RequestFailures.profileRequired();
        }
        return id;
    }

}
