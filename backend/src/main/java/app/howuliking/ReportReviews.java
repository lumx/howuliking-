package app.howuliking;

import java.time.OffsetDateTime;
import java.util.Arrays;
import java.util.List;
import java.util.UUID;

import app.howuliking.generated.model.ModerationCaseSource;
import app.howuliking.generated.model.ModerationEvidence;
import app.howuliking.generated.model.ReportReview;
import app.howuliking.generated.model.ReportSubmission;
import app.howuliking.media.MediaService;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.ObjectMapper;
import org.springframework.stereotype.Service;

@Service
class ReportReviews {
    private final JdbcClient jdbc;
    private final ModerationAccess access;
    private final MediaService media;
    private final ObjectMapper json;
    private final ReviewDesk desk;
    private final TransactionTemplate transactions;

    ReportReviews(JdbcClient jdbc,
            ModerationAccess access,
            MediaService media,
            ObjectMapper json,
            ReviewDesk desk,
            TransactionTemplate transactions) {
        this.jdbc = jdbc;
        this.access = access;
        this.media = media;
        this.json = json;
        this.desk = desk;
        this.transactions = transactions;
    }

    private static final int REVIEW_SUBMISSIONS = 100;
    record ReviewMaterial(String targetType, ReportReview preview, UUID asset, boolean approved, String evidence,
                                  UUID owner, long revision) {
        String fingerprint(ObjectMapper json) {
            return json.writeValueAsString(Arrays.asList(owner,revision,asset,preview.getTitle(),preview.getDescription(),
                    preview.getQuestions(),preview.getAvailable(),evidence));
        }
    }

    // Scope every private field to the target of one currently visible report.
    ReviewMaterial reviewMaterial(UUID id, boolean includeEvidence) {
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
                    select t.name, coalesce(t.description, ''), t.prompts, null::uuid, t.owner_id, t.text_moderation_result, null::integer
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
                """.formatted(ReportQueue.QUEUE_FILTER)).param("report", id).param("evidence", includeEvidence)
                .param("singleOwner", access.singleOwner()).param("repeatedOnly", access.repeatedReportsOnly())
                .query((row, index) -> {
                    String title = row.getString("title");
                    UUID asset = row.getObject("asset", UUID.class);
                    var preview = title == null
                            ? new ReportReview(false, "", "", List.of(), false, false)
                            : new ReportReview(true, title, row.getString("description"),
                                Arrays.asList((String[]) row.getArray("questions").getArray()), asset != null,
                                row.getBoolean("thumbnail"));
                    boolean photo = row.getBoolean("round_photo");
                    preview.roundPhoto(photo).canRemoveSharedPhoto(photo && access.async() && asset != null);
                    preview.source(row.getBoolean("model_flag") ? ModerationCaseSource.MODEL_FLAG : ModerationCaseSource.REPORT)
                            .recipientCount(row.getObject("recipient_count", Integer.class));
                    return new ReviewMaterial(row.getString("target_type"), preview, asset, row.getBoolean("approved_upload"), row.getString("evidence"),
                            row.getObject("owner_id", UUID.class),row.getLong("revision"));
                }).optional().orElseThrow(ReportQueue::unavailableReport);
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
                        row.getObject("created_at", OffsetDateTime.class)).category(ReportQueue.reportCategory(row.getString("category"))),
                        row.getBoolean("more")))
                .list();
        preview.submissions(rows.stream().map(ReviewedSubmission::submission).toList())
                .moreSubmissions(!rows.isEmpty() && rows.getFirst().moreSubmissions());
        return rows.stream().map(ReviewedSubmission::id).toList();
    }

    record CaseDetail(String targetType, ReportReview preview) {}

    @Transactional
    CaseDetail reviewCase(UUID id) {
        UUID moderator = access.lockReviewer();
        var material = reviewMaterial(id, true);
        if (material.evidence() != null) {
            material.preview().evidence(json.readValue(material.evidence(), ModerationEvidence.class));
        }
        List<UUID> members = List.of(id);
        if (access.singleOwner() && material.preview().getSource() == ModerationCaseSource.REPORT) {
            members = includeReportSubmissions(material.preview(), id, moderator);
        } else {
            recordAccess(id, moderator, "review");
        }
        material.preview().reviewBatchId(desk.snapshot(id,moderator,members,material.fingerprint(json)));
        return new CaseDetail(material.targetType(), material.preview());
    }

    byte[] photo(UUID id, boolean thumbnail) {
        UUID moderator = access.requireModerator();
        var material = transactions.execute(status -> {
            access.lockActiveModerator(moderator);
            var current = reviewMaterial(id, false);
            if (current.asset() == null || (thumbnail && !current.preview().getHasThumbnail())) throw ReportQueue.unavailableReport();
            recordAccess(id, moderator, thumbnail ? "thumbnail" : "detail");
            return current;
        });
        byte[] bytes = media.readAuthorizedObject(material.asset(), thumbnail, material.approved());
        transactions.executeWithoutResult(status -> {
            access.lockActiveModerator(moderator);
            var current = reviewMaterial(id, false);
            if (!material.asset().equals(current.asset()) || material.approved() != current.approved()) throw ReportQueue.unavailableReport();
        });
        return bytes;
    }
}
