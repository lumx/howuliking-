package app.howuliking;

import java.util.List;
import app.howuliking.generated.model.ModerationEvidence;
import app.howuliking.generated.model.ModerationPhotoEvidence;
import app.howuliking.generated.model.ModerationTextEvidence;
import tools.jackson.databind.ObjectMapper;
import java.util.UUID;
import app.howuliking.activity.ActivityWriter;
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
    private final ActivityWriter activity;
    private final ModerationController moderation;
    private final MediaService media;
    private final TransactionTemplate transactions;
    private final ObjectMapper json;

    AppealConsole(ObjectMapper json, JdbcClient jdbc, ActivityWriter activity, ModerationController moderation, MediaService media, TransactionTemplate transactions) {
        this.json=json;
        this.jdbc=jdbc;
        this.activity = activity;
        this.moderation=moderation;
        this.media=media;
        this.transactions=transactions;
    }

    @ModelAttribute
    void csrf(CsrfToken token) { token.getToken(); }

    @GetMapping
    @Transactional
    String queue(@RequestParam(required=false) String retry, @RequestParam(defaultValue="0") int page, @RequestParam(defaultValue="0") int checks, Model model) {
        moderation.lockReviewer();
        model.addAttribute("retry",retry);
        var appeals = jdbc.sql("""
                select id,surface,reason,appealed_at from moderation_reviews where appealed_at is not null and resolution is null
                order by appealed_at,id limit 26 offset :offset
                """).param("offset",25L*Math.max(page,0)).query().listOfRows();
        var exhausted = jdbc.sql("""
                select id,surface,attempts,due_at from moderation_reviews where state='EXHAUSTED'
                order by due_at,id limit 26 offset :offset
                """).param("offset",25L*Math.max(checks,0)).query().listOfRows();
        model.addAttribute("appeals",appeals.stream().limit(25).toList()).addAttribute("page",page)
                .addAttribute("moreAppeals",appeals.size()>25).addAttribute("checks",checks)
                .addAttribute("exhausted",exhausted.stream().limit(25).toList()).addAttribute("moreChecks",exhausted.size()>25);
        return "moderation";
    }

    record Wording(String title, String description, List<String> questions) {}

    @GetMapping("/{id}")
    @Transactional
    String detail(@PathVariable UUID id, Model model) {
        var reviewer=moderation.lockReviewer();
        var record=jdbc.sql("""
                select id,surface,reason,explanation,appealed_at,decided_at,source_report,reviewed_text::text as wording,evidence::text as evidence,
                       resolution,resolution_note,(review_asset is not null or surface in ('PHOTO','AVATAR')) as has_photo
                from moderation_reviews where id=:id and appealed_at is not null
                """).param("id",id).query(new org.springframework.jdbc.core.ColumnMapRowMapper()).optional();
        var item=record.orElseThrow(CreatorDecisions::unavailable);
        model.addAttribute("appeal",item);
        if (item.get("wording") instanceof String text)
            model.addAttribute("wording",json.readValue(text,Wording.class));
        if (item.get("evidence") instanceof String raw) {
            try {
                var evidence = item.get("source_report") != null ? json.readValue(raw,ModerationEvidence.class)
                        : List.of("PHOTO","AVATAR").contains(item.get("surface"))
                        ? new ModerationEvidence().photo(json.readValue(raw,ModerationPhotoEvidence.class))
                        : new ModerationEvidence().text(json.readValue(raw,ModerationTextEvidence.class));
                model.addAttribute("checksEvidence",evidence)
                        .addAttribute("checksVerdict",ModerationWebController.verdictDetails(evidence));
            } catch (tools.jackson.core.JacksonException invalid) {
                // Leave the reviewed wording and the explicit unavailable state visible for older evidence.
            }
        }
        audit(id,reviewer,"review");
        return "moderation";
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
    String resolve(@PathVariable UUID id, @RequestParam String outcome, @RequestParam String reason, Model model, jakarta.servlet.http.HttpServletResponse response) {
        UUID reviewer=moderation.lockReviewer();
        if (!List.of("UPHELD","OVERTURNED").contains(outcome) || reason.isBlank() || reason.length()>1000) {
            response.setStatus(400);
            model.addAttribute("error","Choose a decision and give a short reason.").addAttribute("previousReason",reason);
            return detail(id,model);
        }
        var owner=jdbc.sql("""
                update moderation_reviews set resolution=:outcome,resolution_note=:reason,
                    reviewer_id=:reviewer,resolved_at=clock_timestamp()
                where id=:id and appealed_at is not null and resolution is null
                and exists(select from moderation_appeal_access where review_id=:id and reviewer_id=:reviewer and surface='review')
                returning owner_id
                """).param("outcome",outcome).param("reason",reason.strip()).param("reviewer",reviewer)
                .param("id",id).query(UUID.class).optional().orElseThrow(CreatorDecisions::unavailable);
        activity.add(owner, "MODERATION_APPEAL_RESULT", id);
        return "redirect:" + ModerationWebAccess.PATH + "/appeals/" + id;
    }

    @PostMapping("/{id}/retry")
    @Transactional
    String retry(@PathVariable UUID id) {
        moderation.lockReviewer();
        int changed = jdbc.sql("update moderation_reviews set state='QUEUED',attempts=0,due_at=now() where id=:id and state='EXHAUSTED'")
                .param("id",id).update();
        return "redirect:" + ModerationWebAccess.PATH + "/appeals?retry=" + (changed==1 ? "queued" : "changed") + "#checks";
    }

    private void audit(UUID id, UUID reviewer, String surface) {
        jdbc.sql("insert into moderation_appeal_access(review_id,reviewer_id,surface) values(:id,:reviewer,:surface)")
                .param("id",id).param("reviewer",reviewer).param("surface",surface).update();
    }
}
