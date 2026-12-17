package app.howuliking;

import java.util.UUID;

import app.howuliking.accounts.AccountService;
import app.howuliking.generated.api.DiagnosticsApi;
import app.howuliking.generated.model.DiagnosticsConsent;
import app.howuliking.generated.model.MobileDiagnosticBatch;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.RestController;
import tools.jackson.databind.ObjectMapper;

@RestController
class MobileDiagnosticsController implements DiagnosticsApi {
    static final int NOTICE_VERSION = 1;

    private final JdbcClient jdbc;
    private final AccountService accounts;
    private final ObjectMapper json;

    MobileDiagnosticsController(JdbcClient jdbc, AccountService accounts, ObjectMapper json) {
        this.jdbc = jdbc;
        this.accounts = accounts;
        this.json = json;
    }

    @Override
    public ResponseEntity<DiagnosticsConsent> getDiagnosticsConsent() {
        return ResponseEntity.ok(new DiagnosticsConsent(enabled(accounts.ensureCurrentAccount(), false), NOTICE_VERSION));
    }

    @Override
    @Transactional
    public ResponseEntity<Void> setDiagnosticsConsent(DiagnosticsConsent consent) {
        UUID account = accounts.ensureCurrentAccount();
        lockActiveAccount(account);
        if (consent.getEnabled() && consent.getNoticeVersion() != NOTICE_VERSION) {
            throw new ApiFailure(HttpStatus.CONFLICT, "DIAGNOSTICS_NOTICE_CHANGED", "Read the current diagnostics notice.");
        }
        jdbc.sql("""
                insert into mobile_diagnostics_consent(account_id, notice_version, enabled)
                values (:account, :version, :enabled)
                on conflict (account_id) do update set notice_version = excluded.notice_version,
                    enabled = excluded.enabled, updated_at = now()
                """).param("account", account).param("version", NOTICE_VERSION).param("enabled", consent.getEnabled()).update();
        if (!consent.getEnabled()) {
            jdbc.sql("delete from mobile_diagnostics_batches where account_id = :account")
                    .param("account", account).update();
        }
        return ResponseEntity.noContent().build();
    }

    @Override
    @Transactional
    public ResponseEntity<Void> submitMobileDiagnostics(MobileDiagnosticBatch batch) {
        UUID account = accounts.ensureCurrentAccount();
        lockActiveAccount(account);
        if (!enabled(account, true)) throw disabled();
        if (batch.getEvents().stream().anyMatch(java.util.Objects::isNull)) {
            throw new ApiFailure(HttpStatus.BAD_REQUEST, "INVALID_INPUT", "Check the diagnostic events.");
        }
        // The consent row serializes this account's submissions and withdrawals. A retry stays
        // successful even after the fifth batch, without changing its original retention deadline.
        boolean accepted = jdbc.sql("""
                with saved as (
                    insert into mobile_diagnostics_batches(account_id, id, events)
                    select :account, :id, cast(:events as jsonb)
                    where not exists (select from mobile_diagnostics_batches
                        where account_id = :account and received_at > now() - interval '24 hours' offset 4)
                    on conflict (account_id, id) do nothing returning id
                )
                select exists(select from saved) or exists(select from mobile_diagnostics_batches
                    where account_id = :account and id = :id)
                """).param("account", account).param("id", batch.getId())
                .param("events", json.writeValueAsString(batch.getEvents())).query(Boolean.class).single();
        if (!accepted) {
            throw new ApiFailure(HttpStatus.TOO_MANY_REQUESTS, "DIAGNOSTICS_LIMIT", "Diagnostics limit reached.");
        }
        return ResponseEntity.noContent().build();
    }

    private boolean enabled(UUID account, boolean lock) {
        String query = "select enabled and notice_version = :version from mobile_diagnostics_consent where account_id = :account";
        return jdbc.sql(lock ? query + " for update" : query)
                .param("account", account).param("version", NOTICE_VERSION).query(Boolean.class).optional().orElse(false);
    }

    private void lockActiveAccount(UUID account) {
        jdbc.sql("select id from accounts where id = :account and deleted_at is null and suspended_at is null for share")
                .param("account", account).query(UUID.class).optional().orElseThrow(MobileDiagnosticsController::disabled);
    }

    private static ApiFailure disabled() {
        return new ApiFailure(HttpStatus.FORBIDDEN, "DIAGNOSTICS_DISABLED", "Diagnostic sharing is off.");
    }
}
