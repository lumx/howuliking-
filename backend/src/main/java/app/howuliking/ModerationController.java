package app.howuliking;

import java.time.OffsetDateTime;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;

import app.howuliking.accounts.AccountService;
import app.howuliking.generated.api.ModerationApi;
import app.howuliking.generated.model.ModerationCaseSource;
import app.howuliking.generated.model.ModerationFlag;
import app.howuliking.generated.model.ModerationFlagPage;
import app.howuliking.generated.model.ReportInput;
import app.howuliking.generated.model.QueueReport;
import app.howuliking.generated.model.ReportPage;
import app.howuliking.generated.model.ReportResolution;
import app.howuliking.generated.model.ReportReview;
import app.howuliking.generated.model.MediaVariant;
import app.howuliking.media.MediaService;
import org.springframework.core.io.ByteArrayResource;
import org.springframework.core.io.Resource;
import org.springframework.http.CacheControl;
import org.springframework.http.MediaType;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.ObjectMapper;

@RestController
class ModerationController implements ModerationApi {
    private final JdbcClient jdbc;
    private final AccountDeletionService deletions;
    private final AccountService accounts;
    private final AccountActionBudget actionBudget;
    private final Set<UUID> moderators;
    private final boolean repeatedReportsOnly;
    private final boolean singleOwner;
    private final ObjectMapper json;
    private final MediaService media;
    private final TransactionTemplate transactions;
    private static final String QUEUE_FILTER = """
            r.resolved_at is null and (
              (r.observation_key is not null and :singleOwner and exists (
                select 1 from moderation_flagged_targets f where f.id=r.observation_key))
              or (r.observation_key is null and (not :repeatedOnly or (r.created_at > now() - interval '90 days' and exists (
                select 1 from reports other where other.target_type=r.target_type and other.target_id=r.target_id
                    and other.observation_key is null and other.reporter_id <> r.reporter_id
                    and other.created_at > now() - interval '90 days')))))
            """;

    ModerationController(JdbcClient jdbc, AccountDeletionService deletions, AccountService accounts,
            AccountActionBudget actionBudget, MediaService media, TransactionTemplate transactions,
            ObjectMapper json, @Value("${rating.moderation.single-owner:false}") boolean singleOwner,
            @Value("${rating.moderator-ids}") String moderators,
            @Value("${rating.repeated-reports-only:${rating.moderation-shadow.enabled}}") boolean repeatedReportsOnly) {
        this.json = json;
        this.singleOwner = singleOwner;
        this.media = media;
        this.transactions = transactions;
        this.repeatedReportsOnly = repeatedReportsOnly;
        this.jdbc = jdbc;
        this.deletions = deletions;
        this.accounts = accounts;
        this.actionBudget = actionBudget;
        this.moderators = Arrays.stream(moderators.split(",")).map(String::strip).filter(id -> !id.isEmpty())
                .map(UUID::fromString).collect(Collectors.toUnmodifiableSet());
        if (singleOwner && this.moderators.size() > 1) {
            throw new IllegalArgumentException("Private beta permits one moderator account.");
        }
    }

