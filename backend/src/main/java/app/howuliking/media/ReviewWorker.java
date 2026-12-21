package app.howuliking.media;

import java.util.UUID;
import app.howuliking.AfterCommit;
import app.howuliking.BetaTelemetry;
import app.howuliking.activity.ActivityWriter;
import java.util.concurrent.atomic.AtomicBoolean;
import app.howuliking.media.ReviewEvaluator.Job;
import app.howuliking.media.ReviewEvaluator.Verdict;
import io.micrometer.core.instrument.MeterRegistry;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.transaction.support.TransactionTemplate;

class ReviewWorker {
    private static final org.slf4j.Logger log = LoggerFactory.getLogger(ReviewWorker.class);
    private final JdbcClient jdbc;
    private final ActivityWriter activity;
    private final TransactionTemplate transactions;
    private final ReviewEvaluator evaluator;
    private final MeterRegistry meters;
    private final BetaTelemetry telemetry;
    private final boolean remove;
    private final boolean holdExhausted;
    private final boolean async;
    private final AtomicBoolean running = new AtomicBoolean();

    ReviewWorker(JdbcClient jdbc, ActivityWriter activity, TransactionTemplate transactions, ReviewEvaluator evaluator,
                 MeterRegistry meters, BetaTelemetry telemetry,
                 @Value("${rating.moderation.hold-exhausted:false}") boolean holdExhausted,
                 @Value("${rating.moderation.auto-remove:false}") boolean remove,
                 @Value("${rating.moderation.async:false}") boolean async) {
        this.jdbc = jdbc;
        this.activity = activity;
        this.transactions = transactions;
        this.evaluator = evaluator;
        this.meters = meters;
        this.telemetry = telemetry;
        this.remove = remove;
        this.holdExhausted = holdExhausted;
        this.async = async;
    }

    @Scheduled(fixedDelayString="${rating.moderation.review-poll-ms:5000}",
            initialDelayString="${rating.moderation.review-poll-ms:5000}")
    void wake() {
        if (!running.compareAndSet(false,true)) return;
        Thread.startVirtualThread(() -> {
            try {
                for (int i=0; i<32; i++) {
                    if (!processNext()) break;
                }
            } finally {
                running.set(false);
            }
        });
    }

    boolean processNext() {
        var job = claim();
        if (job == null) return false;
        try {
            telemetry.measure("moderation.review", () -> {
                try {
                    var verdict = evaluator.evaluate(job);
                    transactions.executeWithoutResult(tx -> finish(job, verdict));
                    return null;
                } catch (RuntimeException failure) {
                    log.warn("Moderation review failed");
                    throw failure;
                }
            });
        } catch (RuntimeException failure) {
            retry(job, null);
        }
        return true;
    }

    private Job claim() {
        return jdbc.sql("""
                with abandoned as (
                    select id from moderation_reviews where state='PROCESSING' and attempts>=8 and due_at<=statement_timestamp()
                    order by due_at,id limit 32 for update skip locked
                ), exhausted as (
                    update moderation_reviews v set state='EXHAUSTED',lease=null,decided_at=clock_timestamp(),
                        hold_for_review=v.hold_for_review or :hold from abandoned a where v.id=a.id
                ), due as (select id,due_at from moderation_reviews where state in ('QUEUED','PROCESSING')
                    and attempts<8 and due_at<=statement_timestamp() order by due_at,id limit 1 for update skip locked)
                update moderation_reviews v set state='PROCESSING',lease=gen_random_uuid(),
                    attempts=attempts+1,due_at=clock_timestamp()+interval '2 minutes'
                from due where v.id=due.id returning v.id,surface,target_id,revision,rule_revision,lease,
                    case when attempts>1 and surface in ('PHOTO','AVATAR') then evidence::text end,
                    extract(epoch from statement_timestamp()-due.due_at)
                """).param("hold",holdExhausted).query((r,i) -> {
                    meters.timer("rating.moderation.dispatch.delay", "surface", r.getString(2))
                            .record((long) (r.getDouble(8) * 1000), java.util.concurrent.TimeUnit.MILLISECONDS);
                    return new Job(r.getObject(1,UUID.class),r.getString(2),r.getObject(3,UUID.class),
                            r.getLong(4),r.getLong(5),r.getObject(6,UUID.class),r.getString(7));
                }).optional().orElse(null);
    }

