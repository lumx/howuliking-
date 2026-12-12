package app.howuliking;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.UUID;
import app.howuliking.generated.api.CreatorModerationApi;
import app.howuliking.generated.model.CreatorAppealInput;
import app.howuliking.generated.model.CreatorDecision;
import app.howuliking.generated.model.CreatorWarning;
import org.springframework.http.*;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.RestController;

@RestController
class CreatorDecisions implements CreatorModerationApi {
    private static final String OWNED = """
            select v.*, case when moderation_round_visible(post.id,post.asset_id) then post.id end as round_id, post.title as round_title
            from moderation_reviews v join active_profiles owner on owner.id=v.owner_id
            left join lateral (
                select r.id,r.title,r.asset_id from rounds r where r.owner_id=v.owner_id and r.status<>'DELETED'
                    and ((v.surface='ROUND' and r.id=v.target_id) or (v.surface='PHOTO' and r.asset_id=v.target_id))
                order by moderation_round_visible(r.id,r.asset_id) desc, r.created_at desc,r.id limit 1
            ) post on true
            where v.owner_id=:owner and v.state='REMOVED'
            """;
    private final JdbcClient jdbc;

    CreatorDecisions(JdbcClient jdbc) { this.jdbc = jdbc; }

    @Override
    public ResponseEntity<List<CreatorWarning>> listMyModerationWarnings() {
        return privateResponse(jdbc.sql("""
                select w.id, w.issued_at, w.message from creator_warnings w
                join accounts a on a.id=w.owner_id and a.deleted_at is null and a.suspended_at is null
                where w.owner_id=:owner order by issued_at desc,w.id limit 100
                """).param("owner", CurrentAccount.id()).query((row, i) -> new CreatorWarning(
                row.getObject(1, UUID.class), row.getObject(2, OffsetDateTime.class), row.getString(3))).list());
    }

    @Override
    public ResponseEntity<List<CreatorDecision>> listMyModerationDecisions(String cursor) {
        PageAnchor after;
        try {
            after = cursor == null ? null : PageAnchor.parse(cursor);
        } catch (IllegalArgumentException | java.time.DateTimeException invalid) {
            throw new ApiFailure(HttpStatus.BAD_REQUEST, "INVALID_CURSOR", "Invalid decision cursor.");
        }
        var query = jdbc.sql(OWNED + (after == null ? "" : """
                and (v.decided_at < :time or (v.decided_at = :time and v.id > :id))
                """) + " order by v.decided_at desc,v.id limit 101").param("owner",CurrentAccount.id());
        if (after != null) query.param("time", after.time()).param("id", after.id());
        var rows = query.query(CreatorDecisions::decision).list();
        if (rows.size() <= 100) return privateResponse(rows);
        var last = rows.get(99);
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
                .header("X-Next-Cursor", new PageAnchor(last.getDecidedAt(), last.getId()).encode())
                .body(rows.subList(0,100));
    }

    @Override
    public ResponseEntity<CreatorDecision> getMyModerationDecision(UUID id) {
        return privateResponse(owned(id, false));
    }

    @Override
    @Transactional
    public ResponseEntity<CreatorDecision> appealMyModerationDecision(UUID id, CreatorAppealInput input) {
        var current = owned(id, true);
        if (current.getState() != CreatorDecision.StateEnum.REMOVED) return privateResponse(current);
        String note = input.getExplanation() == null ? null : input.getExplanation().strip();
        if (note != null && note.length()>1000) throw new ApiFailure(HttpStatus.BAD_REQUEST,"APPEAL_TOO_LONG",
                "Use 1,000 characters or fewer.");
        int updated = jdbc.sql("""
                update moderation_reviews set appealed_at=clock_timestamp(), explanation=:note
                where id=:id and appeal_until>clock_timestamp() and appealed_at is null
                """).param("note",note).param("id",id).update();
        if (updated==0) throw new ApiFailure(HttpStatus.CONFLICT,"APPEAL_CLOSED","The appeal window has ended.");
        return privateResponse(owned(id,false));
    }

