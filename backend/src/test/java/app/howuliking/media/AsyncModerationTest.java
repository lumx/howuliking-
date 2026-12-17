package app.howuliking.media;

import java.util.List;
import java.util.UUID;
import app.howuliking.PostgresTestConfiguration;
import app.howuliking.generated.model.*;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.scheduling.TaskScheduler;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.transaction.support.TransactionTemplate;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;

@Import({PostgresTestConfiguration.class,ReviewWorker.class,ReviewEvaluator.class})
@ActiveProfiles("local")
@SpringBootTest(properties={"rating.moderation.async=true","rating.moderation.auto-remove=true",
        "rating.screened-terms=fixture phrase","logging.file.name="})
class AsyncModerationTest {
    @Autowired JdbcClient jdbc;
    @Autowired TransactionTemplate tx;
    @Autowired ReviewEvents events;
    @Autowired ReviewWorker worker;
    @Autowired io.micrometer.core.instrument.MeterRegistry meters;
    @MockitoBean MediaStorageConfiguration.ObjectStore storage;
    @MockitoBean OpenModerateClient images;
    @MockitoBean VisualShadow visual;
    @MockitoBean ShadowTextClient textModel;
    @MockitoBean TaskScheduler scheduler;
    UUID owner;
    @BeforeEach void reset() {
        jdbc.sql("truncate accounts cascade").update();
        owner=jdbc.sql("insert into accounts(id,auth_subject,username,display_name) values(gen_random_uuid(),'review-fixture','fixture','Fixture') returning id")
                .query(UUID.class).single();
    }

    @Test void reviewIsDurableIdempotentAndDoesNotMutateVotingLifecycle() {
        var round=jdbc.sql("""
                insert into rounds(owner_id,title,closes_at) values(:owner,'Fixture phrase',now()+interval '1 day') returning id
                """).param("owner",owner).query(UUID.class).single();
        when(textModel.enabled()).thenReturn(true);
        when(textModel.classify(anyMap())).thenReturn(ShadowTextClient.Result.incomplete("model_unavailable"));
        tx.executeWithoutResult(status -> { events.enqueue("ROUND",round,1,owner); status.setRollbackOnly(); });
        assertThat(worker.processNext()).isFalse();
        tx.executeWithoutResult(status -> { events.enqueue("ROUND",round,1,owner); events.enqueue("ROUND",round,1,owner); });
        assertThat(visible(round)).isTrue();
        var removed = meters.counter("rating.moderation.reviews", "outcome", "REMOVED");
        double initial = removed.count();
        tx.executeWithoutResult(status -> {
            assertThat(worker.processNext()).isTrue();
            assertThat(removed.count()).isEqualTo(initial);
            status.setRollbackOnly();
        });
        assertThat(removed.count()).isEqualTo(initial);
        assertThat(worker.processNext()).isTrue();
        assertThat(removed.count()).isEqualTo(initial + 1);
        assertThat(visible(round)).isFalse();
        assertThat(jdbc.sql("select status from rounds where id=:id").param("id",round).query(String.class).single()).isEqualTo("OPEN");
        assertThat(worker.processNext()).isFalse();
        assertThat(jdbc.sql("select count(*) from activity_items where kind='MODERATION_DECISION'").query(Integer.class).single()).isOne();
        jdbc.sql("update moderation_reviews set resolution='OVERTURNED' where target_id=:id").param("id",round).update();
        assertThat(visible(round)).isTrue();
    }

    @Test void oneImageFlagWinsOverAnUnavailableCheckerAndCoversReuse() {
        var asset=jdbc.sql("insert into media_assets(id,owner_id,kind) values(gen_random_uuid(),:owner,'ROUND') returning id")
                .param("owner",owner).query(UUID.class).single();
        byte[] bytes={1};
        when(storage.observationBytes(asset,false,PreparedJpeg.ROUND_DETAIL,false)).thenReturn(bytes);
        when(images.observeBytes(bytes)).thenReturn(new ImageObservation(false,true,List.of("gore")));
        when(visual.checkSingGuard("main", bytes)).thenThrow(new IllegalStateException());
        when(storage.observationBytes(asset,true,PreparedJpeg.ROUND_THUMBNAIL,false)).thenThrow(new IllegalStateException());
        tx.executeWithoutResult(status -> events.enqueue("PHOTO",asset,1,owner));
        assertThat(worker.processNext()).isTrue();
        assertThat(jdbc.sql("select moderation_round_visible(gen_random_uuid(),:asset)").param("asset",asset)
                .query(Boolean.class).single()).isFalse();
    }

