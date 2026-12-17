package app.howuliking;

import java.sql.SQLException;
import java.util.Map;
import java.util.UUID;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.dao.DataAccessException;
import org.springframework.test.annotation.DirtiesContext;
import org.springframework.test.context.TestPropertySource;
import org.springframework.transaction.support.TransactionTemplate;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** Rehearse the optional index retirements only in the fixture's disposable database. */
@TestPropertySource(properties = "rating.moderation.single-owner=true")
@DirtiesContext
class IndexRetirementTest extends ActivityApiFixture {
    @Autowired AccountDatabaseErasure database;

    // Older writers did not include predicates when inferring unique indexes.
    private static final String LEGACY_SUBMISSION = """
            insert into reports(reporter_id,target_type,target_id,reason,submission_key)
            select reporter_id,target_type,target_id,reason,submission_key from reports where submission_key is not null
            on conflict (reporter_id,submission_key) do nothing
            """;
    private static final String LEGACY_OBSERVATION = """
            insert into reports(reporter_id,target_type,target_id,reason,observation_key)
            select reporter_id,target_type,target_id,reason,observation_key from reports where observation_key is not null
            on conflict (observation_key) do nothing
            """;

    @Test
    void partialIndexesSupportCurrentWritersButRollbackRequiresBothFullIndexes() throws Exception {
        profile(MODERATOR, "flag_owner");
        UUID author = profile(UUID.randomUUID(), "flag_author");
        UUID reporter = profile(UUID.randomUUID(), "report_writer");
        UUID key = UUID.randomUUID();
        jdbc.sql("""
                insert into rounds(owner_id,title,closes_at,text_moderation_at,text_moderation_result)
                values (?, 'Fixture', now()+interval '1 day', now(), '{"version":1,"outcome":"flag"}')
                """).param(author).update();
        UUID flag = jdbc.sql("select id from moderation_reviewable_flags").query(UUID.class).single();
        var report = Map.of("targetType", "ACCOUNT", "targetId", author, "reason", "Fixture");
        performJson(post("/v1/reports").with(as(reporter)).header("Idempotency-Key", key), report)
                .andExpect(status().isNoContent());
        for (int attempt = 0; attempt < 2; attempt++) {
            performJson(post("/v1/reports").with(as(reporter)).header("Idempotency-Key", key), report)
                    .andExpect(status().isNoContent());
            http.perform(post("/v1/moderation/flags/{id}/review", flag).with(moderator())).andExpect(status().isOk());
        }
        assertThat(jdbc.sql("select count(*) from reports").query(Integer.class).single()).isEqualTo(2);
        for (String legacy : new String[]{LEGACY_SUBMISSION, LEGACY_OBSERVATION}) {
            assertThatThrownBy(() -> jdbc.sql(legacy).update()).isInstanceOfSatisfying(DataAccessException.class,
                    failure -> assertThat(failure.getMostSpecificCause()).isInstanceOfSatisfying(SQLException.class,
                            sql -> assertThat(sql.getSQLState()).isEqualTo("42P10")));
        }
        new TransactionTemplate(transactions).executeWithoutResult(tx -> {
            jdbc.sql("create unique index reports_submission on reports(reporter_id,submission_key)").update();
            jdbc.sql("alter table reports add constraint reports_observation_key_key unique(observation_key)").update();
        });
        assertThat(jdbc.sql(LEGACY_SUBMISSION).update()).isZero();
        assertThat(jdbc.sql(LEGACY_OBSERVATION).update()).isZero();
    }

    @Test
    void erasureWorksWithoutLegacyUploadBuckets() throws Exception {
        UUID erased = profile(UUID.randomUUID(), "former_uploader");
        UUID active = profile(UUID.randomUUID(), "active_uploader");
        UUID claim = UUID.randomUUID();
        jdbc.sql("update accounts set deleted_at=now() where id=?").param(erased).update();
        jdbc.sql("""
                insert into account_deletions(account_id,database_pending,cleanup_claim,database_after)
                values (?,true,?,now()+interval '1 minute')
                """).params(erased, claim).update();
        assertThat(database.erase(erased, claim)).isTrue();
        assertThat(jdbc.sql("select exists(select from accounts where id=? and deleted_at is null)").param(active).query(Boolean.class).single()).isTrue();
    }
}