    private CreatorDecision owned(UUID id, boolean lock) {
        return jdbc.sql(OWNED + " and v.id=:id" + (lock ? " for update of v" : ""))
                .param("id",id).param("owner",CurrentAccount.id()).query(CreatorDecisions::decision)
                .optional().orElseThrow(CreatorDecisions::unavailable);
    }

    private static CreatorDecision decision(ResultSet row, int i) throws SQLException {
        var resolution = row.getString("resolution");
        var state = resolution != null ? CreatorDecision.StateEnum.valueOf(resolution)
                : row.getObject("appealed_at") == null ? CreatorDecision.StateEnum.REMOVED : CreatorDecision.StateEnum.PENDING;
        return new CreatorDecision(row.getObject("id",UUID.class),
                CreatorDecision.SurfaceEnum.valueOf(row.getString("surface")),row.getString("reason"),
                row.getObject("decided_at",OffsetDateTime.class),row.getObject("appeal_until",OffsetDateTime.class),state)
                .resolution(row.getString("resolution_note")).roundId(row.getObject("round_id", UUID.class))
                .roundTitle(row.getString("round_title"));
    }

    @org.springframework.scheduling.annotation.Scheduled(fixedDelay=3_600_000, initialDelay=60_000)
    @Transactional
    void purgeExpiredEvidence() {
        // Keep the disposition so an expired appeal cannot release a still-active hold.
        jdbc.sql("""
                with due as materialized (
                    select id,surface,target_id,revision,evidence,source_report from moderation_reviews
                    where (evidence is not null or reviewed_text is not null or explanation is not null or review_asset is not null)
                      and coalesce(resolved_at,decided_at)<now()-interval '90 days'
                      and (appealed_at is null or resolved_at is not null)
                    order by coalesce(resolved_at,decided_at),id limit 256 for update skip locked
                ), clear_round as (
                    update rounds r set text_moderation_result=null,text_moderation_at=null from due d
                    where d.source_report is null and d.surface='ROUND' and d.target_id=r.id
                      and r.text_moderation_result=d.evidence
                ), clear_template as (
                    update templates t set text_moderation_result=null,text_moderation_at=null from due d
                    where d.source_report is null and d.surface='TEMPLATE' and d.target_id=t.id and d.revision=t.edit_revision
                      and t.text_moderation_result=d.evidence
                ), clear_asset as (
                    -- Keep the bounded gate outcomes and thumbnail provenance used by legacy asset reuse.
                    update media_assets m set moderation_result=jsonb_strip_nulls(jsonb_build_object(
                        'version',1,'mode','observe','variants',jsonb_build_object(
                            'main',jsonb_build_object('openModerate',jsonb_build_object(
                                'outcome',d.evidence #> '{variants,main,openModerate,outcome}')),
                            'thumbnail',case when d.evidence #> '{variants,thumbnail}' is not null then
                                jsonb_build_object('derivedFrom',d.evidence #> '{variants,thumbnail,derivedFrom}',
                                    'sameAs',d.evidence #> '{variants,thumbnail,sameAs}') ||
                                case when d.evidence #> '{variants,thumbnail,openModerate,outcome}' is not null then
                                    jsonb_build_object('openModerate',jsonb_build_object(
                                        'outcome',d.evidence #> '{variants,thumbnail,openModerate,outcome}'))
                                else '{}'::jsonb end end)))
                    from due d
                    where d.source_report is null and d.surface in ('PHOTO','AVATAR')
                      and d.target_id=m.id and m.moderation_result=d.evidence
                )
                update moderation_reviews v set evidence=null, reviewed_text=null, explanation=null, review_asset=null
                from due where v.id=due.id
                """).update();
        jdbc.sql("delete from moderation_appeal_access where accessed_at<now()-interval '90 days'").update();
    }

    static ApiFailure unavailable() {
        return new ApiFailure(HttpStatus.NOT_FOUND,"DECISION_UNAVAILABLE","This decision is unavailable.");
    }

    private static <T> ResponseEntity<T> privateResponse(T value) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(value);
    }
}
