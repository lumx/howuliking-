package app.howuliking;

import java.time.OffsetDateTime;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import app.howuliking.activity.ActivityWriter;
import app.howuliking.generated.model.ModerationEvidence;
import app.howuliking.generated.model.ModerationRuleMode;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.jdbc.support.SqlArrayValue;
import org.springframework.stereotype.Service;
import tools.jackson.databind.ObjectMapper;

/** Called inside the controller's authorized primary transaction. */
@Service
class ReviewDesk {
    private final JdbcClient jdbc;
    private final ObjectMapper json;
    private final ActivityWriter activity;

    ReviewDesk(JdbcClient jdbc, ObjectMapper json, ActivityWriter activity) {
        this.jdbc = jdbc;
        this.json = json;
        this.activity = activity;
    }

    void beginSnapshot() {
        PrimarySnapshot.begin(jdbc);
    }

    enum Action { DISMISS, REMOVE, WARN, FOLLOW_UP, REMOVE_AVATAR }
    enum Reason {
        ALLOWED("No violation"), INSUFFICIENT("Insufficient evidence"), FALSE_POSITIVE("False positive"),
        SAFETY("Safety concern"), CONSENT("Photo consent"), BULLYING("Bullying or appearance ranking"),
        MISSED("Missed by automated checks"), OTHER("Other policy issue");
        private final String label;
        Reason(String label) { this.label = label; }
        public String label() { return label; }
    }
    record Decision(Action action, Reason reason, String note, Map<String,String> feedback, boolean suspensionConfirmed) {}
    static ApiFailure stale() {
        return new ApiFailure(HttpStatus.CONFLICT, "REVIEW_CHANGED", "This case changed or expired. Reopen it before deciding.");
    }

    UUID snapshot(UUID id, UUID reviewer, List<UUID> members, String fingerprint) {
        return jdbc.sql("""
                insert into review_batches(report_id,reviewer,members,fingerprint)
                values(:id,:reviewer,:members,sha256(convert_to(:fingerprint,'UTF8'))) returning id
                """).param("id", id).param("reviewer", reviewer).param("members", new SqlArrayValue("uuid", members.toArray()))
                .param("fingerprint",fingerprint).query(UUID.class).single();
    }

    List<UUID> members(UUID id, UUID reviewer, UUID batch, String fingerprint) {
        // Older private clients omit the token. Never union memberships from multiple views.
        var rows = jdbc.sql("""
                select distinct members, fingerprint=sha256(convert_to(:fingerprint,'UTF8')) and
                    opened_at>now()-interval '1 hour' as current_view
                from review_batches where report_id=:id and reviewer=:reviewer
                    and (cast(:batch as uuid) is null or id=:batch)
                limit 2
                """).param("id",id).param("reviewer",reviewer).param("batch",batch).param("fingerprint",fingerprint)
                .query((r,i) -> {
                    if (!r.getBoolean(2)) throw stale();
                    return Arrays.asList((UUID[]) r.getArray(1).getArray());
                }).list();
        if (rows.isEmpty()) {
            if (batch != null) throw stale();
            return List.of(id);
        }
        if (rows.size()>1) throw stale();
        return rows.getFirst();
    }

    static Map<String,String> signals(ModerationEvidence evidence) {
        Map<String,String> labels = new LinkedHashMap<>();
        if (evidence == null) return labels;
        var text = evidence.getText();
        if (text != null && text.getMatchedRules() != null) {
            for (var rule : text.getMatchedRules()) {
                if (rule.getMode() == ModerationRuleMode.FLAG)
                    labels.put("rule-" + rule.getId(), "Text rule · " + rule.getName());
            }
        }
        if (text != null && text.getAdditionalProperties()!=null
                && "would_block".equals(text.getAdditionalProperties().get("modelDecision")))
            labels.put("model-wording","Text model · flagged wording");
        if (text != null && text.getOutcome() == app.howuliking.generated.model.ModerationTextOutcome.FLAG && labels.isEmpty())
            labels.put("wording", "Flagged wording");
        if (evidence.getPhoto() != null && evidence.getPhoto().getVariants() != null) {
            evidence.getPhoto().getVariants().forEach((name, variant) -> {
                if (variant == null) return;
                String verdict = variant.getSingGuard();
                if ("gore".equals(verdict) || "sexual_activity".equals(verdict))
                    labels.put(name+"-singguard-"+verdict, "SingGuard · "+name+" · "+verdict.replace('_',' '));
                var gate = variant.getOpenModerate();
                if (gate != null && "flag".equals(gate.getOutcome())) {
                    var categories = gate.getCategories();
                    for (String category : categories == null || categories.isEmpty() ? List.of("flag") : categories)
                        labels.put(name+"-openmoderate-"+category, "OpenModerate · "+name+" · "+category);
                }
            });
        }
        return labels;
    }

