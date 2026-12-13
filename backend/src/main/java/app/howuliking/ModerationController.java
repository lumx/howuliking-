package app.howuliking;

import java.time.OffsetDateTime;
import java.util.Arrays;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import app.howuliking.activity.ActivityWriter;
import java.util.stream.Collectors;

import app.howuliking.accounts.AccountService;
import app.howuliking.generated.api.ModerationApi;
import app.howuliking.generated.model.DataExportReferralResolution;
import app.howuliking.generated.model.DataExportStatus;
import app.howuliking.generated.model.ModerationCaseSource;
import app.howuliking.generated.model.ModerationEvidence;
import app.howuliking.generated.model.ModerationFlag;
import app.howuliking.generated.model.ModerationFlagPage;
import app.howuliking.generated.model.ModerationFlagTargetType;
import app.howuliking.generated.model.ModerationRulesEvaluation;
import app.howuliking.generated.model.ModerationRulesPreview;
import app.howuliking.generated.model.ModerationRulesPreviewInput;
import app.howuliking.generated.model.ModerationRulesState;
import app.howuliking.generated.model.ModerationRulesUpdate;
import app.howuliking.generated.model.QueueReport;
import app.howuliking.generated.model.ReportCategory;
import app.howuliking.generated.model.ReportInput;
import app.howuliking.generated.model.ReportPage;
import app.howuliking.generated.model.ReportResolution;
import app.howuliking.generated.model.ReportReview;
import app.howuliking.generated.model.ReportSubmission;
import app.howuliking.generated.model.MediaVariant;
import app.howuliking.media.MediaService;
import app.howuliking.media.BetaModerationSettings;
import app.howuliking.media.ModerationTextRules;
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
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;
import tools.jackson.databind.ObjectMapper;

@RestController
class ModerationController implements ModerationApi {
    private final JdbcClient jdbc;
    private final ActivityWriter activity;
    private final AccountDeletionService deletions;
    private final AccountService accounts;
    private final AccountActionBudget actionBudget;
    private final DataExports exports;
    private final Set<UUID> moderators;
    private final boolean repeatedReportsOnly;
    private final boolean singleOwner;
    @Value("${rating.moderation.async:false}")
    private boolean async;
    private final ObjectMapper json;
    private final MediaService media;
    private final ReviewDecisionMetrics decisionMetrics;
    private final ReviewDesk desk;
    private final ModerationTextRules textRules;
    private final TransactionTemplate transactions;
    private static final String URGENT_CURSOR_PREFIX = "urgent~";
    private static final int REVIEW_SUBMISSIONS = 100;
    private static final String QUEUE_FILTER = """
            r.resolved_at is null and (
              (r.observation_key is not null and :singleOwner and exists (
                select 1 from moderation_reviewable_flags f where f.id=r.observation_key))
              or (r.observation_key is null and (:singleOwner or not :repeatedOnly or (r.created_at > now() - interval '90 days' and exists (
                select 1 from reports other where other.target_type=r.target_type and other.target_id=r.target_id
                    and other.observation_key is null and other.reporter_id <> r.reporter_id
                    and other.created_at > now() - interval '90 days')))))
            """;

    ModerationController(JdbcClient jdbc, ActivityWriter activity, AccountDeletionService deletions, AccountService accounts,
            AccountActionBudget actionBudget, DataExports exports, MediaService media, ModerationTextRules textRules, TransactionTemplate transactions,
            ReviewDecisionMetrics decisionMetrics, ReviewDesk desk, ObjectMapper json, @Value("${rating.moderation.single-owner:false}") boolean singleOwner,
            @Value("${rating.moderator-ids}") String moderators,
            @Value("${rating.public-admission:false}") boolean publicAdmission,
            @Value("${rating.repeated-reports-only:${rating.moderation-shadow.enabled}}") boolean repeatedReportsOnly) {
        this.desk = desk;
        this.json = json;
        this.decisionMetrics = decisionMetrics;
        this.singleOwner = singleOwner;
        this.media = media;
        this.textRules = textRules;
        this.transactions = transactions;
        this.repeatedReportsOnly = repeatedReportsOnly;
        this.jdbc = jdbc;
        this.activity = activity;
        this.deletions = deletions;
        this.accounts = accounts;
        this.actionBudget = actionBudget;
        this.exports = exports;
        this.moderators = Arrays.stream(moderators.split(",")).map(String::strip).filter(id -> !id.isEmpty())
                .map(UUID::fromString).collect(Collectors.toUnmodifiableSet());
        if (publicAdmission && (singleOwner || repeatedReportsOnly || this.moderators.isEmpty())) {
            throw new IllegalArgumentException("Public admission requires allowlisted MFA reviewers for individual reports.");
        }
        if (singleOwner && this.moderators.size() > 1) {
            throw new IllegalArgumentException("Private beta permits one moderator account.");
        }
    }

