package app.howuliking;

import org.springframework.context.annotation.Import;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import app.howuliking.generated.model.ReportResolution;

import java.time.OffsetDateTime;
import java.util.UUID;
import javax.sql.DataSource;

import app.howuliking.people.Blocks;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import org.springframework.dao.DataIntegrityViolationException;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.annotation.DirtiesContext;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;
import org.springframework.security.test.context.TestSecurityContextHolder;
import org.springframework.test.context.ActiveProfiles;

@Import(PostgresTestConfiguration.class)
@DirtiesContext(classMode = DirtiesContext.ClassMode.AFTER_CLASS)
@SpringBootTest(properties = {
        "rating.ios-app-id=TEST123456.com.howuliking.app.local",
        "rating.moderator-ids=11111111-1111-1111-1111-111111111111",
        "rating.privacy-jobs.enabled=false",
        "rating.round-summary-poll-ms=3600000",
        "logging.file.name="
})
@ActiveProfiles("local")
class PrivacyRetentionTest {
    @Autowired JdbcClient jdbc;
    @Autowired Blocks blocks;
    @Autowired ModerationController moderation;
    @Autowired ApiRetention retention;
    @Autowired AccountErasureJobs deletions;

    @BeforeEach
    void clean() {
        jdbc.sql("truncate table accounts cascade").update();
    }

    @Test
    void diagnosticRetentionDrainsMultipleBatchesAndRevisitsLockedRows(@Autowired DataSource source) throws Exception {
        UUID owner = account("batchowner");
        jdbc.sql("insert into mobile_diagnostics_consent(account_id, notice_version, enabled) values (?, 1, true)")
                .param(owner).update();
        jdbc.sql("""
                insert into mobile_diagnostics_batches(account_id, id, received_at, events)
                select ?, gen_random_uuid(), now() - interval '15 days', '[{}]' from generate_series(1,1002)
                """).param(owner).update();
        UUID recent = UUID.randomUUID();
        jdbc.sql("insert into mobile_diagnostics_batches(account_id, id, events) values (?, ?, '[{}]')")
                .param(owner).param(recent).update();

        try (var connection = source.getConnection()) {
            connection.setAutoCommit(false);
            try (var lock = connection.prepareStatement("""
                    select id from mobile_diagnostics_batches where account_id=? and id<>? limit 1 for update
                    """)) {
                lock.setObject(1, owner);
                lock.setObject(2, recent);
                try (var row = lock.executeQuery()) {
                    assertThat(row.next()).isTrue();
                    retention.purgeDiagnostics();
                    assertThat(jdbc.sql("select id from mobile_diagnostics_batches where account_id=?")
                            .param(owner).query(UUID.class).list()).containsExactlyInAnyOrder(recent, row.getObject(1, UUID.class));
                }
            } finally {
                connection.rollback();
            }
        }
        retention.purgeDiagnostics();
        assertThat(jdbc.sql("select id from mobile_diagnostics_batches where account_id=?")
                .param(owner).query(UUID.class).list()).containsExactly(recent);
    }

    @Test
    void expiredLinksRespectReplayAndMeasurementWindowsAndBatchLimits() {
        UUID owner = account("linkowner");
        UUID peer = account("linkpeer");
        jdbc.sql("""
                insert into friend_links(token_hash, creator_id, expires_at)
                select n::text, ?, now()-interval '1 day' from generate_series(1,251) n
                """).param(owner).update();
        jdbc.sql("""
                insert into friend_links(token_hash, creator_id, expires_at, accepted_by, accepted_at, collection_enabled)
                select label, :owner, now()+expiry, :peer, now()-age, measured from (values
                    ('retry', interval '1 day', interval '1 hour', false),
                    ('unmeasured', interval '-1 day', interval '2 days', false),
                    ('recent', interval '-1 day', interval '89 days', true),
                    ('old', interval '-1 day', interval '91 days', true)
                ) links(label,expiry,age,measured)
                """).param("owner", owner).param("peer", peer).update();
        deletions.purgeExpiredFriendLinks();
        assertThat(jdbc.sql("select count(*) from friend_links").query(Integer.class).single()).isEqualTo(4);
        deletions.purgeExpiredFriendLinks();
        assertThat(jdbc.sql("select token_hash from friend_links").query(String.class).list())
                .containsExactlyInAnyOrder("recent", "retry");
    }

    @Test
    void invalidRequestStatesAreRejected() {
        UUID sender = account("requestsender");
        UUID recipient = account("requestrecipient");
        assertThatThrownBy(() -> jdbc.sql("insert into friend_requests(sender_id,recipient_id,status) values (?,?,'UNKNOWN')")
                .params(sender, recipient).update()).isInstanceOf(DataIntegrityViolationException.class)
                .hasMessageContaining("friend_requests_status");
    }

