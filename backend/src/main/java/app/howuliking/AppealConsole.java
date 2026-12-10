package app.howuliking;

import java.util.List;
import java.util.UUID;
import app.howuliking.media.MediaService;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.http.*;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.security.web.csrf.CsrfToken;
import org.springframework.stereotype.Controller;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.ui.Model;
import org.springframework.web.bind.annotation.*;

@Controller
@ConditionalOnProperty(name="rating.moderation.web.enabled", havingValue="true")
@RequestMapping(ModerationWebAccess.PATH + "/appeals")
class AppealConsole {
    private final JdbcClient jdbc;
    private final ModerationController moderation;
    private final MediaService media;
    private final TransactionTemplate transactions;

    AppealConsole(JdbcClient jdbc, ModerationController moderation, MediaService media, TransactionTemplate transactions) {
        this.jdbc=jdbc;
        this.moderation=moderation;
        this.media=media;
        this.transactions=transactions;
    }

    @ModelAttribute
    void csrf(CsrfToken token) { token.getToken(); }

    @GetMapping
    @Transactional
    String queue(Model model) {
        moderation.lockReviewer();
        model.addAttribute("appeals",jdbc.sql("""
                select id,surface,appealed_at from moderation_reviews where appealed_at is not null and resolution is null
                order by appealed_at,id limit 100
                """).query().listOfRows());
        model.addAttribute("exhausted",jdbc.sql("""
                select id,surface from moderation_reviews where state='EXHAUSTED' order by due_at,id limit 100
                """).query().listOfRows());
        return "moderation-appeals";
    }

    @GetMapping("/{id}")
    @Transactional
    String detail(@PathVariable UUID id, Model model) {
        var reviewer=moderation.lockReviewer();
        var record=jdbc.sql("""
                select id,surface,reason,explanation,reviewed_text::text as wording,evidence::text as evidence,
                       resolution,resolution_note,(review_asset is not null or surface in ('PHOTO','AVATAR')) as has_photo
                from moderation_reviews where id=:id and appealed_at is not null
                """).param("id",id).query(new org.springframework.jdbc.core.ColumnMapRowMapper()).optional();
        model.addAttribute("appeal",record.orElseThrow(CreatorDecisions::unavailable));
        audit(id,reviewer,"review");
        return "moderation-appeals";
    }

    @GetMapping("/{id}/photo")
    ResponseEntity<byte[]> photo(@PathVariable UUID id) {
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
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).contentType(MediaType.IMAGE_JPEG).body(bytes);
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

    @PostMapping("/{id}/resolve")
    @Transactional
    String resolve(@PathVariable UUID id, @RequestParam String outcome, @RequestParam String reason) {
        UUID reviewer=moderation.lockReviewer();
        if (!List.of("UPHELD","OVERTURNED").contains(outcome) || reason.isBlank() || reason.length()>1000)
            throw new ApiFailure(HttpStatus.BAD_REQUEST,"APPEAL_DECISION_INVALID","Choose a decision and give a short reason.");
        var owner=jdbc.sql("""
                update moderation_reviews set resolution=:outcome,resolution_note=:reason,
                    reviewer_id=:reviewer,resolved_at=clock_timestamp()
                where id=:id and appealed_at is not null and resolution is null
                and exists(select from moderation_appeal_access where review_id=:id and reviewer_id=:reviewer and surface='review')
                returning owner_id
                """).param("outcome",outcome).param("reason",reason.strip()).param("reviewer",reviewer)
                .param("id",id).query(UUID.class).optional().orElseThrow(CreatorDecisions::unavailable);
        jdbc.sql("""
                insert into activity_items(user_id,kind,entity_id) values(:owner,'MODERATION_APPEAL_RESULT',:id)
                on conflict do nothing
                """).param("owner",owner).param("id",id).update();
        return "redirect:" + ModerationWebAccess.PATH + "/appeals/" + id;
    }

    @PostMapping("/{id}/retry")
    @Transactional
    String retry(@PathVariable UUID id) {
        moderation.lockReviewer();
        jdbc.sql("update moderation_reviews set state='QUEUED',attempts=0,due_at=now() where id=:id and state='EXHAUSTED'")
                .param("id",id).update();
        return "redirect:" + ModerationWebAccess.PATH + "/appeals";
    }

    private void audit(UUID id, UUID reviewer, String surface) {
        jdbc.sql("insert into moderation_appeal_access(review_id,reviewer_id,surface) values(:id,:reviewer,:surface)")
                .param("id",id).param("reviewer",reviewer).param("surface",surface).update();
    }
}
