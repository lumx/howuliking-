package app.howuliking;

import java.time.OffsetDateTime;
import java.util.Arrays;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;

import app.howuliking.accounts.AccountService;
import app.howuliking.generated.api.ModerationApi;
import app.howuliking.generated.model.ReportInput;
import app.howuliking.generated.model.QueueReport;
import app.howuliking.generated.model.ReportPage;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotNull;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;

@RestController
class ModerationController implements ModerationApi {
    private final JdbcClient jdbc;
    private final AccountDeletionService deletions;
    private final AccountService accounts;
    private final AccountActionBudget actionBudget;
    private final Set<UUID> moderators;
    private final boolean repeatedReportsOnly;
    private static final String QUEUE_FILTER = """
            r.resolved_at is null and (not :repeatedOnly or (r.created_at > now() - interval '90 days' and exists (
                select 1 from reports other where other.target_type=r.target_type and other.target_id=r.target_id
                    and other.reporter_id <> r.reporter_id and other.created_at > now() - interval '90 days')))
            """;

    ModerationController(JdbcClient jdbc, AccountDeletionService deletions, AccountService accounts,
            AccountActionBudget actionBudget,
            @Value("${rating.moderator-ids}") String moderators,
            @Value("${rating.repeated-reports-only:${rating.moderation-shadow.enabled}}") boolean repeatedReportsOnly) {
        this.repeatedReportsOnly = repeatedReportsOnly;
        this.jdbc = jdbc;
        this.deletions = deletions;
        this.accounts = accounts;
        this.actionBudget = actionBudget;
        this.moderators = Arrays.stream(moderators.split(",")).map(String::strip).filter(id -> !id.isEmpty())
                .map(UUID::fromString).collect(Collectors.toUnmodifiableSet());
    }

    @Override
    @Transactional
    public ResponseEntity<Void> deleteVerifiedAccount(UUID id) {
        UUID moderator = requireModerator();
        deletions.lockDeletion();
        lockActiveModerator(moderator);
        deletions.scheduleVerifiedDeletion(id, moderator);
        return ResponseEntity.noContent().build();
    }

    @Override
    @Transactional
    public ResponseEntity<Void> submitReport(ReportInput input, UUID idempotencyKey) {
        UUID reporter = CurrentAccount.id();
        jdbc.sql("""
                select id from accounts
                where id = :reporter and deleted_at is null and suspended_at is null
                for share
                """).param("reporter", reporter).query(UUID.class).optional()
                .orElseThrow(() -> new ApiFailure(HttpStatus.FORBIDDEN, "REPORTER_UNAVAILABLE",
                        "This account is unavailable."));
        UUID target = input.getTargetId();
        String targetQuery = switch (input.getTargetType()) {
            case ROUND -> """
                    select id from rounds r where r.id = :target and r.status <> 'DELETED'
                        and (r.owner_id = :reporter or exists (select 1 from round_recipients rr
                            where rr.round_id = r.id and rr.user_id = :reporter and rr.status <> 'BLOCKED'
                                and not exists (select 1 from blocks b where
                                    (b.blocker_id = :reporter and b.blocked_id = r.owner_id)
                                    or (b.blocked_id = :reporter and b.blocker_id = r.owner_id))))
                    """;
            case TEMPLATE -> """
                    select t.id from templates t join accounts owner on owner.id = t.owner_id
                    where t.public_token = cast(:target as text) and t.visibility = 'PUBLIC' and t.owner_id <> :reporter
                        and owner.deleted_at is null and owner.suspended_at is null
                        and not exists(select 1 from blocks b where (b.blocker_id=:reporter and b.blocked_id=t.owner_id)
                            or (b.blocked_id=:reporter and b.blocker_id=t.owner_id))
                    """;
            case ACCOUNT -> "select id from accounts where id = :target and deleted_at is null and id <> :reporter";
        };
        String reason = input.getReason().strip();
        if (reason.isEmpty()) {
            throw new ApiFailure(HttpStatus.BAD_REQUEST, "REPORT_REASON_REQUIRED", "Tell us why you’re reporting this.");
        }
        int inserted = jdbc.sql("""
                insert into reports (reporter_id, target_type, target_id, reason, submission_key)
                select a.id, :type, t.id, :reason, :key
                from accounts a cross join (%s) t
                where a.id = :reporter and a.deleted_at is null
                on conflict (reporter_id, submission_key) do nothing
                """.formatted(targetQuery)).param("reporter", reporter).param("target", target)
                .param("type", input.getTargetType().name()).param("reason", reason).param("key", idempotencyKey).update();
        if (inserted == 0) {
            // Resolve the target again under current access. Template links resolve to an internal edition ID.
            boolean matches = jdbc.sql("""
                    select r.target_type = :type and r.target_id = t.id and r.reason = :reason
                    from reports r cross join (%s) t where r.reporter_id = :reporter and r.submission_key = :key
                    """.formatted(targetQuery)).param("reporter", reporter).param("target", target)
                    .param("type", input.getTargetType().name()).param("reason", reason).param("key", idempotencyKey)
                    .query(Boolean.class).optional().orElseThrow(() ->
                            new ApiFailure(HttpStatus.NOT_FOUND, "REPORT_TARGET_UNAVAILABLE", "This item is unavailable."));
            if (!matches) throw new ApiFailure(HttpStatus.CONFLICT, "IDEMPOTENCY_MISMATCH",
                    "This request was already used with different details.");
        }
        actionBudget.consume(reporter, AccountActionBudget.Action.REPORTS, inserted);
        return ResponseEntity.noContent().build();
    }