    UUID record(UUID report, UUID reviewer, Decision decision, ModerationEvidence evidence) {
        var signals = signals(evidence);
        var ratings = new LinkedHashMap<String,String>();
        for (String key : signals.keySet()) {
            String rating = decision.feedback().getOrDefault(key, "");
            if (!List.of("", "AGREE", "DISAGREE", "UNSURE").contains(rating)) throw stale();
            ratings.put(key, rating);
        }
        if (decision.note().length()>500 || (decision.action()==Action.FOLLOW_UP && decision.note().isBlank()))
            throw new ApiFailure(HttpStatus.BAD_REQUEST,"REVIEW_NOTE","Give a follow-up reason. Notes may contain up to 500 characters.");
        return jdbc.sql("""
                insert into review_events(report_id,reviewer,action,rationale,note,findings)
                values(:id,:reviewer,:action,:reason,:note,cast(:findings as jsonb)) returning id
                """).param("id",report).param("reviewer",reviewer).param("action",decision.action().name())
                .param("reason",decision.reason()==null ? "UNSPECIFIED" : decision.reason().name())
                .param("note",decision.note().strip()).param("findings",json.writeValueAsString(ratings)).query(UUID.class).single();
    }

    void warn(UUID event, UUID owner, String message) {
        if (owner == null || message == null || message.isBlank() || message.length()>500)
            throw new ApiFailure(HttpStatus.BAD_REQUEST,"WARNING_INVALID","Enter a short policy warning for the creator.");
        int written = jdbc.sql("""
                insert into creator_warnings(id,owner_id,message)
                select :event,id,:message from accounts where id=:owner and deleted_at is null and suspended_at is null
                """).param("event",event).param("owner",owner).param("message",message.strip()).update();
        if (written!=1) throw stale();
    }

    Map<String,Object> totals() {
        return jdbc.sql("""
                with open_cases as (
                  select bool_or(category in ('SAFETY_THREAT','PHOTO_WITHOUT_PERMISSION')) as urgent,
                         bool_or(follow_up) as follow_up, min(created_at) as opened
                  from reports r where resolved_at is null and (observation_key is null or exists
                    (select from moderation_reviewable_flags f where f.id=r.observation_key))
                  group by target_type,target_id,observation_key,round_photo
                )
                select count(*) as cases, count(*) filter(where urgent) as urgent,
                    count(*) filter(where follow_up) as followups, min(opened) as oldest,
                    (select count(*) from moderation_reviewable_flags f where not exists
                        (select from reports r where r.observation_key=f.id)) as flags,
                    (select count(*) from moderation_reviews where appealed_at is not null and resolution is null) as appeals,
                    (select count(*) from moderation_reviews where state='EXHAUSTED') as failed
                from open_cases
                """).query((row,index) -> {
                    var result = new org.springframework.jdbc.core.ColumnMapRowMapper().mapRow(row,index);
                    result.put("oldest",row.getObject("oldest",OffsetDateTime.class));
                    return result;
                }).single();
    }

    List<Map<String,Object>> related(UUID id) {
        return jdbc.sql("""
                select r.id,r.observation_key is not null as flag,r.created_at,r.action,r.resolved_at,
                    r.follow_up, e.rationale,e.note from reports a join reports r
                    on r.target_type=a.target_type and r.target_id=a.target_id
                left join lateral (select rationale,note from review_events where report_id=r.id
                    order by created_at desc limit 1) e on true
                where a.id=:id and (r.resolved_at is not null or r.follow_up or
                    (r.observation_key is null)<>(a.observation_key is null))
                order by r.resolved_at nulls first,r.created_at desc limit 10
                """).param("id",id).query().listOfRows();
    }

    List<Map<String,Object>> holds(UUID id) {
        return jdbc.sql("""
                select distinct h.surface,h.revision from reports r
                left join rounds rd on r.target_type='ROUND' and rd.id=r.target_id
                left join accounts a on r.target_type='ACCOUNT' and a.id=r.target_id
                join moderation_holds h on (h.target_id=r.target_id and h.surface=r.target_type
                    and (h.surface<>'TEMPLATE' or h.revision=(select edit_revision from templates where id=r.target_id)))
                    or (h.surface='PHOTO' and h.target_id=rd.asset_id) or (h.surface='AVATAR' and h.target_id=a.avatar_id)
                where r.id=:id
                """).param("id",id).query().listOfRows();
    }

    List<Map<String,Object>> history(PageAnchor before) {
        return jdbc.sql("""
                select e.id,e.action,e.rationale,e.note,e.created_at,e.reviewer,r.target_type,r.id as report,
                    case when c.id is not null then null
                         when e.action in ('DISMISS','WARN') and r.decision_event=e.id then 'Reopen case'
                         when v.state='REMOVED' and v.resolution is null and v.appealed_at is null then 'Lift restriction'
                         when e.action='REMOVE' and r.target_type='ACCOUNT' and a.suspended_at=e.created_at then 'Lift suspension'
                    end as correction
                from review_events e join reports r on r.id=e.report_id
                left join accounts a on r.target_type='ACCOUNT' and a.id=r.target_id and a.deleted_at is null
                left join review_events c on c.corrects=e.id
                left join moderation_reviews v on v.source_report=r.id and r.decision_event=e.id
                where cast(:at as timestamptz) is null or (e.created_at,e.id)<(:at,:id)
                order by e.created_at desc,e.id desc limit 51
                """).param("at",before==null ? null : before.time()).param("id",before==null ? null : before.id())
                .query().listOfRows();
    }

