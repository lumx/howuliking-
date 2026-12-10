package app.howuliking.media;

import java.util.Arrays;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicBoolean;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

@Component
@org.springframework.boot.autoconfigure.condition.ConditionalOnBooleanProperty(name="rating.moderation.async", havingValue=false, matchIfMissing=true)
@ConditionalOnProperty(name = "rating.moderation-shadow.enabled", havingValue = "true")
class TemplateShadowJob {
    private static final Logger log = LoggerFactory.getLogger(TemplateShadowJob.class);
    private final JdbcClient jdbc;
    private final ShadowTextClient text;
    private final ShadowMetrics metrics;
    private final AtomicBoolean running = new AtomicBoolean();

    TemplateShadowJob(JdbcClient jdbc, ShadowTextClient text, ShadowMetrics metrics) {
        this.jdbc = jdbc;
        this.text = text;
        this.metrics = metrics;
    }

    @Scheduled(fixedDelay = 5000)
    void poll() {
        if (!running.compareAndSet(false, true)) return;
        Thread.startVirtualThread(() -> {
            try {
                observeOne();
            } catch (RuntimeException failure) {
                metrics.observation("template", "error");
                log.atWarn().addKeyValue("failureType", failure.getClass().getSimpleName()).log("Shadow template check could not finish");
            } finally {
                running.set(false);
            }
        });
    }

    private record Candidate(UUID id, long revision, Map<String, ?> fields) {}

    void observeOne() {
        UUID token = UUID.randomUUID();
        // Claim and read one consistent template revision. Release all locks before calling the model.
        var candidate = jdbc.sql("""
                with candidate as (
                    select t.id, t.edit_revision, t.name, coalesce(t.description,'') description
                    from templates t join active_profiles owner on owner.id=t.owner_id
                    where t.visibility='PUBLIC' and not t.moderation_removed and not exists (
                        select 1 from template_shadow_decisions d where d.template_id=t.id and d.edit_revision=t.edit_revision
                        and d.policy_version=:policy and (d.claim_until > clock_timestamp()
                            or (d.decision is not null and (d.retry_at is null or d.retry_at > clock_timestamp()))))
                    order by t.updated_at, t.id limit 1 for update of t skip locked
                ), claimed as (
                    insert into template_shadow_decisions(template_id, edit_revision, policy_version, text_model, claim_id, claim_until)
                    select id, edit_revision, :policy, :model, :token, now()+interval '1 minute' from candidate
                    on conflict(template_id, edit_revision, policy_version) do update set
                        claim_id=excluded.claim_id, claim_until=excluded.claim_until, text_model=excluded.text_model,
                        decision=null, reason=null, recorded_at=null, retry_at=null
                        where template_shadow_decisions.claim_until <= clock_timestamp() or template_shadow_decisions.retry_at <= clock_timestamp()
                    returning template_id
                )
                select c.id,c.edit_revision,c.name,c.description,array(select q.prompt from template_questions q where q.template_id=c.id order by q.position)
                from candidate c join claimed x on x.template_id=c.id
                """).param("policy", text.policyVersion()).param("model", text.model()).param("token", token)
                .query((row, i) -> new Candidate(row.getObject(1, UUID.class), row.getLong(2),
                        Map.of("name", row.getString(3), "description", row.getString(4),
                                "questions", Arrays.asList((String[])row.getArray(5).getArray())))).optional();
        if (candidate.isEmpty()) return;
        var snapshot = candidate.get();
        var result = metrics.check("template_text", () -> text.classify(snapshot.fields()), ShadowTextClient.Result::metricOutcome);
        int written = jdbc.sql("""
                update template_shadow_decisions d set decision=:decision, reason=:reason, recorded_at=clock_timestamp(),
                    claim_id=null, claim_until=null, completed_attempts=completed_attempts+1,
                    retry_at=case when :retryable and completed_attempts < 2
                                  then clock_timestamp() + interval '1 minute' * (completed_attempts+1) end
                where template_id=:id and edit_revision=:revision and policy_version=:policy
                    and claim_id=:token and claim_until > clock_timestamp()
                """).param("id", snapshot.id()).param("revision", snapshot.revision()).param("policy", text.policyVersion())
                .param("decision", result.decision()).param("reason", result.reason())
                .param("retryable", result.retryable()).param("token", token).update();
        metrics.observation("template", written == 1 ? result.decision() : "lease_lost");
    }
}
