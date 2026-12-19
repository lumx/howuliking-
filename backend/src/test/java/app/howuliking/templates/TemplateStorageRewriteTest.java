package app.howuliking.templates;


import java.util.LinkedHashSet;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import app.howuliking.ApiFailure;
import app.howuliking.BetaTestImages;
import app.howuliking.RelationshipLocks;
import app.howuliking.WriteReplay;
import app.howuliking.media.ContentScreeningService;
import app.howuliking.media.PublicationModerationService;
import app.howuliking.media.ReviewEvents;
import app.howuliking.migrations.RewriteDatabase;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.transaction.support.TransactionTemplate;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.postgresql.PostgreSQLContainer;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.mock;

@Testcontainers
class TemplateStorageRewriteTest {
    @Container static final PostgreSQLContainer postgres = BetaTestImages.postgres();
    private static final DriverManagerDataSource source = new DriverManagerDataSource();
    private final JdbcTemplate db = new JdbcTemplate(source);
    private final JdbcClient jdbc = JdbcClient.create(db);
    private final TransactionTemplate tx = new TransactionTemplate(new DataSourceTransactionManager(source));
    private final TemplateAccess access = new TemplateAccess(jdbc, new RelationshipLocks(jdbc));
    private final WriteReplay replay = mock(WriteReplay.class);
    private final TemplateService service = new TemplateService(tx, db, mock(ContentScreeningService.class),
            mock(PublicationModerationService.class), replay, access, mock(ReviewEvents.class));
    private final TemplateDirectory directory = new TemplateDirectory(jdbc, replay, access);

    @BeforeAll static void migrate() {
        source.setUrl(postgres.getJdbcUrl());
        source.setUsername(postgres.getUsername());
        source.setPassword(postgres.getPassword());
        RewriteDatabase.flyway(source).migrate();
        source.setSchema("howuliking_v2");
    }

    @Test void orderedPromptsSurviveEditsAndCopiesAndCannotBypassStorageBounds() {
        assertThat(db.queryForList("""
                select prompt from template_questions where template_id='3ab566dd-2267-4b81-8cc6-324241ac64ab' order by position
                """, String.class)).containsExactly("Song choice","Sound quality","Playlist variety");
        var owner = account();
        var draft = service.create(owner, request(List.of(" First ", "Second")), null);
        assertThat(draft.questions()).containsExactly("First", "Second");
        var edited = service.update(owner, draft.id(), request(List.of("Second","Third","First")), draft.editRevision());
        assertThat(edited.editRevision()).isEqualTo(draft.editRevision()+1);
        assertThat(db.queryForObject("select question_count from templates where id=?",Integer.class,draft.id())).isEqualTo(3);
        assertThat(db.queryForList("select position from template_questions where template_id=? order by position",
                Integer.class,draft.id())).containsExactly(0,1,2);
        for (String invalid : List.of("'{}'::text[]", "array[null]::text[]", "array['  ']", "array[repeat('x',121)]",
                "array_fill('x'::text,array[11])", "array[['a','b']]", "'[0:0]={a}'::text[]")) {
            assertThatThrownBy(() -> db.update("update templates set prompts="+invalid+" where id=?",draft.id()))
                    .isInstanceOf(DataIntegrityViolationException.class);
        }
        var link = service.visibility(owner, draft.id(), TemplateVisibility.LINK, edited.editRevision());
        var viewer = account();
        var token = UUID.fromString(link.shareId());
        var copy = tx.execute(status -> service.copy(viewer,token,null));
        assertThat(copy.questions()).isEqualTo(edited.questions());
        assertThatThrownBy(() -> patch(viewer,token,false,true,false,null)).isInstanceOf(ApiFailure.class);
    }

