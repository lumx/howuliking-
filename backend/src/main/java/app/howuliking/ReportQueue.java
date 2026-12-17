package app.howuliking;

import java.time.OffsetDateTime;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.List;
import java.util.UUID;

import app.howuliking.generated.model.ModerationEvidence;
import app.howuliking.generated.model.ModerationFlag;
import app.howuliking.generated.model.ModerationFlagPage;
import app.howuliking.generated.model.ModerationFlagTargetType;
import app.howuliking.generated.model.QueueReport;
import app.howuliking.generated.model.ReportCategory;
import app.howuliking.generated.model.ReportPage;
import app.howuliking.media.ModerationTextRules;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.ObjectMapper;
import org.springframework.stereotype.Service;

@Service
class ReportQueue {
    private final JdbcClient jdbc;
    private final ModerationAccess access;
    private final ModerationTextRules textRules;
    private final ObjectMapper json;

    ReportQueue(JdbcClient jdbc,
            ModerationAccess access,
            ModerationTextRules textRules,
            ObjectMapper json) {
        this.jdbc = jdbc;
        this.access = access;
        this.textRules = textRules;
        this.json = json;
    }

    private static final String URGENT_CURSOR_PREFIX = "urgent~";
    static final String QUEUE_FILTER = """
            r.resolved_at is null and (
              (r.observation_key is not null and :singleOwner and exists (
                select 1 from moderation_reviewable_flags f where f.id=r.observation_key))
              or (r.observation_key is null and (:singleOwner or not :repeatedOnly or (r.created_at > now() - interval '90 days' and exists (
                select 1 from reports other where other.target_type=r.target_type and other.target_id=r.target_id
                    and other.observation_key is null and other.reporter_id <> r.reporter_id
                    and other.created_at > now() - interval '90 days')))))
            """;

    enum QueueSource { ALL, REPORTS, FLAGS, URGENT, FOLLOW_UP }

    @Transactional
    ReportPage casePage(String cursor, QueueSource source) {
        access.lockReviewer();
        boolean urgentPage = access.singleOwner() && cursor != null && cursor.startsWith(URGENT_CURSOR_PREFIX);
        var anchor = queueAnchor(urgentPage ? cursor.substring(URGENT_CURSOR_PREFIX.length()) : cursor);
        var rows = queueReports(anchor, urgentPage, PageSizes.REPORTS + 1, source);
        var size = Math.min(rows.size(), PageSizes.REPORTS);
        var page = new ReportPage(rows.subList(0, size)).modelFlagsEnabled(access.singleOwner()).textRulesEnabled(textRules.enabled());
        if (size < rows.size()) {
            var last = rows.get(size - 1);
            String prefix = access.singleOwner() && Boolean.TRUE.equals(last.getUrgent()) ? URGENT_CURSOR_PREFIX : "";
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
                """.formatted(QUEUE_FILTER)).param("singleOwner", access.singleOwner()).param("repeatedOnly", access.repeatedReportsOnly())
                .param("time", anchor == null ? null : anchor.time()).param("id", anchor == null ? null : anchor.id())
                .param("source", source.name()).param("priority", urgentPage ? 0 : 1).param("limit", limit)
                .query((row, index) -> report(row, index)
                        .category(reportCategory(row.getString("category"))).urgent(row.getBoolean("urgent")).roundPhoto(row.getBoolean("round_photo"))
                        .reporterCount(row.getObject("reporter_count", Integer.class))).list();
    }

    static ReportCategory reportCategory(String category) {
        return category == null ? null : ReportCategory.valueOf(category);
    }

    private static PageAnchor queueAnchor(String cursor) {
        return PageAnchor.optional(cursor == null || cursor.isBlank() ? null : cursor, "Refresh the report queue.");
    }

    private static QueueReport report(ResultSet row, int index) throws SQLException {
        return new QueueReport(row.getObject("id", UUID.class), row.getString("target_type"),
                row.getObject("target_id", UUID.class), row.getString("reason"),
                row.getObject("created_at", OffsetDateTime.class));
    }

    @Transactional
    ModerationFlagPage flagPage(String cursor, boolean unopenedOnly) {
        access.requireFlagOwner();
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

    @Transactional
    QueueReport openModerationFlag(UUID id) {
        UUID owner = access.requireFlagOwner();
        // A unique finding version keeps concurrent clicks and uncertain-response retries on the same case.
        jdbc.sql("""
                insert into reports(reporter_id,target_type,target_id,reason,observation_key)
                select :owner, target_type, target_id, 'Owner review of a moderation flag', id
                from moderation_reviewable_flags where id=:id
                on conflict (observation_key) where observation_key is not null do nothing
                """).param("owner", owner).param("id", id).update();
        return jdbc.sql("""
                select r.id, r.target_type, r.target_id, r.reason, r.created_at from reports r
                join moderation_reviewable_flags f on f.id=r.observation_key and r.observation_key is not null
                where f.id=:id and r.resolved_at is null
                """).param("id",id).query(ReportQueue::report)
                .optional().orElseThrow(ReportQueue::unavailableReport);
    }

    static ApiFailure unavailableReport() {
        return new ApiFailure(HttpStatus.NOT_FOUND, "REPORT_UNAVAILABLE", "This report is unavailable.");
    }

}