    @GetMapping("/v1/moderation/reports")
    @Transactional
    List<Report> reports() {
        lockActiveModerator(requireModerator());
        return jdbc.sql("""
                select id, target_type, target_id, reason, created_at
                from reports r where %s order by created_at, id limit 100
                """.formatted(QUEUE_FILTER)).param("repeatedOnly", repeatedReportsOnly).query((row, index) -> new Report(row.getObject(1, UUID.class), row.getString(2),
                        row.getObject(3, UUID.class), row.getString(4), row.getObject(5, OffsetDateTime.class))).list();
    }

    @Override
    @Transactional
    public ResponseEntity<ReportPage> pageReports(String cursor) {
        lockActiveModerator(requireModerator());
        PageAnchor anchor;
        try {
            anchor = cursor == null ? null : PageAnchor.parse(cursor);
        } catch (IllegalArgumentException | java.time.DateTimeException invalid) {
            throw new ApiFailure(HttpStatus.BAD_REQUEST, "INVALID_CURSOR", "Refresh the report queue.");
        }
        var rows = jdbc.sql("""
                select id, target_type, target_id, reason, created_at from reports r where %s
                and (cast(:time as timestamptz) is null or (created_at,id) > (:time,:id))
                order by created_at,id limit :limit
                """.formatted(QUEUE_FILTER)).param("repeatedOnly", repeatedReportsOnly).param("time", anchor == null ? null : anchor.time()).param("id", anchor == null ? null : anchor.id())
                .param("limit", PageSizes.REPORTS + 1)
                .query((row, i) -> new QueueReport(row.getObject(1, UUID.class), row.getString(2),
                        row.getObject(3, UUID.class), row.getString(4), row.getObject(5, OffsetDateTime.class))).list();
        if (rows.size() <= PageSizes.REPORTS) return ResponseEntity.ok(new ReportPage(rows));
        var last = rows.get(PageSizes.REPORTS - 1);
        return ResponseEntity.ok(new ReportPage(rows.subList(0, PageSizes.REPORTS)).nextCursor(new PageAnchor(last.getCreatedAt(), last.getId()).encode()));
    }

