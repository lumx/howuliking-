package app.howuliking;

import java.util.UUID;

import app.howuliking.generated.model.ReportCategory;
import app.howuliking.generated.model.ReportInput;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.stereotype.Service;

@Service
class ReportIntake {
    private final JdbcClient jdbc;
    private final AccountActionBudget actionBudget;

    ReportIntake(JdbcClient jdbc,
            AccountActionBudget actionBudget) {
        this.jdbc = jdbc;
        this.actionBudget = actionBudget;
    }

    record Submission(ReportInput.TargetTypeEnum targetType, UUID targetId, boolean roundPhoto,
            ReportCategory category, String reason) {}

    @Transactional
    void submit(Submission input, UUID idempotencyKey) {
        UUID reporter = CurrentAccount.id();
        jdbc.sql("""
                select id from accounts
                where id = :reporter and deleted_at is null and suspended_at is null
                for share
                """).param("reporter", reporter).query(UUID.class).optional()
                .orElseThrow(() -> new ApiFailure(HttpStatus.FORBIDDEN, "REPORTER_UNAVAILABLE",
                        "This account is unavailable."));
        UUID target = input.targetId();
        boolean photo = input.roundPhoto();
        if (photo && input.targetType() != ReportInput.TargetTypeEnum.ROUND) {
            throw new ApiFailure(HttpStatus.BAD_REQUEST, "INVALID_REPORT_SURFACE", "Choose a round photo.");
        }
        String targetQuery = switch (input.targetType()) {
            case ROUND -> """
                    select id from rounds r where r.id = :target and r.status <> 'DELETED' and same_account_group(:reporter, r.owner_id)
                        and (not :photo or r.asset_id is not null)
                        and (r.owner_id = :reporter or exists (select 1 from round_recipients rr
                            where rr.round_id = r.id and rr.user_id = :reporter and rr.status <> 'BLOCKED'
                                and not exists (select 1 from blocks b where
                                    (b.blocker_id = :reporter and b.blocked_id = r.owner_id)
                                    or (b.blocked_id = :reporter and b.blocker_id = r.owner_id))))
                    """;
            case TEMPLATE -> """
                    select t.id from templates t join accounts owner on owner.id = t.owner_id
                    where t.public_token = cast(:target as text) and t.visibility = 'PUBLIC' and t.owner_id <> :reporter and same_account_group(:reporter, t.owner_id)
                        and owner.deleted_at is null and owner.suspended_at is null
                        and not exists(select 1 from blocks b where (b.blocker_id=:reporter and b.blocked_id=t.owner_id)
                            or (b.blocked_id=:reporter and b.blocker_id=t.owner_id))
                    """;
            case ACCOUNT -> "select id from accounts where id = :target and deleted_at is null and id <> :reporter and same_account_group(:reporter, id)";
        };
        String category = input.category() == null ? null : input.category().name();
        String reason = input.reason() == null ? "" : input.reason().strip();
        if (category == null && reason.isEmpty()) {
            throw new ApiFailure(HttpStatus.BAD_REQUEST, "REPORT_REASON_REQUIRED", "Tell us why you’re reporting this.");
        }
        int inserted = jdbc.sql("""
                insert into reports (reporter_id, target_type, target_id, category, reason, submission_key, round_photo)
                select a.id, :type, t.id, :category, :reason, :key, :photo
                from accounts a cross join (%s) t
                where a.id = :reporter and a.deleted_at is null
                on conflict (reporter_id, submission_key)
                    where reporter_id is not null and submission_key is not null do nothing
                """.formatted(targetQuery)).param("photo",photo).param("reporter", reporter).param("target", target)
                .param("type", input.targetType().name()).param("category", category).param("reason", reason)
                .param("key", idempotencyKey).update();
        if (inserted == 0) {
            // Resolve the target again under current access. Template links resolve to an internal edition ID.
            boolean matches = jdbc.sql("""
                    select r.target_type = :type and r.target_id = t.id and r.reason = :reason
                        and r.category is not distinct from :category and r.round_photo=:photo
                    from reports r cross join (%s) t
                    where r.reporter_id = :reporter and r.submission_key = :key
                        and r.reporter_id is not null and r.submission_key is not null
                    """.formatted(targetQuery)).param("photo",photo).param("reporter", reporter).param("target", target)
                    .param("type", input.targetType().name()).param("category", category).param("reason", reason)
                    .param("key", idempotencyKey)
                    .query(Boolean.class).optional().orElseThrow(() ->
                            new ApiFailure(HttpStatus.NOT_FOUND, "REPORT_TARGET_UNAVAILABLE", "This item is unavailable."));
            if (!matches) throw new ApiFailure(HttpStatus.CONFLICT, "IDEMPOTENCY_MISMATCH",
                    "This request was already used with different details.");
        }
        actionBudget.consume(reporter, AccountActionBudget.Action.REPORTS, inserted);
    }
}
