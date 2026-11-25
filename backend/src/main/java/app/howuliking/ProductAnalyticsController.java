package app.howuliking;

import java.time.OffsetDateTime;
import java.util.Objects;
import java.util.UUID;

import app.howuliking.accounts.AccountService;
import app.howuliking.accounts.CurrentUser;
import app.howuliking.generated.api.ProductAnalyticsApi;
import app.howuliking.generated.model.ProductChoice;
import app.howuliking.generated.model.ProductDecision;
import app.howuliking.generated.model.ProductEvent;
import app.howuliking.rounds.RoundService;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.RestController;

@RestController
class ProductAnalyticsController implements ProductAnalyticsApi {
    private static final int NOTICE = 3;
    private final JdbcClient jdbc;
    private final AccountService accounts;
    private final RoundService rounds;
    private final boolean available;

    ProductAnalyticsController(JdbcClient jdbc, AccountService accounts, RoundService rounds,
            @Value("${rating.product-analytics.enabled:false}") boolean available) {
        this.jdbc = jdbc;
        this.accounts = accounts;
        this.rounds = rounds;
        this.available = available;
    }

    private UUID account() {
        return CurrentUser.accountId(SecurityContextHolder.getContext().getAuthentication(), accounts);
    }

    private ProductChoice choice(UUID owner) {
        return jdbc.sql("select enabled, revision, notice_version, audience_id from product_consent where account_id=:id")
                .param("id", owner).query((row,index) -> {
                    boolean enabled = row.getBoolean("enabled");
                    boolean current = row.getInt("notice_version") == NOTICE;
                    var choice = new ProductChoice(available, !enabled || current, enabled && current, NOTICE)
                            .revision(row.getObject("revision", UUID.class));
                    if (available && enabled && current) choice.analyticsId(row.getObject("audience_id", UUID.class));
                    return choice;
                })
                .optional().orElseGet(() -> new ProductChoice(available, false, false, NOTICE));
    }

    @Override
    public ResponseEntity<ProductChoice> getProductAnalytics() {
        return ResponseEntity.ok().cacheControl(org.springframework.http.CacheControl.noStore()).body(choice(account()));
    }

    @Override
    @Transactional
    public ResponseEntity<ProductChoice> setProductAnalytics(ProductDecision input) {
        UUID owner = account();
        lock(owner);
        var current = choice(owner);
        if (input.getEnabled() && (!available || input.getNoticeVersion() != NOTICE)) throw disabled();
        if (!Objects.equals(input.getRevision(), current.getRevision())) {
            throw new ApiFailure(HttpStatus.CONFLICT, "CHOICE_CHANGED", "Read the current analytics choice.");
        }
        if (!current.getDecided() || !current.getEnabled().equals(input.getEnabled())) {
            jdbc.sql("""
                    insert into product_consent(account_id,enabled,notice_version) values (:id,:enabled,:version)
                    on conflict(account_id) do update set enabled=excluded.enabled, notice_version=excluded.notice_version,
                        revision=gen_random_uuid(), audience_id=gen_random_uuid(), changed_at=clock_timestamp()
                    """).param("id",owner).param("enabled",input.getEnabled()).param("version",NOTICE).update();
            jdbc.sql("delete from product_events where account_id=:id").param("id",owner).update();
        }
        return ResponseEntity.ok().cacheControl(org.springframework.http.CacheControl.noStore()).body(choice(owner));
    }