    @Override
    @Transactional
    public ResponseEntity<Void> deleteVerifiedAccount(UUID id) {
        UUID moderator = requireModerator(true);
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
                on conflict (reporter_id, submission_key)
                    where reporter_id is not null and submission_key is not null do nothing
                """.formatted(targetQuery)).param("reporter", reporter).param("target", target)
                .param("type", input.getTargetType().name()).param("reason", reason).param("key", idempotencyKey).update();
        if (inserted == 0) {
            // Resolve the target again under current access. Template links resolve to an internal edition ID.
            boolean matches = jdbc.sql("""
                    select r.target_type = :type and r.target_id = t.id and r.reason = :reason
                    from reports r cross join (%s) t
                    where r.reporter_id = :reporter and r.submission_key = :key
                        and r.reporter_id is not null and r.submission_key is not null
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
                """.formatted(QUEUE_FILTER)).param("singleOwner", singleOwner).param("repeatedOnly", repeatedReportsOnly).query((row, index) -> new Report(row.getObject(1, UUID.class), row.getString(2),
                        row.getObject(3, UUID.class), row.getString(4), row.getObject(5, OffsetDateTime.class))).list();
    }

    @Override
    @Transactional
    public ResponseEntity<ReportPage> pageReports(String cursor) {
        lockActiveModerator(requireModerator());
        PageAnchor anchor = queueAnchor(cursor);
        var rows = jdbc.sql("""
                select id, target_type, target_id, reason, created_at from reports r where %s
                and (cast(:time as timestamptz) is null or (created_at,id) > (:time,:id))
                order by created_at,id limit :limit
                """.formatted(QUEUE_FILTER)).param("singleOwner", singleOwner).param("repeatedOnly", repeatedReportsOnly).param("time", anchor == null ? null : anchor.time()).param("id", anchor == null ? null : anchor.id())
                .param("limit", PageSizes.REPORTS + 1)
                .query((row, i) -> new QueueReport(row.getObject(1, UUID.class), row.getString(2),
                        row.getObject(3, UUID.class), row.getString(4), row.getObject(5, OffsetDateTime.class))).list();
        if (rows.size() <= PageSizes.REPORTS) return ResponseEntity.ok(new ReportPage(rows).modelFlagsEnabled(singleOwner));
        var last = rows.get(PageSizes.REPORTS - 1);
        return ResponseEntity.ok(new ReportPage(rows.subList(0, PageSizes.REPORTS)).modelFlagsEnabled(singleOwner).nextCursor(new PageAnchor(last.getCreatedAt(), last.getId()).encode()));
    }

    private static PageAnchor queueAnchor(String cursor) {
        try {
            return cursor == null ? null : PageAnchor.parse(cursor);
        } catch (IllegalArgumentException | java.time.DateTimeException invalid) {
            throw new ApiFailure(HttpStatus.BAD_REQUEST, "INVALID_CURSOR", "Refresh the report queue.");
        }
    }

    @Override
    @Transactional
    public ResponseEntity<ModerationFlagPage> pageModerationFlags(String cursor) {
        requireFlagOwner();
        var anchor = queueAnchor(cursor);
        var results = jdbc.sql("""
                select f.id, f.target_type, f.observed_at, f.result::text from moderation_flagged_targets f
                where not exists (select 1 from reports r where r.observation_key=f.id
                    and r.observation_key is not null and r.resolved_at is not null)
                  and (cast(:time as timestamptz) is null or (f.observed_at,f.id) < (:time,:id))
                order by f.observed_at desc, f.id desc limit :limit
                """).param("time", anchor == null ? null : anchor.time()).param("id", anchor == null ? null : anchor.id())
                .param("limit", PageSizes.REPORTS + 1).query((row, i) -> new ModerationFlag(
                        row.getObject(1, UUID.class), row.getString(2), row.getObject(3, OffsetDateTime.class),
                        json.readValue(row.getString(4), new TypeReference<Map<String,Object>>() {}))).list();
        var size = Math.min(results.size(), PageSizes.REPORTS);
        var page = new ModerationFlagPage(results.subList(0, size));
        if (size < results.size()) {
            var last = results.get(size - 1);
            page.nextCursor(new PageAnchor(last.getObservedAt(), last.getId()).encode());
        }
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(page);
    }

    @Override
    @Transactional
    public ResponseEntity<QueueReport> openModerationFlag(UUID id) {
        UUID owner = requireFlagOwner();
        // A unique finding version keeps concurrent clicks and uncertain-response retries on the same case.
        jdbc.sql("""
                insert into reports(reporter_id,target_type,target_id,reason,observation_key)
                select :owner, target_type, target_id, 'Owner review of a moderation flag', id
                from moderation_flagged_targets where id=:id
                on conflict (observation_key) where observation_key is not null do nothing
                """).param("owner", owner).param("id", id).update();
        var report = jdbc.sql("""
                select r.id, r.target_type, r.target_id, r.reason, r.created_at from reports r
                join moderation_flagged_targets f on f.id=r.observation_key and r.observation_key is not null
                where f.id=:id and r.resolved_at is null
                """).param("id",id).query((rs, ix) -> new QueueReport(rs.getObject(1, UUID.class),rs.getString(2),
                        rs.getObject(3, UUID.class),rs.getString(4),rs.getObject(5, OffsetDateTime.class)))
                .optional().orElseThrow(ModerationController::unavailableReport);
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(report);
    }

    private UUID requireFlagOwner() {
        UUID owner = requireModerator();
        if (!singleOwner) throw new ApiFailure(HttpStatus.FORBIDDEN, "OWNER_REQUIRED", "Private beta owner access required.");
        lockActiveModerator(owner);
        return owner;
    }

    private record ReviewMaterial(ReportReview preview, UUID asset, boolean approved, String evidence) {}

    // Scope every private field to the target of one currently visible report.
    private ReviewMaterial reviewMaterial(UUID id, boolean includeEvidence) {
        return jdbc.sql("""
                select detail.title, detail.description, detail.questions,
                    photo.id as asset, photo.kind = 'ROUND' as thumbnail, photo.approved_upload,
                    r.observation_key is not null as model_flag, detail.recipient_count,
                    case when :evidence then nullif(jsonb_strip_nulls(jsonb_build_object(
                        'text', detail.text_result, 'photo', photo.moderation_result)), '{}'::jsonb)::text end as evidence
                from reports r
                left join lateral (
                    select rd.title, '' as description, array(select prompt from round_questions
                        where round_id = rd.id order by position) as questions, rd.asset_id, rd.owner_id,
                        rd.text_moderation_result as text_result, case when :evidence then (select count(*)::integer
                            from round_recipients rr where rr.round_id = rd.id) end as recipient_count
                    from rounds rd join accounts a on a.id = rd.owner_id
                    where r.target_type = 'ROUND' and rd.id = r.target_id and rd.status <> 'DELETED'
                      and a.deleted_at is null and a.suspended_at is null
                    union all
                    select t.name, coalesce(t.description, ''), array(select prompt from template_questions
                        where template_id = t.id order by position), null::uuid, t.owner_id, t.text_moderation_result, null::integer
                    from templates t join accounts a on a.id = t.owner_id
                    where r.target_type = 'TEMPLATE' and t.id = r.target_id and t.visibility = 'PUBLIC'
                      and a.deleted_at is null and a.suspended_at is null
                    union all
                    select coalesce(a.display_name, ''), coalesce(a.username, ''), array[]::varchar[], a.avatar_id, a.id,
                        null::jsonb, null::integer
                    from accounts a where r.target_type = 'ACCOUNT' and a.id = r.target_id
                      and a.deleted_at is null and a.suspended_at is null
                    union all
                    select 'Profile photo', '', array[]::varchar[], a.avatar_id, a.id, null::jsonb, null::integer
                    from accounts a where r.target_type='AVATAR' and a.avatar_id=r.target_id
                      and a.deleted_at is null and a.suspended_at is null
                ) detail on true
                left join media_assets photo on photo.id = detail.asset_id and photo.owner_id = detail.owner_id and photo.ready
                where r.id = :report and %s for share of r
                """.formatted(QUEUE_FILTER)).param("report", id).param("evidence", includeEvidence)
                .param("singleOwner", singleOwner).param("repeatedOnly", repeatedReportsOnly)
                .query((row, index) -> {
                    String title = row.getString("title");
                    UUID asset = row.getObject("asset", UUID.class);
                    var preview = title == null
                            ? new ReportReview(false, "", "", List.of(), false, false)
                            : new ReportReview(true, title, row.getString("description"),
                                Arrays.asList((String[]) row.getArray("questions").getArray()), asset != null,
                                row.getBoolean("thumbnail"));
                    preview.source(row.getBoolean("model_flag") ? ModerationCaseSource.MODEL_FLAG : ModerationCaseSource.REPORT)
                            .recipientCount(row.getObject("recipient_count", Integer.class));
                    return new ReviewMaterial(preview, asset, row.getBoolean("approved_upload"), row.getString("evidence"));
                }).optional().orElseThrow(ModerationController::unavailableReport);
    }

    private static ApiFailure unavailableReport() {
        return new ApiFailure(HttpStatus.NOT_FOUND, "REPORT_UNAVAILABLE", "This report is unavailable.");
    }

    private void recordAccess(UUID report, UUID moderator, String surface) {
        jdbc.sql("insert into report_review_access(report_id, moderator_id, surface) values (:id, :moderator, :surface)")
                .param("id", report).param("moderator", moderator).param("surface", surface).update();
    }

    @Override
    @Transactional
    public ResponseEntity<ReportReview> reviewReport(UUID id) {
        UUID moderator = requireModerator();
        lockActiveModerator(moderator);
        var material = reviewMaterial(id, true);
        if (material.evidence() != null) {
            material.preview().evidence(json.readValue(material.evidence(), new TypeReference<Map<String, Object>>() {}));
        }
        recordAccess(id, moderator, "review");
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(material.preview());
    }

    @Override
    public ResponseEntity<Resource> reviewReportPhoto(UUID id, MediaVariant variant) {
        UUID moderator = requireModerator();
        boolean thumbnail = variant == MediaVariant.THUMBNAIL;
        var material = transactions.execute(status -> {
            lockActiveModerator(moderator);
            var current = reviewMaterial(id, false);
            if (current.asset() == null || (thumbnail && !current.preview().getHasThumbnail())) throw unavailableReport();
            recordAccess(id, moderator, thumbnail ? "thumbnail" : "detail");
            return current;
        });
        byte[] bytes = media.readAuthorizedObject(material.asset(), thumbnail, material.approved());
        transactions.executeWithoutResult(status -> {
            lockActiveModerator(moderator);
            var current = reviewMaterial(id, false);
            if (!material.asset().equals(current.asset()) || material.approved() != current.approved()) throw unavailableReport();
        });
        return ResponseEntity.ok().contentType(MediaType.IMAGE_JPEG).cacheControl(CacheControl.noStore())
                .body(new ByteArrayResource(bytes));
    }

    @Override
    @Transactional
    public ResponseEntity<Void> resolveReport(UUID id, ReportResolution payload) {
        UUID moderator = requireModerator();
        var target = jdbc.sql("""
                select target_type, target_id, observation_key
                from reports r where r.id = :id and %s
                """.formatted(QUEUE_FILTER)).param("singleOwner", singleOwner).param("repeatedOnly", repeatedReportsOnly).param("id", id)
                .query((row, index) -> new Target(row.getString(1), row.getObject(2, UUID.class), row.getObject(3, UUID.class))).optional()
                .orElseThrow(() -> new ApiFailure(HttpStatus.NOT_FOUND, "REPORT_UNAVAILABLE", "This report is unavailable."));
        if (payload.getAction() == ReportResolution.ActionEnum.REMOVE && "ACCOUNT".equals(target.type())) {
            deletions.lockDeletion();
        }
        lockActiveModerator(moderator);
        if (target.observationKey() != null) lockCurrentFinding(target);
        if (payload.getAction() == ReportResolution.ActionEnum.REMOVE) {
            switch (target.type()) {
                case "ROUND" -> {
                    jdbc.sql("update rounds set status = 'DELETED', updated_at = now() where id = :id")
                            .param("id", target.id()).update();
                    jdbc.sql("delete from activity_items where entity_id = :id and kind in ('ROUND_INVITE', 'FIRST_BALLOT', 'ALL_VOTES_IN', 'ROUND_CLOSED', 'ROUND_SENT', 'ROUND_REMINDER')")
                            .param("id", target.id()).update();
                }
                case "TEMPLATE" -> jdbc.sql("""
                        update templates set visibility = 'UNPUBLISHED', public_token = null,
                            moderation_removed = true, updated_at = now()
                        where id = :id
                        """)
                        .param("id", target.id()).update();
                case "AVATAR" -> {
                    jdbc.sql("update media_assets set ready=false, upload_key=null, purge_after=now() where id=:id")
                            .param("id", target.id()).update();
                    jdbc.sql("update accounts set avatar_id=null, updated_at=now() where avatar_id=:id")
                            .param("id", target.id()).update();
                }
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
                """).param("moderator", moderator).param("action", payload.getAction().name()).param("id", id).update() == 0) {
            throw new ApiFailure(HttpStatus.NOT_FOUND, "REPORT_UNAVAILABLE", "This report is unavailable.");
        }
        return ResponseEntity.noContent().build();
    }

    private void lockCurrentFinding(Target target) {
        String table = switch (target.type()) {
            case "ROUND" -> "rounds";
            case "TEMPLATE" -> "templates";
            case "AVATAR" -> "media_assets";
            default -> throw new IllegalStateException("Unknown moderation flag target");
        };
        jdbc.sql("select id from " + table + " where id=:id for update").param("id",target.id())
                .query(UUID.class).optional().orElseThrow(ModerationController::unavailableReport);
        if ("ROUND".equals(target.type())) {
            jdbc.sql("""
                    select a.id from media_assets a join rounds r on r.asset_id=a.id
                    where r.id=:id for share of a
                    """).param("id", target.id()).query(UUID.class).optional();
        }
        // Recheck the specific content revision after concurrent changes to its target have committed.
        jdbc.sql("select id from moderation_flagged_targets where id=:id").param("id",target.observationKey())
                .query(UUID.class).optional().orElseThrow(ModerationController::unavailableReport);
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
        return requireModerator(false);
    }

    private UUID requireModerator(boolean requireMfa) {
        UUID account = CurrentAccount.id();
        if (!moderators.contains(account)) {
            throw new ApiFailure(HttpStatus.FORBIDDEN, "MODERATOR_REQUIRED", "Moderator access required.");
        }
        String assurance = CurrentAccount.jwt().getClaimAsString("aal");
        if (!"aal2".equals(assurance) && !(singleOwner && !requireMfa && "aal1".equals(assurance))) {
            if ("aal1".equals(assurance)) throw new ApiFailure(HttpStatus.FORBIDDEN,
                    "MODERATOR_MFA_REQUIRED", "Sign in with an authenticator.");
            throw new ApiFailure(HttpStatus.FORBIDDEN, "MODERATOR_REQUIRED", "A verified sign-in is required.");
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

    record Report(UUID id, String targetType, UUID targetId, String reason, OffsetDateTime createdAt) {}
    private record Target(String type, UUID id, UUID observationKey) {}
}