    @Override
    public ResponseEntity<List<DataExportStatus>> listDataExportReferrals() {
        requireModerator(true);
        return ResponseEntity.ok().cacheControl(DataExports.privateResponse())
                .body(exports.supportReferrals());
    }

    @Transactional
    DataExports.ConsolePage exportActivity(DataExports.ConsoleFilter filter, UUID reference, PageAnchor anchor) {
        requirePrivacyConsoleOperator();
        return exports.consolePage(filter, reference, anchor);
    }

    @Transactional
    UUID requirePrivacyConsoleOperator() {
        UUID operator = browserOwner();
        if (operator == null) throw new ApiFailure(HttpStatus.FORBIDDEN, "MODERATOR_REQUIRED", "Moderator access required.");
        lockActiveModerator(requireModerator());
        return operator;
    }

    @Override
    @Transactional
    public ResponseEntity<Void> allowDataExportRetry(UUID id, DataExportReferralResolution body) {
        UUID reviewer = requireModerator(true);
        lockActiveModerator(reviewer);
        exports.allowRetry(id, reviewer);
        return ResponseEntity.noContent().build();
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
        boolean photo = Boolean.TRUE.equals(input.getRoundPhoto());
        if (photo && input.getTargetType() != ReportInput.TargetTypeEnum.ROUND) {
            throw new ApiFailure(HttpStatus.BAD_REQUEST, "INVALID_REPORT_SURFACE", "Choose a round photo.");
        }
        String targetQuery = switch (input.getTargetType()) {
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
        String category = input.getCategory() == null ? null : input.getCategory().name();
        String reason = input.getReason() == null ? "" : input.getReason().strip();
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
                .param("type", input.getTargetType().name()).param("category", category).param("reason", reason)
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
                    .param("type", input.getTargetType().name()).param("category", category).param("reason", reason)
                    .param("key", idempotencyKey)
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
        return queueReports(null, false, PageSizes.REPORTS, QueueSource.ALL).stream().map(row -> new Report(row.getId(),
                row.getTargetType(), row.getTargetId(), row.getReason(), row.getCreatedAt())).toList();
    }

    @Override
    @Transactional
    public ResponseEntity<ReportPage> pageReports(String cursor) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(casePage(cursor, QueueSource.ALL));
    }

    enum QueueSource { ALL, REPORTS, FLAGS, URGENT, FOLLOW_UP }

    @Transactional
    ReportPage casePage(String cursor, QueueSource source) {
        lockActiveModerator(requireModerator());
        boolean urgentPage = singleOwner && cursor != null && cursor.startsWith(URGENT_CURSOR_PREFIX);
        var anchor = queueAnchor(urgentPage ? cursor.substring(URGENT_CURSOR_PREFIX.length()) : cursor);
        var rows = queueReports(anchor, urgentPage, PageSizes.REPORTS + 1, source);
        var size = Math.min(rows.size(), PageSizes.REPORTS);
        var page = new ReportPage(rows.subList(0, size)).modelFlagsEnabled(singleOwner).textRulesEnabled(textRules.enabled());
        if (size < rows.size()) {
            var last = rows.get(size - 1);
            String prefix = singleOwner && Boolean.TRUE.equals(last.getUrgent()) ? URGENT_CURSOR_PREFIX : "";
            page.nextCursor(prefix + new PageAnchor(last.getCreatedAt(), last.getId()).encode());
        }
        return page;
    }