    @Test
    void mediaLinksRequireTheSameOwnerAndSurviveObjectPurgeAsNull() {
        UUID owner = account("assetowner");
        UUID other = account("otherowner");
        UUID first = round(owner, other, "OPEN");
        UUID second = round(owner, other, "CLOSED");
        UUID photo = UUID.randomUUID();
        jdbc.sql("insert into media_assets(id,owner_id) values(:photo,:owner)")
                .param("photo", photo).param("owner", owner).update();
        assertThatThrownBy(() -> jdbc.sql("update accounts set avatar_id=:photo where id=:other")
                .param("photo", photo).param("other", other).update()).isInstanceOf(DataIntegrityViolationException.class);
        assertThatThrownBy(() -> jdbc.sql("""
                insert into rounds(owner_id,title,asset_id,closes_at) values(:other,'Invalid',:photo,now())
                """).param("other", other).param("photo", photo).update()).isInstanceOf(DataIntegrityViolationException.class);
        assertThatThrownBy(() -> jdbc.sql("update rounds set asset_id=gen_random_uuid() where id=:first")
                .param("first", first).update()).isInstanceOf(DataIntegrityViolationException.class);
        jdbc.sql("update accounts set avatar_id=:photo where id=:owner").param("photo", photo).param("owner", owner).update();
        assertThat(jdbc.sql("update rounds set asset_id=:photo where owner_id=:owner")
                .param("photo", photo).param("owner", owner).update()).isEqualTo(2);
        jdbc.sql("delete from media_assets where id=:photo").param("photo", photo).update();
        assertThat(jdbc.sql("select avatar_id is null from accounts where id=:owner")
                .param("owner", owner).query(Boolean.class).single()).isTrue();
        assertThat(jdbc.sql("select id from rounds where owner_id=:owner and asset_id is null")
                .param("owner", owner).query(UUID.class).list()).containsExactlyInAnyOrder(first, second);
    }

    @Test
    void urgentReportsRemainVisibleWithoutProductAnalyticsOrSingleOwnerMode() {
        var meters = new SimpleMeterRegistry();
        try {
            var kpis = new BetaKpis(jdbc, meters, false);
            var gauge = meters.get("rating.beta.kpi").tag("name", "urgent_report_targets").gauge();
            var target = UUID.randomUUID();
            jdbc.sql("""
                    insert into reports(target_type,target_id,reason,category,resolved_at,observation_key) values
                    ('ROUND',:target,'test','SAFETY_THREAT',null,null),
                    ('ROUND',:target,'test','PHOTO_WITHOUT_PERMISSION',null,null),
                    ('AVATAR',gen_random_uuid(),'test','PHOTO_WITHOUT_PERMISSION',null,null),
                    ('ACCOUNT',gen_random_uuid(),'test','SAFETY_THREAT',now(),null),
                    ('ACCOUNT',gen_random_uuid(),'test','SAFETY_THREAT',null,gen_random_uuid()),
                    ('ACCOUNT',gen_random_uuid(),'test','OTHER',null,null)
                    """).param("target", target).update();
            kpis.refresh();
            assertThat(gauge.value()).isEqualTo(2);
            jdbc.sql("update reports set resolved_at=now() where target_type in ('ROUND','AVATAR')").update();
            kpis.refresh();
            assertThat(gauge.value()).isZero();
        } finally {
            meters.close();
        }
    }