    @PatchMapping("/v1/moderation/reports/{id}")
    @Transactional
    public ResponseEntity<Void> resolve(@PathVariable UUID id, @RequestBody @Valid Resolution payload) {
        UUID moderator = requireModerator();
        var target = jdbc.sql("""
                select target_type, target_id
                from reports where id = :id and resolved_at is null
                """).param("id", id)
                .query((row, index) -> new Target(row.getString(1), row.getObject(2, UUID.class))).optional()
                .orElseThrow(() -> new ApiFailure(HttpStatus.NOT_FOUND, "REPORT_UNAVAILABLE", "This report is unavailable."));
        if (payload.action() == Action.REMOVE && "ACCOUNT".equals(target.type())) {
            deletions.lockDeletion();
        }
        lockActiveModerator(moderator);
        if (payload.action() == Action.REMOVE) {
            switch (target.type()) {
                case "ROUND" -> {
                    jdbc.sql("update rounds set status = 'DELETED', updated_at = now() where id = :id")
                            .param("id", target.id()).update();
                    jdbc.sql("delete from activity_items where entity_id = :id and kind in ('ROUND_INVITE', 'FIRST_BALLOT', 'ROUND_CLOSED')")
                            .param("id", target.id()).update();
                }
                case "TEMPLATE" -> jdbc.sql("""
                        update templates set visibility = 'UNPUBLISHED', public_token = null,
                            moderation_removed = true, updated_at = now()
                        where id = :id
                        """)
                        .param("id", target.id()).update();
                case "ACCOUNT" -> {
                    jdbc.sql("update accounts set suspended_at = now() where id = :id").param("id", target.id()).update();
                    jdbc.sql("update rounds set status = 'DELETED', updated_at = now() where owner_id = :id")
                            .param("id", target.id()).update();
                    jdbc.sql("""
                            update templates set visibility = 'UNPUBLISHED', public_token = null,
                                moderation_removed = true, updated_at = now()
                            where id in (select id from templates where owner_id = :id and visibility = 'PUBLIC'
                                order by id for update)
                            """)
                            .param("id", target.id()).update();
                    jdbc.sql("delete from push_devices where user_id = :id").param("id", target.id()).update();
                }
                default -> throw new IllegalStateException("Unsupported report target type");
            }
        }
        if (jdbc.sql("""
                update reports set resolved_at = now(), resolved_by = :moderator, action = :action
                where id = :id and resolved_at is null
                """).param("moderator", moderator).param("action", payload.action().name()).param("id", id).update() == 0) {
            throw new ApiFailure(HttpStatus.NOT_FOUND, "REPORT_UNAVAILABLE", "This report is unavailable.");
        }
        return ResponseEntity.noContent().build();
    }

    @Scheduled(fixedDelay = 86_400_000L, initialDelay = 60_000L)
    @Transactional
    void purgeExpiredReports() {
        jdbc.sql("""
                delete from reports
                where created_at <= now() - interval '90 days'
                """).update();
    }

    private UUID requireModerator() {
        UUID account = CurrentAccount.id();
        if (!moderators.contains(account) || !"aal2".equals(CurrentAccount.jwt().getClaimAsString("aal"))) {
            throw new ApiFailure(HttpStatus.FORBIDDEN, "MODERATOR_REQUIRED", "Moderator access requires multi-factor sign-in.");
        }
        return account;
    }

    private void lockActiveModerator(UUID moderator) {
        accounts.accountId(CurrentAccount.jwt());
        // A deletion or suspension can commit after the request filter authorized the operator.
        jdbc.sql("""
                select id from accounts where id = :id and deleted_at is null and suspended_at is null
                for share
                """).param("id", moderator).query(UUID.class).optional()
                .orElseThrow(() -> new ApiFailure(HttpStatus.FORBIDDEN, "MODERATOR_REQUIRED",
                        "This account is unavailable."));
    }

    enum Action { DISMISS, REMOVE }

    record Resolution(@NotNull Action action) {}
    record Report(UUID id, String targetType, UUID targetId, String reason, OffsetDateTime createdAt) {}
    private record Target(String type, UUID id) {}
}