    @Test void editingTagsPreservesOrderAndOnlyAllowsRetiredTagsAlreadyOnTheTemplate() {
        var owner = account();
        String retired = UUID.randomUUID().toString();
        db.update("insert into template_tags(id,label,group_name) values (?, 'Retired', 'Fixture')", retired);
        var draft = service.create(owner, tagged("games", retired, "gym"), null);
        assertThat(draft.tagIds()).containsExactly("games", retired, "gym");
        db.update("update template_tags set active=false where id=?", retired);
        var edited = service.update(owner, draft.id(), tagged(retired, "friends"), draft.editRevision());
        assertThat(edited.tagIds()).containsExactly(retired, "friends");
        var cleared = service.update(owner, draft.id(), tagged(), edited.editRevision());
        assertThat(cleared.tagIds()).isEmpty();
        assertThatThrownBy(() -> service.update(owner, draft.id(), tagged("games", retired), cleared.editRevision()))
                .isInstanceOfSatisfying(ApiFailure.class, error -> assertThat(error.code()).isEqualTo("INVALID_TAG"));
        assertThat(service.get(owner, draft.id()).tagIds()).isEmpty();
    }

    private TemplateRequest tagged(String... tags) {
        return new TemplateRequest("Show", "Test description", List.of("First"),
                new LinkedHashSet<>(List.of(tags)), null, null);
    }

    @Test void independentActionsAndConcurrentWritesKeepReceiptsAndCountersConsistent() throws Exception {
        var owner = account();
        var viewer = account();
        var draft = service.create(owner, request(List.of("First")), null);
        var listed = service.visibility(owner, draft.id(), TemplateVisibility.LISTED, draft.editRevision());
        var token = UUID.fromString(listed.shareId());
        assertThatThrownBy(() -> patch(owner,token,true,true,true,5)).isInstanceOf(ApiFailure.class);
        patch(viewer,token,false,true,false,null);
        assertThatThrownBy(() -> patch(viewer,token,false,null,true,4)).isInstanceOf(ApiFailure.class);
        patch(viewer,token,false,false,false,null);
        assertThat(db.queryForObject("select count(*) from template_interactions where account_id=?",Integer.class,viewer)).isZero();
        patch(viewer,token,true,false,true,2);
        directory.compactStats();
        try (var pool = Executors.newFixedThreadPool(2)) {
            var start = new CountDownLatch(1);
            var favourite = pool.submit(() -> { start.await(); patch(viewer,token,false,true,false,null); return true; });
            var rating = pool.submit(() -> { start.await(); patch(viewer,token,false,null,true,5); return true; });
            start.countDown();
            favourite.get(10,TimeUnit.SECONDS);
            rating.get(10,TimeUnit.SECONDS);
        }
        patch(viewer,token,false,null,true,5);
        assertThat(db.queryForObject("""
                select account_id from template_interactions where template_id=? and saved and favourite and stars=5
                """,UUID.class,draft.id())).isEqualTo(viewer);
        counts(draft.id(),1,5,1);
        patch(viewer,token,false,null,true,null);
        counts(draft.id(),0,0,1);
        db.update("delete from template_interactions where account_id=?",viewer);
        counts(draft.id(),0,0,0);
    }

    private void counts(UUID id,int ratings,int stars,int favourites) {
        directory.compactStats();
        assertThat(db.queryForObject("""
                select rating_count=? and star_sum=? and favourite_count=? from templates where id=?
                """,Boolean.class,ratings,stars,favourites,id)).isTrue();
    }

    private void patch(UUID viewer, UUID token, boolean saved, Boolean favourite, boolean changeRating, Integer stars) {
        tx.executeWithoutResult(status -> directory.patch(viewer,token,saved,favourite,changeRating,stars));
    }

    private UUID account() {
        var id = UUID.randomUUID();
        db.update("insert into accounts(id,auth_subject,username,display_name) values(?,?,?,'Fixture')",
                id,id.toString(),"u"+id.toString().substring(0,8));
        return id;
    }

    private TemplateRequest request(List<String> questions) {
        return new TemplateRequest("Show","Test description",questions,null,null,null);
    }
}
