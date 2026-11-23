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
    private static final int NOTICE = 1;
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
        return jdbc.sql("select enabled, revision, notice_version from product_consent where account_id=:id")
                .param("id", owner).query((r,n) -> new ProductChoice(available, r.getInt(3)==NOTICE,
                        r.getBoolean(1) && r.getInt(3)==NOTICE, NOTICE).revision(r.getObject(2,UUID.class)))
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
        boolean ballot = name.startsWith("BALLOT_");
        boolean results = name.equals("RESULTS_OPEN");
        if ((ballot || results) != (event.getRoundId()!=null) || ballot != (event.getVisitId()!=null)) {
            throw new ApiFailure(HttpStatus.BAD_REQUEST,"INVALID_INPUT","Invalid event context.");
        }
        if (event.getRoundId()!=null) {
            var round = rounds.view(owner,event.getRoundId());
            if (results ? !round.host() : round.host() || !round.open() || round.voted()) {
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

    private void lock(UUID owner) {
        jdbc.sql("select id from accounts where id=:id and deleted_at is null and suspended_at is null for update")
                .param("id",owner).query(UUID.class).optional().orElseThrow(ProductAnalyticsController::disabled);
    }

    @Scheduled(fixedDelay=3_600_000)
    void expire() {
        jdbc.sql("delete from product_events where occurred_at <= now()-interval '89 days 23 hours'").update();
    }

    private static ApiFailure disabled() {
        return new ApiFailure(HttpStatus.FORBIDDEN,"ANALYTICS_DISABLED","Product analytics sharing is off.");
    }
}