    @Test void retryOfAnIndependentThumbnailDoesNotFetchTheCompletedMainAgain() {
        var asset = jdbc.sql("insert into media_assets(id,owner_id,kind) values(gen_random_uuid(),:owner,'ROUND') returning id")
                .param("owner", owner).query(UUID.class).single();
        byte[] main = {1}, thumbnail = {2};
        when(storage.observationBytes(asset, false, PreparedJpeg.ROUND_DETAIL, false)).thenReturn(main);
        when(storage.observationBytes(asset, true, PreparedJpeg.ROUND_THUMBNAIL, false)).thenReturn(thumbnail);
        when(images.configured()).thenReturn(true);
        when(images.observeBytes(any())).thenReturn(new ImageObservation(true, true, List.of()));
        when(visual.checkSingGuard(anyString(), any())).thenReturn(new VisualShadow.SingGuardResult("allow", null));
        when(visual.checkOcr("main", main)).thenReturn("empty");
        when(visual.checkOcr("thumbnail", thumbnail)).thenReturn("ocr_timeout", "read");
        tx.executeWithoutResult(status -> events.enqueue("PHOTO", asset, 1, owner));
        var queue = new io.micrometer.core.instrument.simple.SimpleMeterRegistry();
        new ReviewManagement().moderationPrimary(jdbc, queue);
        var due = queue.get("rating.visual.inference.queued").tag("path", "review").gauge();
        assertThat(due.value()).isEqualTo(1);
        assertThat(worker.processNext()).isTrue();
        assertThat(due.value()).isZero();
        jdbc.sql("update moderation_reviews set due_at=now()").update();
        assertThat(due.value()).isEqualTo(1);
        assertThat(worker.processNext()).isTrue();
        assertThat(jdbc.sql("select state from moderation_reviews").query(String.class).single()).isEqualTo("ALLOWED");
        assertThat(due.value()).isZero();
        verify(storage).observationBytes(asset, false, PreparedJpeg.ROUND_DETAIL, false);
        verify(storage, times(2)).observationBytes(asset, true, PreparedJpeg.ROUND_THUMBNAIL, false);
        verify(visual, times(2)).checkOcr("thumbnail", thumbnail);
        verify(visual).checkSingGuard("thumbnail", thumbnail);
        verify(images).observeBytes(thumbnail);
    }

    @Test void ocrRetryReusesOnlyThisReviewsCompletedChecks() {
        var asset=jdbc.sql("insert into media_assets(id,owner_id,kind) values(gen_random_uuid(),:owner,'AVATAR') returning id")
                .param("owner",owner).query(UUID.class).single();
        byte[] image={1};
        when(storage.observationBytes(asset,false,PreparedJpeg.AVATAR,false)).thenReturn(image);
        when(images.configured()).thenReturn(true);
        when(images.observeBytes(image)).thenReturn(new ImageObservation(true,true,List.of()));
        when(visual.checkSingGuard("main",image)).thenReturn(new VisualShadow.SingGuardResult("allow",0.9));
        when(visual.checkOcr("main",image)).thenReturn("ocr_timeout","read");
        tx.executeWithoutResult(status -> events.enqueue("AVATAR",asset,1,owner));
        assertThat(worker.processNext()).isTrue();
        assertThat(jdbc.sql("select state from moderation_reviews").query(String.class).single()).isEqualTo("QUEUED");
        jdbc.sql("update moderation_reviews set due_at=now()").update();
        assertThat(worker.processNext()).isTrue();
        assertThat(jdbc.sql("select state from moderation_reviews").query(String.class).single()).isEqualTo("ALLOWED");
        verify(images).observeBytes(image);
        verify(visual).checkSingGuard("main",image);
        verify(visual,times(2)).checkOcr("main",image);
    }

    @Test void outageRetriesAndAnExpiredLeaseCanBeRecovered() {
        var asset=jdbc.sql("insert into media_assets(id,owner_id,kind) values(gen_random_uuid(),:owner,'AVATAR') returning id")
                .param("owner",owner).query(UUID.class).single();
        when(storage.observationBytes(asset,false,PreparedJpeg.AVATAR,false)).thenThrow(new IllegalStateException());
        tx.executeWithoutResult(status -> events.enqueue("AVATAR",asset,1,owner));
        jdbc.sql("update moderation_reviews set state='PROCESSING',lease=gen_random_uuid(),due_at=now()-interval '1 minute',attempts=7").update();
        assertThat(worker.processNext()).isTrue();
        assertThat(jdbc.sql("select state from moderation_reviews").query(String.class).single()).isEqualTo("EXHAUSTED");
        assertThat(jdbc.sql("select decided_at is not null from moderation_reviews").query(Boolean.class).single()).isTrue();
        assertThat(jdbc.sql("select moderation_asset_visible(:id)").param("id",asset).query(Boolean.class).single()).isTrue();
    }