    @Override
    @Transactional
    public ResponseEntity<Void> recordProductEvent(ProductEvent event) {
        UUID owner = account();
        if (!available) throw disabled();
        lock(owner);
        var since = jdbc.sql("""
                select changed_at from measured_accounts where account_id=:id and revision=:revision
                """).param("id",owner).param("revision",event.getRevision()).query(OffsetDateTime.class)
                .optional().orElseThrow(ProductAnalyticsController::disabled);
        var time = event.getOccurredAt();
        var now = OffsetDateTime.now();
        // Phones timestamp to milliseconds and may differ slightly from the database clock.
        // A current grant revision is required even inside the clock-skew allowance.
        if (time.isBefore(since.minusSeconds(30)) || time.isBefore(now.minusDays(1)) || time.isAfter(now.plusSeconds(30))) {
            throw new ApiFailure(HttpStatus.BAD_REQUEST,"EVENT_TIME","Event outside the collection window.");
        }
        var name = event.getName().getValue();
        boolean push = name.startsWith("PUSH_");
        boolean hasPushContext = event.getDispatchId()!=null || event.getNotificationKind()!=null || event.getDestinationId()!=null;
        if (push != hasPushContext) throw invalidContext();
        if (push) {
            if (event.getDispatchId()==null || event.getNotificationKind()==null || event.getDestinationId()==null
                    || event.getRoundId()!=null || event.getVisitId()!=null) throw invalidContext();
            recordNotification(owner, event);
            return ResponseEntity.noContent().build();
        }
        boolean ballot = name.startsWith("BALLOT_");
        boolean results = name.equals("RESULTS_OPEN");
        if ((ballot || results) != (event.getRoundId()!=null) || ballot != (event.getVisitId()!=null)) {
            throw invalidContext();
        }
        if (event.getRoundId()!=null) {
            var round = rounds.view(owner,event.getRoundId());
            if (results ? !round.host() : round.host() || !round.open()) {
                return ResponseEntity.noContent().build();
            }
            // A queued ballot-open or readiness observation can reach the API after the vote commits.
            if (ballot && round.voted() && !jdbc.sql("""
                    select exists(select 1 from ballots where round_id=:round and voter_id=:owner and submitted_at>=:time)
                    """).param("round",event.getRoundId()).param("owner",owner).param("time",time).query(Boolean.class).single()) {
                return ResponseEntity.noContent().build();
            }
        }
        jdbc.sql("""
                insert into product_events(account_id,event_id,name,platform,build,occurred_at,round_id,visit_id)
                values (:id,:event,:name,:platform,:build,:time,:round,:visit) on conflict do nothing
                """).param("id",owner).param("event",event.getId()).param("name",name)
                .param("platform",event.getPlatform().getValue()).param("build",event.getBuild()).param("time",time.isBefore(since) ? since : time)
                .param("round",event.getRoundId()).param("visit",event.getVisitId()).update();
        return ResponseEntity.noContent().build();
    }

    private void recordNotification(UUID owner, ProductEvent event) {
        // Serialize attribution with withdrawal and other taps from this account. Derive the audience and
        // destination from the worker receipt and current Activity access, never from a client user ID.
        boolean open = event.getName()==ProductEvent.NameEnum.PUSH_OPEN;
        String assignment = open ? "opened_at=least(p.opened_at,:time), received_at=coalesce(p.received_at,clock_timestamp())"
                : "ready_at=least(p.ready_at,:time)";
        var query = jdbc.sql("update product_push_receipts p set " + assignment + """
                 from measured_accounts c join visible_activity a on a.user_id=c.account_id
                 where c.account_id=:owner and c.revision=:revision and c.audience_id=p.audience_id
                   and a.id=p.activity_id and a.entity_id=:destination and a.kind=:kind
                   and p.dispatch_id=:dispatch and :time >= p.prepared_at-interval '30 seconds'
                """ + (open ? " and (p.opened_at is null or :time < p.opened_at)" : " and a.kind='ROUND_INVITE'"));
        query.param("owner",owner).param("revision",event.getRevision()).param("destination",event.getDestinationId())
                .param("kind",event.getNotificationKind().getValue()).param("dispatch",event.getDispatchId())
                .param("time",event.getOccurredAt()).update();
    }

    private static ApiFailure invalidContext() {
        return new ApiFailure(HttpStatus.BAD_REQUEST,"INVALID_INPUT","Invalid event context.");
    }

    private void lock(UUID owner) {
        jdbc.sql("select id from accounts where id=:id and deleted_at is null and suspended_at is null for update")
                .param("id",owner).query(UUID.class).optional().orElseThrow(ProductAnalyticsController::disabled);
    }

    @Scheduled(fixedDelay=3_600_000)
    void expire() {
        jdbc.sql("delete from product_push_receipts where prepared_at <= now()-interval '89 days 23 hours'").update();
        jdbc.sql("delete from product_events where occurred_at <= now()-interval '89 days 23 hours'").update();
    }

    private static ApiFailure disabled() {
        return new ApiFailure(HttpStatus.FORBIDDEN,"ANALYTICS_DISABLED","Product analytics sharing is off.");
    }
}
