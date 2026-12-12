package app.howuliking;

import java.time.OffsetDateTime;
import java.util.UUID;
import app.howuliking.activity.ActivityWriter;
import app.howuliking.generated.model.AppealMaterial;
import app.howuliking.generated.model.ReviewBacklog;
import app.howuliking.generated.model.ReviewEntry;
import app.howuliking.media.MediaService;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;

@Service
class AppealReviews {
    private final JdbcClient jdbc;
    private final ActivityWriter activity;
    private final ModerationController moderation;
    private final MediaService media;
    private final TransactionTemplate transactions;

    AppealReviews(JdbcClient jdbc, ActivityWriter activity, ModerationController moderation, MediaService media, TransactionTemplate transactions) {
        this.jdbc=jdbc;
        this.activity = activity;
        this.moderation=moderation;
        this.media=media;
        this.transactions=transactions;
    }

    @Transactional
    ReviewBacklog queue() {
        moderation.lockReviewer();
        var appeals = jdbc.sql("""
                select id,surface,appealed_at from moderation_reviews where appealed_at is not null and resolution is null
                order by appealed_at,id limit 100
                """).query(AppealReviews::entry).list();
        var exhausted = jdbc.sql("""
                select id,surface,coalesce(decided_at,due_at) from moderation_reviews where state='EXHAUSTED'
                order by decided_at,id limit 100
                """).query(AppealReviews::entry).list();
        return new ReviewBacklog(appeals, exhausted);
    }

    private static ReviewEntry entry(java.sql.ResultSet row, int i) throws java.sql.SQLException {
        return new ReviewEntry(row.getObject(1,UUID.class),row.getString(2),row.getObject(3,OffsetDateTime.class));
    }

    @Transactional
    AppealMaterial detail(UUID id) {
        var reviewer=moderation.lockReviewer();
        var record=jdbc.sql("""
                select id,surface,reason,explanation,reviewed_text::text as wording,evidence::text as evidence,
                       resolution,resolution_note,(review_asset is not null or surface in ('PHOTO','AVATAR')) as has_photo
                from moderation_reviews where id=:id and appealed_at is not null
                """).param("id",id).query((r,i) -> new AppealMaterial(id,r.getString("surface"),r.getBoolean("has_photo"))
                .reason(r.getString("reason")).explanation(r.getString("explanation")).wording(r.getString("wording"))
                .evidence(r.getString("evidence")).resolution(r.getString("resolution")).resolutionNote(r.getString("resolution_note")))
                .optional().orElseThrow(CreatorDecisions::unavailable);
        audit(id,reviewer,"review");
        return record;
    }

    byte[] photo(UUID id) {
        var asset = transactions.execute(tx -> {
            var reviewer=moderation.lockReviewer();
            var target=photoTarget(id);
            audit(id,reviewer,"photo");
            return target;
        });
        var bytes=media.readAuthorizedObject(asset.id(),false,asset.approved());
        transactions.executeWithoutResult(tx -> {
            moderation.lockReviewer();
            if (!asset.equals(photoTarget(id))) throw CreatorDecisions.unavailable();
        });
        return bytes;
    }

    private record Photo(UUID id, boolean approved) {}

    private Photo photoTarget(UUID id) {
        return jdbc.sql("""
                select m.id,m.approved_upload from moderation_reviews v join media_assets m
                  on m.id=coalesce(v.review_asset,v.target_id) and m.owner_id=v.owner_id and m.ready
                join active_profiles a on a.id=v.owner_id
                where v.id=:id and v.appealed_at is not null and v.resolution is null and (v.review_asset is not null or v.surface in ('PHOTO','AVATAR'))
                """).param("id",id).query((r,i) -> new Photo(r.getObject(1,UUID.class),r.getBoolean(2))).optional()
                .orElseThrow(CreatorDecisions::unavailable);
    }

    static boolean validDecision(String outcome, String reason) {
        return ("UPHELD".equals(outcome) || "OVERTURNED".equals(outcome))
                && reason != null && !reason.isBlank() && reason.length() <= 1000;
    }

    @Transactional
    void resolve(UUID id, String outcome, String reason) {
        UUID reviewer=moderation.lockReviewer();
        if (!validDecision(outcome, reason))
            throw new ApiFailure(HttpStatus.BAD_REQUEST,"APPEAL_DECISION_INVALID","Choose a decision and give a short reason.");
        var owner=jdbc.sql("""
                update moderation_reviews set resolution=:outcome,resolution_note=:reason,
                    reviewer_id=:reviewer,resolved_at=clock_timestamp()
                where id=:id and appealed_at is not null and resolution is null
                and exists(select from moderation_appeal_access where review_id=:id and reviewer_id=:reviewer and surface='review')
                returning owner_id
                """).param("outcome",outcome).param("reason",reason.strip()).param("reviewer",reviewer)
                .param("id",id).query(UUID.class).optional().orElseThrow(CreatorDecisions::unavailable);
        activity.add(owner, "MODERATION_APPEAL_RESULT", id);
    }

    @Transactional
    boolean retry(UUID id) {
        moderation.lockReviewer();
        int updated = jdbc.sql("""
                update moderation_reviews set state='QUEUED',attempts=0,due_at=now(),decided_at=null,evidence=null
                where id=:id and state='EXHAUSTED'
                """).param("id",id).update();
        return updated == 1;
    }

    private void audit(UUID id, UUID reviewer, String surface) {
        jdbc.sql("insert into moderation_appeal_access(review_id,reviewer_id,surface) values(:id,:reviewer,:surface)")
                .param("id",id).param("reviewer",reviewer).param("surface",surface).update();
    }
}