    private boolean lockTarget(Job job) {
        String sql = switch (job.surface()) {
            case "ROUND" -> "select id from rounds where id=:id and status <> 'DELETED' for update";
            case "TEMPLATE" -> "select id from templates where id=:id and edit_revision=:revision and visibility='PUBLIC' and not moderation_removed for update";
            default -> "select id from media_assets where id=:id and ready for update";
        };
        var query = jdbc.sql(sql).param("id", job.target());
        if (job.surface().equals("TEMPLATE")) query.param("revision", job.revision());
        boolean current = query.query(UUID.class).optional().isPresent();
        // Asset reuse locks the asset first. Lock each attached round in ballot lock order.
        if (current && job.surface().equals("PHOTO")) {
            jdbc.sql("select id from rounds where asset_id=:id order by id for update")
                    .param("id",job.target()).query(UUID.class).list();
        }
        return current;
    }

    private record Completion(UUID owner, double seconds) {}

    private void finish(Job job, Verdict result) {
        if (!lockTarget(job)) result = Verdict.stale();
        if (result.state().equals("RETRY")) {
            retry(job,result.evidence());
            return;
        }
        String state = result.state().equals("FLAG") ? (remove ? "REMOVED" : "OBSERVED") : result.state();
        var owner = jdbc.sql("""
                update moderation_reviews set state=:state, decided_at=clock_timestamp(),lease=null,
                    reason=:reason,evidence=cast(:evidence as jsonb),reviewed_text=cast(:text as jsonb),
                    appeal_until=case when :state='REMOVED' then clock_timestamp()+interval '90 days' end
                where id=:id and lease=:lease and due_at>clock_timestamp() returning owner_id, extract(epoch from decided_at-created_at) as latency
                """).param("state",state).param("reason",result.reason()).param("text",remove ? result.reviewedText() : null)
                .param("evidence",result.evidence()).param("id",job.id()).param("lease",job.lease())
                .query((r,i) -> new Completion(r.getObject(1,UUID.class),r.getDouble(2))).optional();
        if (owner.isEmpty()) return;
        if (!state.equals("STALE")) {
            String sql = switch (job.surface()) {
                case "ROUND" -> "update rounds set text_moderation_result=cast(:e as jsonb),text_moderation_at=now() where id=:id";
                case "TEMPLATE" -> "update templates set text_moderation_result=cast(:e as jsonb),text_moderation_at=now() where id=:id";
                default -> "update media_assets set moderation_result=cast(:e as jsonb),moderation_due_at=null where id=:id";
            };
            jdbc.sql(sql).param("id",job.target()).param("e",result.evidence()).update();
        }
        if (state.equals("REMOVED")) {
            activity.add(owner.get().owner(), "MODERATION_DECISION", job.id());
        }
        AfterCommit.register(() -> {
            if (state.equals("REMOVED")) {
                meters.timer("rating.moderation.publication.to.takedown")
                        .record(java.time.Duration.ofMillis((long) (owner.get().seconds() * 1000)));
            }
            meters.counter("rating.moderation.reviews", "outcome", state).increment();
        });
    }

    private void retry(Job job, String evidence) {
        int changed = jdbc.sql("""
                update moderation_reviews set state=case when attempts>=8 then 'EXHAUSTED' else 'QUEUED' end,
                    evidence=coalesce(cast(:e as jsonb),evidence), lease=null,
                    hold_for_review=hold_for_review or (:hold and attempts>=8),
                    decided_at=case when attempts>=8 then clock_timestamp() end,
                    due_at=clock_timestamp()+least(300, power(2,least(attempts,8)) * (1 + random() * 0.25)) * interval '1 second'
                where id=:id and lease=:lease and due_at>clock_timestamp()
                """).param("hold",holdExhausted).param("id",job.id()).param("lease",job.lease()).param("e",evidence).update();
        if (changed == 0) return;
        // Evaluation failures can retry in autocommit. A retry inside finish must wait for commit.
        AfterCommit record = () -> meters.counter("rating.moderation.incomplete", "surface", job.surface()).increment();
        if (TransactionSynchronizationManager.isSynchronizationActive()) {
            AfterCommit.register(() -> {
                record.afterCommit();
                telemetry.markCurrentError();
                log.warn("Moderation review incomplete");
            });
        } else {
            record.afterCommit();
        }
    }

    @Scheduled(fixedDelay=60000)
    void reconcileLegacy() {
        if (!async) return;
        jdbc.sql("""
                insert into moderation_reviews(owner_id,surface,target_id,revision,rule_revision)
                select owner_id,case when kind='AVATAR' then 'AVATAR' else 'PHOTO' end,id,1,0
                from media_assets a where ready and moderation_due_at is not null and not exists
                    (select from moderation_reviews v where v.target_id=a.id and surface in ('PHOTO','AVATAR'))
                limit 64 on conflict do nothing
                """).update();
    }
}