    void correct(UUID event, UUID reviewer, String reason) {
        if (reason.isBlank() || reason.length()>500) throw stale();
        var row = jdbc.sql("""
                select r.id,r.target_id,r.target_type,e.action,e.created_at from review_events e
                join reports r on r.id=e.report_id and r.decision_event=e.id
                where e.id=:event and not exists(select from review_events where corrects=e.id)
                for update of r
                """).param("event",event).query(new org.springframework.jdbc.core.ColumnMapRowMapper()).optional();
        if (row.isEmpty()) throw stale();
        var record = row.get();
        UUID id = (UUID)record.get("id");
        boolean reopen = List.of("DISMISS","WARN").contains(record.get("action"));
        if (reopen) {
            jdbc.sql("delete from creator_warnings where id=:event").param("event",event).update();
            jdbc.sql("update reports set resolved_at=null,resolved_by=null,action=null,decision_event=null,follow_up=true where decision_event=:event")
                    .param("event",event).update();
        } else if ("ACCOUNT".equals(record.get("target_type")) && "REMOVE".equals(record.get("action"))) {
            if (jdbc.sql("update accounts set suspended_at=null where id=:target and deleted_at is null and suspended_at=:at")
                    .param("target",record.get("target_id")).param("at",record.get("created_at")).update()!=1) throw stale();
        } else {
            var hold = jdbc.sql("""
                    update moderation_reviews set resolution='OVERTURNED',resolution_note=:reason,resolved_at=now()
                    where source_report=:id and state='REMOVED' and resolution is null and appealed_at is null
                    returning owner_id,id
                    """).param("id",id).param("reason",reason.strip()).query((r,i) ->
                    new ActivityWriter.Target(r.getObject(1,UUID.class),r.getObject(2,UUID.class))).optional().orElseThrow(ReviewDesk::stale);
            activity.add(hold.userId(),"MODERATION_APPEAL_RESULT",hold.entityId());
        }
        jdbc.sql("""
                insert into review_events(report_id,reviewer,action,rationale,note,corrects)
                values(:id,:reviewer,:action,'CORRECTION',:reason,:event)
                """).param("id",id).param("reviewer",reviewer).param("event",event)
                .param("action",reopen ? "REOPEN" : "REVERSE").param("reason",reason.strip()).update();
    }

    List<Map<String,Object>> appealQuality() {
        return jdbc.sql("""
                select surface,case when source_report is null then 'Automated' else 'Reviewer' end as origin,
                    count(*) as submitted, count(*) filter(where resolution is null) as pending,
                    count(*) filter(where resolution='UPHELD') as upheld,
                    count(*) filter(where resolution='OVERTURNED') as overturned,
                    round(100.0*count(*) filter(where resolution='OVERTURNED')/nullif(count(resolution),0)) as rate
                from moderation_reviews where appealed_at>=now()-interval '30 days'
                group by surface,origin order by submitted desc,surface,origin
                """).query().listOfRows();
    }

    List<Map<String,Object>> quality() {
        return jdbc.sql("""
                with findings as (
                    select distinct e.id,e.action,e.rationale,coalesce(signal.key,'No recorded flag') as signal,
                        coalesce(signal.value,'') as rating,coalesce(r.category,'Other') as category,
                        case when v.appealed_at is not null then v.resolution end as appeal
                    from review_events e join reports r on r.decision_event=e.id
                    left join lateral jsonb_each_text(e.findings) signal on true
                    left join moderation_reviews v on v.source_report=e.report_id
                    where e.created_at>=now()-interval '30 days'
                )
                select category,coalesce(rules.name,replace(signal,'-',' ')) as signal,count(*) as decisions,
                    round(100.0*count(*) filter(where action='DISMISS')/count(*)) as dismissed,
                    count(*) filter(where rating='AGREE') as agreed,
                    count(*) filter(where rating='DISAGREE') as disputed,
                    count(*) filter(where rationale='FALSE_POSITIVE') as false_positives,
                    count(*) filter(where rationale='MISSED') as missed,
                    count(appeal) as appeals,
                    round(100.0*count(*) filter(where appeal='OVERTURNED')/nullif(count(appeal),0)) as overturned
                from findings left join (
                    select 'rule-' || (item->>'id') as key, 'Text rule · ' || (item->>'name') as name
                    from (select rules from moderation_text_rule_revisions order by revision desc limit 1) active
                    cross join lateral jsonb_array_elements(active.rules) item
                ) rules on rules.key=findings.signal
                group by category,findings.signal,rules.name order by decisions desc,category,signal limit 100
                """).query().listOfRows();
    }
}