    private List<QueueReport> queueReports(PageAnchor anchor, boolean urgentPage, int limit, QueueSource source) {
        return jdbc.sql("""
                with visible as (
                    select id, created_at, reporter_id, round_photo, follow_up,
                        case when :singleOwner and observation_key is null then target_type end as group_type,
                        case when :singleOwner and observation_key is null then target_id else id end as group_id,
                        case when category in ('SAFETY_THREAT', 'PHOTO_WITHOUT_PERMISSION') then 0 else 1 end as severity
                    from reports r where %s
                        and (:source in ('ALL','URGENT','FOLLOW_UP') or (r.observation_key is null) = (:source='REPORTS'))
                ), cases as (
                    select (array_agg(id order by created_at, id))[1] as id, min(created_at) as created_at,
                        (array_agg(id order by severity, created_at, id))[1] as summary_id,
                        min(severity) = 0 as urgent,
                        case when :singleOwner then min(severity) else 1 end as priority,
                        count(distinct reporter_id)::integer as reporter_count
                    from visible group by group_type, group_id, round_photo
                    having (:source<>'URGENT' or min(severity)=0) and (:source<>'FOLLOW_UP' or bool_or(follow_up))
                )
                select c.id, r.target_type, r.target_id, r.reason, c.created_at, r.category, c.urgent, r.round_photo,
                    case when r.observation_key is null then c.reporter_count end as reporter_count
                from cases c join reports r on r.id = c.summary_id
                where cast(:time as timestamptz) is null or (c.priority, c.created_at, c.id) > (:priority, :time, :id)
                order by c.priority, c.created_at, c.id limit :limit
                """.formatted(QUEUE_FILTER)).param("singleOwner", singleOwner).param("repeatedOnly", repeatedReportsOnly)
                .param("time", anchor == null ? null : anchor.time()).param("id", anchor == null ? null : anchor.id())
                .param("source", source.name()).param("priority", urgentPage ? 0 : 1).param("limit", limit)
                .query((row, index) -> new QueueReport(row.getObject("id", UUID.class), row.getString("target_type"),
                        row.getObject("target_id", UUID.class), row.getString("reason"),
                        row.getObject("created_at", OffsetDateTime.class))
                        .category(reportCategory(row.getString("category"))).urgent(row.getBoolean("urgent")).roundPhoto(row.getBoolean("round_photo"))
                        .reporterCount(row.getObject("reporter_count", Integer.class))).list();
    }

    private static ReportCategory reportCategory(String category) {
        return category == null ? null : ReportCategory.valueOf(category);
    }

    @Override
    @Transactional
    public ResponseEntity<ModerationRulesState> getModerationRules(Long revision) {
        requireTextRulesOwner();
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(textRules.state(revision));
    }

    @Override
    @Transactional
    public ResponseEntity<ModerationRulesState> activateModerationRules(ModerationRulesUpdate input) {
        UUID owner = requireTextRulesOwner();
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(textRules.activate(owner, input));
    }

    @Override
    @Transactional
    public ResponseEntity<ModerationRulesPreview> previewModerationRules(ModerationRulesPreviewInput input) {
        requireTextRulesOwner();
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(textRules.preview(input));
    }

    @Override
    @Transactional
    public ResponseEntity<ModerationRulesEvaluation> evaluateModerationRules(ModerationRulesUpdate input) {
        requireTextRulesOwner();
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(textRules.evaluate(input));
    }

    private static PageAnchor queueAnchor(String cursor) {
        try {
            return cursor == null || cursor.isBlank() ? null : PageAnchor.parse(cursor);
        } catch (IllegalArgumentException | java.time.DateTimeException invalid) {
            throw new ApiFailure(HttpStatus.BAD_REQUEST, "INVALID_CURSOR", "Refresh the report queue.");
        }
    }

