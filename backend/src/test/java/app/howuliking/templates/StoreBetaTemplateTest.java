package app.howuliking.templates;

import java.util.List;
import java.util.UUID;

import app.howuliking.ApiFailure;
import app.howuliking.media.PublicationModerationService;
import app.howuliking.PostgresTestConfiguration;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.scheduling.TaskScheduler;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.bean.override.mockito.MockitoBean;

import org.assertj.core.api.ThrowableAssert;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;

@Import(PostgresTestConfiguration.class)
@ActiveProfiles("local")
@SpringBootTest(properties = {"rating.moderation.pre-publish=true", "rating.moderation.single-owner=true",
        "rating.moderation-url=http://127.0.0.1:1", "rating.moderation-api-key=fixture",
        "rating.visual-shadow.ocr=true", "rating.visual-shadow.ip=10.0.0.1", "rating.visual-shadow.key=fixture",
        "logging.file.name="})
class StoreBetaTemplateTest {
    @Autowired JdbcClient jdbc;
    @Autowired TemplateService templates;
    @MockitoBean TaskScheduler scheduler;

    @MockitoBean PublicationModerationService moderation;

    @Test
    void stalePublicationNeverScreensANewerDraftAndConcurrentChangesStayPrivate() {
        var owner = UUID.randomUUID();
        jdbc.sql("insert into accounts(id,auth_subject) values(:id,:subject)")
                .param("id", owner).param("subject", owner.toString()).update();
        var original = templates.create(owner, request("Original", TemplateVisibility.PRIVATE), null);
        var draft = templates.update(owner, original.id(), request("Revised", TemplateVisibility.PRIVATE),
                original.editRevision());
        when(moderation.enabled()).thenReturn(true);
        assertConflict(() -> templates.visibility(owner, draft.id(), TemplateVisibility.LINK, original.editRevision()));
        assertConflict(() -> templates.update(owner, draft.id(), request(null, TemplateVisibility.LINK), original.editRevision()));
        verify(moderation, never()).prepareText(any(), any());

        doAnswer(call -> {
            jdbc.sql("update templates set description='Concurrent edit',updated_at=now() where id=:id")
                    .param("id", draft.id()).update();
            return null;
        }).when(moderation).prepareText(any(), any());
        assertConflict(() -> templates.visibility(owner, draft.id(), TemplateVisibility.LINK, draft.editRevision()));
        var current = templates.get(owner, draft.id());
        assertThat(current.description()).isEqualTo("Concurrent edit");
        assertThat(current.shareId()).isNull();
    }

    private static void assertConflict(ThrowableAssert.ThrowingCallable operation) {
        assertThatThrownBy(operation).isInstanceOfSatisfying(ApiFailure.class,
                failure -> assertThat(failure.code()).isEqualTo("TEMPLATE_CHANGED"));
    }

    @Test void discoverChecksListingPromotionAndEditsWithoutChangingTheLastGoodVersion() {
        var owner = UUID.randomUUID();
        jdbc.sql("""
                insert into accounts(id,auth_subject,username,display_name) values(:id,:subject,'listfixture','Fixture')
                """).param("id", owner).param("subject", owner.toString()).update();
        var link = templates.create(owner, request("You're an idiot", TemplateVisibility.LINK), null);
        assertThat(link.listed()).isFalse();
        assertThat(link.shareId()).isNotNull();
        blocked(() -> templates.visibility(owner, link.id(), TemplateVisibility.LISTED, link.editRevision()));
        blocked(() -> templates.create(owner, request("You're an idiot", TemplateVisibility.LISTED), null));
        blocked(() -> templates.create(owner, request("Who is hotter?", TemplateVisibility.LINK), null));
        blocked(() -> templates.create(owner, request("Rate my face", TemplateVisibility.LINK), null));
        blocked(() -> templates.create(owner, request("How attractive am I?", TemplateVisibility.LISTED), null));
        assertThat(templates.get(owner, link.id())).isEqualTo(link);
        var listed = templates.create(owner, request("Damn good show", TemplateVisibility.LISTED), null);
        assertThat(listed.listed()).isTrue();
        blocked(() -> templates.update(owner, listed.id(), request("You're an idiot", null), listed.editRevision()));
        assertThat(templates.get(owner, listed.id())).isEqualTo(listed);
        var unlisted = templates.update(owner, listed.id(), request("You're an idiot", TemplateVisibility.LINK), listed.editRevision());
        assertThat(unlisted.listed()).isFalse();
        assertThat(unlisted.shareId()).isEqualTo(listed.shareId());
        blocked(() -> templates.update(owner, unlisted.id(), request(null, TemplateVisibility.LISTED), unlisted.editRevision()));
        assertThat(templates.get(owner, unlisted.id())).isEqualTo(unlisted);
    }

    private static TemplateRequest request(String description, TemplateVisibility visibility) {
        return new TemplateRequest("Show", description, List.of("Music?"), null, null, visibility);
    }

    private static void blocked(ThrowableAssert.ThrowingCallable operation) {
        assertThatThrownBy(operation).isInstanceOfSatisfying(ApiFailure.class,
                failure -> assertThat(failure.code()).isEqualTo("TEXT_FLAGGED"));
    }
}