    @Test void templateReviewsOnlyAffectTheExactSharedRevision() {
        var template=jdbc.sql("""
                insert into templates(prompts,owner_id,name,visibility,public_token,edit_revision)
                values(array['Sound'],:owner,'Fixture phrase','PUBLIC',gen_random_uuid()::text,2) returning id
                """).param("owner",owner).query(UUID.class).single();
        tx.executeWithoutResult(status -> events.enqueue("TEMPLATE",template,1,owner));
        assertThat(worker.processNext()).isTrue();
        assertThat(jdbc.sql("select state from moderation_reviews").query(String.class).single()).isEqualTo("STALE");
        tx.executeWithoutResult(status -> events.enqueue("TEMPLATE",template,2,owner));
        assertThat(worker.processNext()).isTrue();
        assertThat(jdbc.sql("select count(*) from moderation_visible_templates where id=:id")
                .param("id",template).query(Integer.class).single()).isZero();
        jdbc.sql("update templates set name='Allowed edit',edit_revision=3 where id=:id").param("id",template).update();
        tx.executeWithoutResult(status -> events.enqueue("TEMPLATE",template,3,owner));
        assertThat(worker.processNext()).isTrue();
        assertThat(jdbc.sql("select name from moderation_visible_templates where id=:id").param("id",template)
                .query(String.class).single()).isEqualTo("Allowed edit");
    }

    @Test void anImageFlagOnAnOldAvatarCannotRemoveItsReplacement() {
        var old=jdbc.sql("insert into media_assets(id,owner_id,kind) values(gen_random_uuid(),:owner,'AVATAR') returning id")
                .param("owner",owner).query(UUID.class).single();
        var replacement=jdbc.sql("insert into media_assets(id,owner_id,kind) values(gen_random_uuid(),:owner,'AVATAR') returning id")
                .param("owner",owner).query(UUID.class).single();
        jdbc.sql("update accounts set avatar_id=:id where id=:owner").param("id",replacement).param("owner",owner).update();
        byte[] image={1};
        when(storage.observationBytes(old,false,PreparedJpeg.AVATAR,false)).thenReturn(image);
        when(images.configured()).thenReturn(true);
        when(images.observeBytes(image)).thenReturn(new ImageObservation(true,true,List.of()));
        when(visual.checkSingGuard("main", image)).thenReturn(new VisualShadow.SingGuardResult("gore",0.9));
        when(visual.checkOcr("main", image)).thenReturn("ocr_failed");
        tx.executeWithoutResult(status -> events.enqueue("AVATAR",old,1,owner));
        assertThat(worker.processNext()).isTrue();
        assertThat(jdbc.sql("select moderation_asset_visible(:old)").param("old",old).query(Boolean.class).single()).isFalse();
        assertThat(jdbc.sql("select avatar_id=:id and moderation_asset_visible(avatar_id) from accounts where id=:owner")
                .param("id",replacement).param("owner",owner).query(Boolean.class).single()).isTrue();
    }

    @Test void crashingOnTheFinalAttemptMovesTheReviewToTheDesk() {
        var asset=jdbc.sql("insert into media_assets(id,owner_id,kind) values(gen_random_uuid(),:owner,'AVATAR') returning id")
                .param("owner",owner).query(UUID.class).single();
        tx.executeWithoutResult(status -> events.enqueue("AVATAR",asset,1,owner));
        jdbc.sql("update moderation_reviews set state='PROCESSING',lease=gen_random_uuid(),attempts=8,due_at=now()-interval '1 second'").update();
        assertThat(worker.processNext()).isFalse();
        assertThat(jdbc.sql("select state from moderation_reviews").query(String.class).single()).isEqualTo("EXHAUSTED");
        assertThat(jdbc.sql("select decided_at is not null from moderation_reviews").query(Boolean.class).single()).isTrue();
        verifyNoInteractions(images);
    }

    @Test void finalLeaseExpiryHoldsTheAssetOnlyUnderThePublicPolicy() {
        var asset=jdbc.sql("insert into media_assets(id,owner_id,kind) values(gen_random_uuid(),:owner,'AVATAR') returning id")
                .param("owner",owner).query(UUID.class).single();
        tx.executeWithoutResult(status -> events.enqueue("AVATAR",asset,1,owner));
        jdbc.sql("update moderation_reviews set state='PROCESSING',lease=gen_random_uuid(),attempts=8,due_at=now()-interval '1 second'").update();
        org.springframework.test.util.ReflectionTestUtils.setField(worker,"holdExhausted",true);
        try {
            assertThat(worker.processNext()).isFalse();
            assertThat(jdbc.sql("select moderation_asset_visible(:id)").param("id",asset).query(Boolean.class).single()).isFalse();
        } finally {
            org.springframework.test.util.ReflectionTestUtils.setField(worker,"holdExhausted",false);
        }
    }

    private boolean visible(UUID round) {
        return jdbc.sql("select moderation_round_visible(id,asset_id) from rounds where id=:id")
                .param("id",round).query(Boolean.class).single();
    }
}