    @Override
    @Transactional
    public ResponseEntity<ModerationFlagPage> pageModerationFlags(String cursor) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(flagPage(cursor, false));
    }

    @Transactional
    ModerationFlagPage flagPage(String cursor, boolean unopenedOnly) {
        requireFlagOwner();
        var anchor = queueAnchor(cursor);
        var results = jdbc.sql("""
                select f.id, f.target_type, f.observed_at, f.result::text from moderation_reviewable_flags f
                where not exists (select 1 from reports r where r.observation_key=f.id
                    and r.observation_key is not null and (:unopenedOnly or r.resolved_at is not null))
                  and (cast(:time as timestamptz) is null or (f.observed_at,f.id) < (:time,:id))
                order by f.observed_at desc, f.id desc limit :limit
                """).param("unopenedOnly", unopenedOnly).param("time", anchor == null ? null : anchor.time()).param("id", anchor == null ? null : anchor.id())
                .param("limit", PageSizes.REPORTS + 1).query((row, i) -> new ModerationFlag(
                        row.getObject(1, UUID.class), ModerationFlagTargetType.fromValue(row.getString(2)),
                        row.getObject(3, OffsetDateTime.class), json.readValue(row.getString(4), ModerationEvidence.class))).list();
        var size = Math.min(results.size(), PageSizes.REPORTS);
        var page = new ModerationFlagPage(results.subList(0, size));
        if (size < results.size()) {
            var last = results.get(size - 1);
            page.nextCursor(new PageAnchor(last.getObservedAt(), last.getId()).encode());
        }
        return page;
    }

    @Override
    @Transactional
    public ResponseEntity<QueueReport> openModerationFlag(UUID id) {
        UUID owner = requireFlagOwner();
        // A unique finding version keeps concurrent clicks and uncertain-response retries on the same case.
        jdbc.sql("""
                insert into reports(reporter_id,target_type,target_id,reason,observation_key)
                select :owner, target_type, target_id, 'Owner review of a moderation flag', id
                from moderation_reviewable_flags where id=:id
                on conflict (observation_key) where observation_key is not null do nothing
                """).param("owner", owner).param("id", id).update();
        var report = jdbc.sql("""
                select r.id, r.target_type, r.target_id, r.reason, r.created_at from reports r
                join moderation_reviewable_flags f on f.id=r.observation_key and r.observation_key is not null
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

    @Transactional
    ModerationTextRules.SettingsRevision betaSettings(Long revision) {
        requireTextRulesOwner();
        return textRules.settings(revision);
    }

    @Transactional
    void updateBetaSettings(long expected, BetaModerationSettings settings) {
        textRules.activateSettings(requireTextRulesOwner(), expected, settings);
    }

    private UUID requireTextRulesOwner() {
        UUID owner = requireFlagOwner();
        if (!textRules.enabled()) throw new ApiFailure(HttpStatus.NOT_FOUND, "MODERATION_RULES_UNAVAILABLE",
                "Editable text rules are unavailable on this site.");
        return owner;
    }

    private record ReviewMaterial(String targetType, ReportReview preview, UUID asset, boolean approved, String evidence,
                                  UUID owner, long revision) {
        String fingerprint(ObjectMapper json) {
            return json.writeValueAsString(Arrays.asList(owner,revision,asset,preview.getTitle(),preview.getDescription(),
                    preview.getQuestions(),preview.getAvailable(),evidence));
        }
    }

    // Scope every private field to the target of one currently visible report.
    private ReviewMaterial reviewMaterial(UUID id, boolean includeEvidence) {
        return jdbc.sql("""
                select r.target_type, r.round_photo, detail.title, detail.description, detail.questions,detail.owner_id,
                    case when r.target_type='TEMPLATE' then (select edit_revision from templates where id=r.target_id) else 1 end as revision,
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
                    boolean photo = row.getBoolean("round_photo");
                    preview.roundPhoto(photo).canRemoveSharedPhoto(photo && async && asset != null);
                    preview.source(row.getBoolean("model_flag") ? ModerationCaseSource.MODEL_FLAG : ModerationCaseSource.REPORT)
                            .recipientCount(row.getObject("recipient_count", Integer.class));
                    return new ReviewMaterial(row.getString("target_type"), preview, asset, row.getBoolean("approved_upload"), row.getString("evidence"),
                            row.getObject("owner_id", UUID.class),row.getLong("revision"));
                }).optional().orElseThrow(ModerationController::unavailableReport);
    }

    private static ApiFailure unavailableReport() {
        return new ApiFailure(HttpStatus.NOT_FOUND, "REPORT_UNAVAILABLE", "This report is unavailable.");
    }

    private void recordAccess(UUID report, UUID moderator, String surface) {
        jdbc.sql("insert into report_review_access(report_id, moderator_id, surface) values (:id, :moderator, :surface)")
                .param("id", report).param("moderator", moderator).param("surface", surface).update();
    }

    private record ReviewedSubmission(UUID id, ReportSubmission submission, boolean moreSubmissions) {}

    private List<UUID> includeReportSubmissions(ReportReview preview, UUID report, UUID moderator) {
        var rows = jdbc.sql("""
                with candidates as (
                    select r.id, r.category, r.reason, r.created_at,
                        case when r.id = :id then 0
                             when r.category in ('SAFETY_THREAT', 'PHOTO_WITHOUT_PERMISSION') then 1
                             else 2 end as priority
                    from reports r
                    join reports anchor on anchor.target_type = r.target_type and anchor.target_id = r.target_id
                        and anchor.round_photo=r.round_photo
                    where anchor.id = :id and r.observation_key is null and r.resolved_at is null
                    order by priority, r.created_at, r.id limit :lookahead
                    for key share of r
                ), viewed as (
                    select id, category, reason, created_at from candidates
                    order by priority, created_at, id limit :batch
                ), audit as (
                    insert into report_review_access(report_id, moderator_id, surface)
                    select id, :moderator, 'review' from viewed
                )
                select id, category, reason, created_at, (select count(*) > :batch from candidates) as more
                from viewed order by created_at, id
                """).param("id", report).param("moderator", moderator)
                .param("lookahead", REVIEW_SUBMISSIONS + 1).param("batch", REVIEW_SUBMISSIONS)
                .query((row, index) -> new ReviewedSubmission(row.getObject("id",UUID.class),new ReportSubmission(row.getString("reason"),
                        row.getObject("created_at", OffsetDateTime.class)).category(reportCategory(row.getString("category"))),
                        row.getBoolean("more")))
                .list();
        preview.submissions(rows.stream().map(ReviewedSubmission::submission).toList())
                .moreSubmissions(!rows.isEmpty() && rows.getFirst().moreSubmissions());
        return rows.stream().map(ReviewedSubmission::id).toList();
    }

    @Override
    @Transactional
    public ResponseEntity<ReportReview> reviewReport(UUID id) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(reviewCase(id).preview());
    }

    record CaseDetail(String targetType, ReportReview preview) {}

    @Transactional
    CaseDetail reviewCase(UUID id) {
        UUID moderator = requireModerator();
        lockActiveModerator(moderator);
        var material = reviewMaterial(id, true);
        if (material.evidence() != null) {
            material.preview().evidence(json.readValue(material.evidence(), ModerationEvidence.class));
        }
        List<UUID> members = List.of(id);
        if (singleOwner && material.preview().getSource() == ModerationCaseSource.REPORT) {
            members = includeReportSubmissions(material.preview(), id, moderator);
        } else {
            recordAccess(id, moderator, "review");
        }
        material.preview().reviewBatchId(desk.snapshot(id,moderator,members,material.fingerprint(json)));
        return new CaseDetail(material.targetType(), material.preview());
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
        return decide(id,payload,new ReviewDesk.Decision(ReviewDesk.Action.valueOf(payload.getAction().name()),
                null,"",java.util.Map.of(),false));
    }

    @Transactional
    ResponseEntity<Void> decide(UUID id, ReportResolution payload, ReviewDesk.Decision decision) {
        UUID moderator = requireModerator();
        var target = jdbc.sql("""
                select target_type, target_id, observation_key, round_photo
                from reports r where r.id = :id and %s
                """.formatted(QUEUE_FILTER)).param("singleOwner", singleOwner).param("repeatedOnly", repeatedReportsOnly).param("id", id)
                .query((row, index) -> new Target(row.getString(1), row.getObject(2, UUID.class), row.getObject(3, UUID.class), row.getBoolean(4))).optional()
                .orElseThrow(ModerationController::unavailableReport);
        if (decision.reason()!=null && decision.action()==ReviewDesk.Action.REMOVE
                && decision.suspensionConfirmed() != "ACCOUNT".equals(target.type())) throw ReviewDesk.stale();
        if (payload.getAction() == ReportResolution.ActionEnum.REMOVE && "ACCOUNT".equals(target.type())) {
            deletions.lockDeletion();
        }
        lockActiveModerator(moderator);
        var evidence = target.observationKey() == null ? null : lockCurrentFinding(target);
        boolean remove = decision.action()==ReviewDesk.Action.REMOVE;
        boolean sharedPhoto = Boolean.TRUE.equals(payload.getRemoveSharedPhoto());
        if (sharedPhoto && !(remove && async && target.photo() && "ROUND".equals(target.type()))) {
            throw new ApiFailure(HttpStatus.BAD_REQUEST, "INVALID_REMOVAL_SCOPE", "Review the reported photo first.");
        }
        UUID sharedAsset = sharedPhoto ? lockSharedPhoto(id, target, moderator) : null;
        String table = switch (target.type()) {
            case "ROUND" -> "rounds";
            case "TEMPLATE" -> "templates";
            case "AVATAR" -> "media_assets";
            case "ACCOUNT" -> "accounts";
            default -> throw unavailableReport();
        };
        jdbc.sql("select id from "+table+" where id=:id for update").param("id",target.id()).query(UUID.class).optional();
        var material = reviewMaterial(id,true);
        if (decision.reason()!=null && (decision.action()==ReviewDesk.Action.REMOVE_AVATAR ||
                (decision.action()==ReviewDesk.Action.REMOVE && !"ACCOUNT".equals(target.type())))
                && (payload.getPolicyReason()==null || payload.getPolicyReason().isBlank()))
            throw new ApiFailure(HttpStatus.BAD_REQUEST,"INVALID_POLICY_REASON","Explain the restriction to the creator.");
        var selected = desk.members(id,moderator,payload.getReviewBatchId(),material.fingerprint(json));
        var members = jdbc.sql("""
                select id from reports where id in (:ids) and resolved_at is null
                order by id for no key update
                """).param("ids",selected).query(UUID.class).list();
        if (members.size()!=selected.size() || !members.contains(id)) throw ReviewDesk.stale();
        var observed = material.evidence()==null ? null : json.readValue(material.evidence(), ModerationEvidence.class);
        UUID event = desk.record(id,moderator,decision,observed);
        jdbc.sql("delete from review_batches where members && cast(:members as uuid[])")
                .param("members",new org.springframework.jdbc.support.SqlArrayValue("uuid",members.toArray())).update();
        if (decision.action()==ReviewDesk.Action.FOLLOW_UP) {
            jdbc.sql("update reports set follow_up=true where id=:id").param("id",id).update();
            return ResponseEntity.noContent().build();
        }
        if (decision.action()==ReviewDesk.Action.WARN) desk.warn(event,material.owner(),payload.getPolicyReason());
        if (decision.action()==ReviewDesk.Action.REMOVE_AVATAR) {
            if (!"ACCOUNT".equals(target.type()) || material.asset()==null) throw ReviewDesk.stale();
            holdReportedContent(id,new Target("AVATAR",material.asset(),null,false),payload.getPolicyReason(),moderator,null);
        } else if (remove && (async || payload.getReviewBatchId()!=null) && !"ACCOUNT".equals(target.type())) {
            holdReportedContent(id, target, payload.getPolicyReason(), moderator, sharedAsset);
        } else if (remove) {
            if (!Boolean.TRUE.equals(material.preview().getAvailable()) || target.id().equals(moderator)) throw unavailableReport();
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
        var categories = jdbc.sql("""
                update reports set resolved_at=now(),resolved_by=:moderator,action=:action,decision_event=:event,follow_up=false
                where id in (:ids) and resolved_at is null returning coalesce(category,'OTHER')
                """).param("moderator",moderator).param("action",decision.action().name()).param("event",event)
                .param("ids",members).query(String.class).list();
        if (categories.size()!=members.size()) throw ReviewDesk.stale();
        if (remove || decision.action()==ReviewDesk.Action.DISMISS)
            decisionMetrics.recordAfterCommit(payload.getAction(), categories, evidence);
        return ResponseEntity.noContent().build();
    }

    private UUID lockSharedPhoto(UUID report, Target target, UUID reviewer) {
        // Match asset reuse and the automatic worker's lock order. Recheck the attachment under the locks.
        UUID sharedAsset = jdbc.sql("""
                select m.id from rounds r join media_assets m on m.id=r.asset_id and m.owner_id=r.owner_id
                where r.id=:round and m.ready and m.kind='ROUND' and exists (
                    select from report_review_access where report_id=:report and moderator_id=:reviewer and surface='review')
                for update of m
                """).param("round",target.id()).param("report",report).param("reviewer",reviewer)
                .query(UUID.class).optional().orElseThrow(ModerationController::unavailableReport);
        jdbc.sql("select id from rounds where asset_id=:id order by id for update")
                .param("id",sharedAsset).query(UUID.class).list();
        return sharedAsset;
    }

    private void holdReportedContent(UUID report, Target target, String message, UUID reviewer, UUID sharedAsset) {
        boolean sharedPhoto = sharedAsset != null;
        String sql = switch (target.type()) {
            case "ROUND" -> "select owner_id,1 as revision from rounds where id=:id and status<>'DELETED' for update";
            case "AVATAR" -> "select owner_id,1 as revision from media_assets where id=:id and ready for update";
            case "TEMPLATE" -> "select owner_id,edit_revision as revision from templates where id=:id and visibility='PUBLIC' for update";
            default -> throw unavailableReport();
        };
        record Subject(UUID owner,long revision) {}
        var subject=jdbc.sql(sql).param("id",target.id())
                .query((r,i) -> new Subject(r.getObject(1,UUID.class),r.getLong(2))).optional().orElseThrow(ModerationController::unavailableReport);
        var material=reviewMaterial(report,true);
        var preview=material.preview();
        if (!Boolean.TRUE.equals(preview.getAvailable()) || (sharedPhoto && !sharedAsset.equals(material.asset()))) {
            throw unavailableReport();
        }
        String reason=message==null || message.isBlank() ? "A reviewer removed this content under the community rules." : message.strip();
        if (reason.length()>500) throw new ApiFailure(HttpStatus.BAD_REQUEST,"INVALID_POLICY_REASON","Use 500 characters or fewer.");
        UUID decision=jdbc.sql("""
                insert into moderation_reviews(owner_id,surface,target_id,revision,rule_revision,state,reason,decided_at,
                    appeal_until,source_report,review_asset,reviewer_id,evidence,reviewed_text)
                values(:owner,:surface,:target,:revision,0,'REMOVED',:reason,now(),now()+interval '90 days',
                    :report,:asset,:reviewer,cast(:evidence as jsonb),cast(:wording as jsonb)) returning id
                """).param("owner",subject.owner()).param("surface",sharedPhoto ? "PHOTO" : target.type())
                .param("target",sharedPhoto ? sharedAsset : target.id())
                .param("revision",subject.revision()).param("reason",reason).param("report",report)
                .param("asset",material.asset()).param("reviewer",reviewer).param("evidence",material.evidence())
                .param("wording",json.writeValueAsString(java.util.Map.of("title",preview.getTitle(),
                        "description",preview.getDescription(),"questions",preview.getQuestions()))).query(UUID.class).single();
        activity.add(subject.owner(), "MODERATION_DECISION", decision);
    }

    private ModerationEvidence lockCurrentFinding(Target target) {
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
        return jdbc.sql("select result::text from moderation_reviewable_flags where id=:id").param("id",target.observationKey())
                .query((row, index) -> json.readValue(row.getString(1), ModerationEvidence.class))
                .optional().orElseThrow(ModerationController::unavailableReport);
    }

    @Scheduled(fixedDelay = 86_400_000L, initialDelay = 60_000L)
    @Transactional
    void purgeExpiredReports() {
        jdbc.sql("delete from review_batches where opened_at<now()-interval '1 hour'").update();
        jdbc.sql("""
                delete from reports
                where created_at <= now() - interval '90 days'
                """).update();
    }

    void requireMfaReviewer() {
        requireModerator(true);
    }

    UUID lockReviewer() {
        UUID reviewer = requireModerator();
        lockActiveModerator(reviewer);
        return reviewer;
    }

    private UUID requireModerator() {
        return requireModerator(false);
    }

    private UUID requireModerator(boolean requireMfa) {
        UUID browserOwner = browserOwner();
        if (browserOwner != null) {
            if (singleOwner && !requireMfa && moderators.contains(browserOwner)) return browserOwner;
            throw new ApiFailure(HttpStatus.FORBIDDEN, "MODERATOR_REQUIRED", "Moderator access required.");
        }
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
        if (browserOwner() == null) accounts.accountId(CurrentAccount.jwt());
        // A deletion or suspension can commit after the request filter authorized the operator.
        jdbc.sql("""
                select id from accounts where id = :id and deleted_at is null and suspended_at is null
                for share
                """).param("id", moderator).query(UUID.class).optional()
                .orElseThrow(() -> new ApiFailure(HttpStatus.FORBIDDEN, "MODERATOR_REQUIRED",
                        "This account is unavailable."));
    }

    private static UUID browserOwner() {
        var authentication = SecurityContextHolder.getContext().getAuthentication();
        return authentication != null && authentication.getPrincipal() instanceof ModerationWebAccess.Owner owner
                ? owner.id() : null;
    }

    record Report(UUID id, String targetType, UUID targetId, String reason, OffsetDateTime createdAt) {}
    private record Target(String type, UUID id, UUID observationKey, boolean photo) {}
}
