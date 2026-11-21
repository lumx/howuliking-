package app.howuliking;

import java.util.UUID;

import app.howuliking.accounts.AccountService;
import app.howuliking.accounts.CurrentUser;
import app.howuliking.generated.api.DiagnosticsApi;
import app.howuliking.generated.model.DiagnosticsConsent;
import app.howuliking.generated.model.MobileDiagnosticBatch;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.security.core.context.SecurityContextHolder;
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
        return ResponseEntity.ok(new DiagnosticsConsent(enabled(account(), false), NOTICE_VERSION));
    }

    @Override
    @Transactional
    public ResponseEntity<Void> setDiagnosticsConsent(DiagnosticsConsent consent) {
        UUID account = account();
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
        UUID account = account();
        lockActiveAccount(account);
        if (!enabled(account, true)) throw disabled();
        if (batch.getEvents().stream().anyMatch(java.util.Objects::isNull)) {
            throw new ApiFailure(HttpStatus.BAD_REQUEST, "INVALID_INPUT", "Check the diagnostic events.");
        }
        if (jdbc.sql("select id from mobile_diagnostics_batches where account_id = :account and id = :id")
                .param("account", account).param("id", batch.getId()).query(UUID.class).optional().isPresent()) {
            return ResponseEntity.noContent().build();
        }
        int recent = jdbc.sql("""
                select count(*) from mobile_diagnostics_batches
                where account_id = :account and received_at > now() - interval '24 hours'
                """).param("account", account).query(Integer.class).single();
        if (recent >= 5) {
            throw new ApiFailure(HttpStatus.TOO_MANY_REQUESTS, "DIAGNOSTICS_LIMIT", "Diagnostics limit reached.");
        }
        jdbc.sql("""
                insert into mobile_diagnostics_batches(account_id, id, events)
                values (:account, :id, cast(:events as jsonb))
                """).param("account", account).param("id", batch.getId())
                .param("events", json.writeValueAsString(batch.getEvents())).update();
        return ResponseEntity.noContent().build();
    }

    @Scheduled(fixedDelay = 600_000, initialDelay = 600_000)
    void purgeExpired() {
        jdbc.sql("""
                with expired as (
                    select account_id, id from mobile_diagnostics_batches
                    where received_at <= now() - interval '14 days'
                    order by received_at limit 1000 for update skip locked
                )
                delete from mobile_diagnostics_batches b using expired
                where b.account_id = expired.account_id and b.id = expired.id
                """).update();
    }

    private boolean enabled(UUID account, boolean lock) {
        String query = "select enabled and notice_version = :version from mobile_diagnostics_consent where account_id = :account";
        return jdbc.sql(lock ? query + " for update" : query)
                .param("account", account).param("version", NOTICE_VERSION).query(Boolean.class).optional().orElse(false);
    }

    private UUID account() {
        return CurrentUser.accountId(SecurityContextHolder.getContext().getAuthentication(), accounts);
    }

    private void lockActiveAccount(UUID account) {
        jdbc.sql("select id from accounts where id = :account and deleted_at is null and suspended_at is null for share")
                .param("account", account).query(UUID.class).optional().orElseThrow(MobileDiagnosticsController::disabled);
    }

    private static ApiFailure disabled() {
        return new ApiFailure(HttpStatus.FORBIDDEN, "DIAGNOSTICS_DISABLED", "Diagnostic sharing is off.");
    }
}
