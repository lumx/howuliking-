package app.howuliking;

import java.util.UUID;
import app.howuliking.activity.ActivityWriter;

import app.howuliking.generated.model.ModerationEvidence;
import app.howuliking.generated.model.ReportResolution;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.ObjectMapper;
import org.springframework.stereotype.Service;

@Service
class ReportDecisions {
    private final JdbcClient jdbc;
    private final ModerationAccess access;
    private final AccountDeletionService deletions;
    private final ActivityWriter activity;
    private final ReportReviews reviews;
    private final ReviewDecisionMetrics decisionMetrics;
    private final ReviewDesk desk;
    private final ObjectMapper json;

    ReportDecisions(JdbcClient jdbc,
            ModerationAccess access,
            AccountDeletionService deletions,
            ActivityWriter activity,
            ReportReviews reviews,
            ReviewDecisionMetrics decisionMetrics,
            ReviewDesk desk,
            ObjectMapper json) {
        this.jdbc = jdbc;
        this.access = access;
        this.deletions = deletions;
        this.activity = activity;
        this.reviews = reviews;
        this.decisionMetrics = decisionMetrics;
        this.desk = desk;
        this.json = json;
    }

    record Resolution(ReportResolution.ActionEnum action, UUID reviewBatchId, String policyReason,
            boolean removeSharedPhoto) {}

    @Transactional
    void decide(UUID id, Resolution payload, ReviewDesk.Decision decision) {
        UUID moderator = access.requireModerator();
        var target = jdbc.sql("""
                select target_type, target_id, observation_key, round_photo
                from reports r where r.id = :id and %s
                """.formatted(ReportQueue.QUEUE_FILTER)).param("singleOwner", access.singleOwner()).param("repeatedOnly", access.repeatedReportsOnly()).param("id", id)
                .query((row, index) -> new Target(row.getString(1), row.getObject(2, UUID.class), row.getObject(3, UUID.class), row.getBoolean(4))).optional()
                .orElseThrow(ReportQueue::unavailableReport);
        if (decision.reason()!=null && decision.action()==ReviewDesk.Action.REMOVE
                && decision.suspensionConfirmed() != "ACCOUNT".equals(target.type())) throw ReviewDesk.stale();
        if (payload.action() == ReportResolution.ActionEnum.REMOVE && "ACCOUNT".equals(target.type())) {
            deletions.lockDeletion();
        }
        access.lockActiveModerator(moderator);
        var evidence = target.observationKey() == null ? null : lockCurrentFinding(target);
        boolean remove = decision.action()==ReviewDesk.Action.REMOVE;
        boolean sharedPhoto = payload.removeSharedPhoto();
        if (sharedPhoto && !(remove && access.async() && target.photo() && "ROUND".equals(target.type()))) {
            throw new ApiFailure(HttpStatus.BAD_REQUEST, "INVALID_REMOVAL_SCOPE", "Review the reported photo first.");
        }
        UUID sharedAsset = sharedPhoto ? lockSharedPhoto(id, target, moderator) : null;
        String table = switch (target.type()) {
            case "ROUND" -> "rounds";
            case "TEMPLATE" -> "templates";
            case "AVATAR" -> "media_assets";
            case "ACCOUNT" -> "accounts";
            default -> throw ReportQueue.unavailableReport();
        };
        jdbc.sql("select id from "+table+" where id=:id for update").param("id",target.id()).query(UUID.class).optional();
        var material = reviews.reviewMaterial(id, true);
        if (decision.reason()!=null && (decision.action()==ReviewDesk.Action.REMOVE_AVATAR ||
                (decision.action()==ReviewDesk.Action.REMOVE && !"ACCOUNT".equals(target.type())))
                && (payload.policyReason()==null || payload.policyReason().isBlank()))
            throw new ApiFailure(HttpStatus.BAD_REQUEST,"INVALID_POLICY_REASON","Explain the restriction to the creator.");
        var selected = desk.members(id,moderator,payload.reviewBatchId(),material.fingerprint(json));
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
            return;
        }
        if (decision.action()==ReviewDesk.Action.WARN) desk.warn(event,material.owner(),payload.policyReason());
        if (decision.action()==ReviewDesk.Action.REMOVE_AVATAR) {
            if (!"ACCOUNT".equals(target.type()) || material.asset()==null) throw ReviewDesk.stale();
            holdReportedContent(id,new Target("AVATAR",material.asset(),null,false),payload.policyReason(),moderator,null);
        } else if (remove && (access.async() || payload.reviewBatchId()!=null) && !"ACCOUNT".equals(target.type())) {
            holdReportedContent(id, target, payload.policyReason(), moderator, sharedAsset);
        } else if (remove) {
            if (!Boolean.TRUE.equals(material.preview().getAvailable()) || target.id().equals(moderator)) throw ReportQueue.unavailableReport();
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
            decisionMetrics.recordAfterCommit(payload.action(), categories, evidence);
    }

    private UUID lockSharedPhoto(UUID report, Target target, UUID reviewer) {
        // Match asset reuse and the automatic worker's lock order. Recheck the attachment under the locks.
        UUID sharedAsset = jdbc.sql("""
                select m.id from rounds r join media_assets m on m.id=r.asset_id and m.owner_id=r.owner_id
                where r.id=:round and m.ready and m.kind='ROUND' and exists (
                    select from report_review_access where report_id=:report and moderator_id=:reviewer and surface='review')
                for update of m
                """).param("round",target.id()).param("report",report).param("reviewer",reviewer)
                .query(UUID.class).optional().orElseThrow(ReportQueue::unavailableReport);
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
            default -> throw ReportQueue.unavailableReport();
        };
        record Subject(UUID owner,long revision) {}
        var subject=jdbc.sql(sql).param("id",target.id())
                .query((r,i) -> new Subject(r.getObject(1,UUID.class),r.getLong(2))).optional().orElseThrow(ReportQueue::unavailableReport);
        var material = reviews.reviewMaterial(report, true);
        var preview=material.preview();
        if (!Boolean.TRUE.equals(preview.getAvailable()) || (sharedPhoto && !sharedAsset.equals(material.asset()))) {
            throw ReportQueue.unavailableReport();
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
                .query(UUID.class).optional().orElseThrow(ReportQueue::unavailableReport);
        if ("ROUND".equals(target.type())) {
            jdbc.sql("""
                    select a.id from media_assets a join rounds r on r.asset_id=a.id
                    where r.id=:id for share of a
                    """).param("id", target.id()).query(UUID.class).optional();
        }
        // Recheck the specific content revision after concurrent changes to its target have committed.
        return jdbc.sql("select result::text from moderation_reviewable_flags where id=:id").param("id",target.observationKey())
                .query((row, index) -> json.readValue(row.getString(1), ModerationEvidence.class))
                .optional().orElseThrow(ReportQueue::unavailableReport);
    }

    private record Target(String type, UUID id, UUID observationKey, boolean photo) {}
}