    @Test
    void scoresMustBelongToTheBallotsRound() {
        UUID host = account("scorehost");
        UUID guest = account("scoreguest");
        UUID first = round(host, guest, "OPEN");
        UUID second = round(guest, host, "OPEN");
        assertThatThrownBy(() -> jdbc.sql("""
                insert into ballot_scores(round_id,ballot_id,question_id,score)
                select b.round_id,b.id,q.id,0 from ballots b cross join round_questions q
                where b.round_id=:first and q.round_id=:second
                """).param("first", first).param("second", second).update())
                .isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);
        assertThat(jdbc.sql("select count(*) from ballot_scores where round_id in (:first,:second)")
                .param("first", first).param("second", second).query(Integer.class).single()).isEqualTo(2);
    }

    @Test
    void ballotRequiresItsOwnInvitationAndWholeRoundDeletionRemovesBoth() {
        UUID host = account("invitehost");
        UUID guest = account("inviteguest");
        UUID anotherGuest = account("anotherguest");
        UUID first = round(host, guest, "OPEN");
        UUID second = round(host, anotherGuest, "OPEN");

        assertThatThrownBy(() -> jdbc.sql("insert into ballots(round_id, voter_id) values (:round, :voter)")
                .param("round", first).param("voter", anotherGuest).update())
                .isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class)
                .hasMessageContaining("ballot_recipient");
        assertThatThrownBy(() -> jdbc.sql("delete from round_recipients where round_id = :round and user_id = :voter")
                .param("round", first).param("voter", guest).update())
                .isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class)
                .hasMessageContaining("ballot_recipient");

        jdbc.sql("delete from rounds where id = :round").param("round", first).update();
        for (String table : java.util.List.of("round_recipients", "ballots", "ballot_scores", "round_questions", "round_summaries")) {
            assertThat(jdbc.sql("select round_id from " + table).query(UUID.class).list())
                    .as(table).containsExactly(second);
        }
    }

    @Test
    void blockingErasesPairBallotsAndRefreshesOpenAndClosedRounds() {
        UUID host = account("privacyhost");
        UUID guest = account("privacyguest");
        UUID openRound = round(host, guest, "OPEN");
        UUID closedRound = round(guest, host, "CLOSED");
        UUID other = account("anotherguest");
        UUID unaffected = round(host, other, "OPEN");

        blocks.block(host, guest);

        assertThat(jdbc.sql("select count(*) from ballots where round_id in (:open, :closed)")
                .param("open", openRound).param("closed", closedRound).query(Long.class).single()).isZero();
        assertThat(jdbc.sql("select distinct round_id from ballot_scores").query(UUID.class).list()).containsExactly(unaffected);
        assertThat(summary(unaffected, "voted_count")).isEqualTo(1);
        assertThat(jdbc.sql("select count(*) from round_recipients where status = 'BLOCKED'")
                .query(Long.class).single()).isEqualTo(2L);
        assertThat(summary(openRound, "voted_count")).isZero();
        assertThat(summary(openRound, "score_count")).isZero();
        assertThat(summary(closedRound, "voted_count")).isZero();
        assertThat(summary(closedRound, "score_count")).isZero();

        blocks.unblock(host, guest);
        assertThat(jdbc.sql("select round_id from ballots").query(UUID.class).list()).containsExactly(unaffected);
        assertThat(jdbc.sql("select count(*) from round_recipients where status = 'BLOCKED'")
                .query(Long.class).single()).isEqualTo(2L);
    }

    @Test
    void purgeExpiredReportsUsesSubmissionDateForOpenAndResolvedRecords() {
        OffsetDateTime now = OffsetDateTime.now();
        UUID oldResolved = report(now.minusDays(91), now.minusDays(1), "REMOVE");
        UUID recentResolved = report(now.minusDays(30), now.minusDays(20), "DISMISS");
        UUID oldUnresolved = report(now.minusDays(91), null, null);
        UUID recentUnresolved = report(now.minusDays(10), null, null);

        retention.purgeExpiredReports();

        assertThat(reportExists(oldResolved)).isFalse();
        assertThat(reportExists(recentResolved)).isTrue();
        assertThat(reportExists(oldUnresolved)).isFalse();
        assertThat(reportExists(recentUnresolved)).isTrue();
    }

    @Test
    void identityDeletionRequiresTheCurrentUnexpiredCleanupClaimEvenWithoutMail() {
        UUID owner = account("cleanupclaim");
        UUID claim = UUID.randomUUID();
        jdbc.sql("update accounts set deleted_at=now() where id=:owner").param("owner", owner).update();
        jdbc.sql("""
                insert into account_deletions(account_id,cleanup_claim,next_attempt_at)
                values (:owner,:claim,now()+interval '1 minute')
                """).param("owner", owner).param("claim", claim).update();
        assertThat(deletions.prepareIdentityDeletion(owner, UUID.randomUUID())).isFalse();
        assertThat(deletions.prepareIdentityDeletion(owner, claim)).isTrue();
        jdbc.sql("update account_deletions set next_attempt_at=now() where account_id=:owner")
                .param("owner", owner).update();
        assertThat(deletions.prepareIdentityDeletion(owner, claim)).isFalse();
    }

    @Test
    void deletedAccountsLoseUploadReceiptsAfterStagingCleanup() {
        UUID deleted = account("deleteduploader");
        UUID active = account("activeuploader");
        jdbc.sql("update accounts set deleted_at = now() where id = :id").param("id", deleted).update();
        jdbc.sql("insert into account_deletions(account_id, completed_at) values (:id, now())")
                .param("id", deleted).update();
        uploadReceipt(deleted, true);
        UUID pending = uploadReceipt(deleted, false);
        UUID activeReceipt = uploadReceipt(active, true);

        deletions.purgeDeletedUploadReceipts();
        assertThat(jdbc.sql("select id from media_uploads").query(UUID.class).list())
                .containsExactlyInAnyOrder(pending, activeReceipt);
        jdbc.sql("update media_uploads set staging_purge_at = null where id = :id").param("id", pending).update();
        deletions.purgeDeletedUploadReceipts();
        assertThat(jdbc.sql("select id from media_uploads").query(UUID.class).list()).containsExactly(activeReceipt);
    }

    private UUID uploadReceipt(UUID owner, boolean swept) {
        return jdbc.sql("""
                insert into media_uploads(id, owner_id, upload_key, kind, fingerprint, status, staging_purge_at)
                values (gen_random_uuid(), :owner, gen_random_uuid(), 'ROUND', 'fixture', 'SUCCEEDED',
                        case when :swept then null else now() end)
                returning id
                """).param("owner", owner).param("swept", swept).query(UUID.class).single();
    }

    @Test
    void moderatorActionsCheckOperatorStatusInsideTheirTransaction() {
        UUID operator = UUID.fromString("11111111-1111-1111-1111-111111111111");
        UUID target = account("reviewtarget");
        UUID report = report(OffsetDateTime.now(), null, null);
        jdbc.sql("insert into accounts(id, auth_subject, suspended_at) values (:id, cast(:id as text), now())")
                .param("id", operator).update();
        var jwt = Jwt.withTokenValue("fixture").header("alg", "RS256")
                .subject(operator.toString()).claim("aal", "aal2").build();
        TestSecurityContextHolder.setAuthentication(new JwtAuthenticationToken(jwt));
        try {
            assertThatThrownBy(() -> moderation.pageReports(null)).isInstanceOfSatisfying(ApiFailure.class,
                    failure -> assertThat(failure.code()).isEqualTo("MODERATOR_REQUIRED"));
            assertThatThrownBy(() -> moderation.resolveReport(report, new ReportResolution(
                    ReportResolution.ActionEnum.DISMISS))).isInstanceOfSatisfying(ApiFailure.class,
                    failure -> assertThat(failure.code()).isEqualTo("MODERATOR_REQUIRED"));
            assertThatThrownBy(() -> moderation.deleteVerifiedAccount(target)).isInstanceOfSatisfying(ApiFailure.class,
                    failure -> assertThat(failure.code()).isEqualTo("MODERATOR_REQUIRED"));
        } finally {
            TestSecurityContextHolder.clearContext();
        }
        assertThat(jdbc.sql("select resolved_at is null from reports where id = :id")
                .param("id", report).query(Boolean.class).single()).isTrue();
        assertThat(jdbc.sql("select deleted_at is null from accounts where id = :id")
                .param("id", target).query(Boolean.class).single()).isTrue();
    }

    private UUID account(String username) {
        UUID id = UUID.randomUUID();
        jdbc.sql("insert into accounts(id, auth_subject, username) values (:id, :subject, :username)")
                .param("id", id).param("subject", "privacy-" + id).param("username", username).update();
        return id;
    }

    private UUID round(UUID owner, UUID recipient, String status) {
        UUID round = UUID.randomUUID();
        UUID question = UUID.randomUUID();
        UUID ballot = UUID.randomUUID();
        jdbc.sql("""
                insert into rounds(id, owner_id, title, status, closes_at)
                values (:id, :owner, :title, :status, now() + interval '1 day')
                """).param("id", round).param("owner", owner).param("title", "Privacy round " + round)
                .param("status", status).update();
        jdbc.sql("insert into round_questions(id, round_id, position, prompt) values (:id, :round, 0, 'Question')")
                .param("id", question).param("round", round).update();
        jdbc.sql("insert into round_recipients(round_id, user_id) values (:round, :recipient)")
                .param("round", round).param("recipient", recipient).update();
        jdbc.sql("insert into ballots(id, round_id, voter_id) values (:id, :round, :voter)")
                .param("id", ballot).param("round", round).param("voter", recipient).update();
        jdbc.sql("insert into ballot_scores(round_id, ballot_id, question_id, score) values (:round, :ballot, :question, 4)")
                .param("round", round).param("ballot", ballot).param("question", question).update();
        jdbc.sql("select 1 from refresh_round_summary(:round)").param("round", round).query(Integer.class).single();
        return round;
    }

    private UUID report(OffsetDateTime createdAt, OffsetDateTime resolvedAt, String action) {
        UUID id = UUID.randomUUID();
        jdbc.sql("""
                insert into reports(id, target_type, target_id, reason, created_at, resolved_at, action)
                values (:id, 'ACCOUNT', :target, 'retention test', :created, :resolved, :action)
                """).param("id", id).param("target", UUID.randomUUID()).param("created", createdAt).param("resolved", resolvedAt)
                .param("action", action).update();
        return id;
    }

    private boolean reportExists(UUID id) {
        return jdbc.sql("select exists (select 1 from reports where id = :id)").param("id", id)
                .query(Boolean.class).single();
    }

    private long summary(UUID round, String column) {
        return jdbc.sql("select " + column + " from round_summaries where round_id = :round")
                .param("round", round).query(Long.class).single();
    }
}
