package app.howuliking.templates;

import java.util.List;
import java.util.UUID;

import app.howuliking.ApiFailure;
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

    @Test void discoverChecksListingPromotionAndEditsWithoutChangingTheLastGoodVersion() {
        var owner = UUID.randomUUID();
        jdbc.sql("""
                insert into accounts(id,auth_subject,username,display_name) values(:id,:subject,'listfixture','Fixture')
                """).param("id", owner).param("subject", owner.toString()).update();
        var link = templates.create(owner, request("You're an idiot", "LINK"), null);
        assertThat(link.listed()).isFalse();
        assertThat(link.shareId()).isNotNull();
        blocked(() -> templates.visibility(owner, link.id(), "LISTED"));
        blocked(() -> templates.create(owner, request("You're an idiot", "LISTED"), null));
        blocked(() -> templates.create(owner, request("Who is hotter?", "LINK"), null));
        blocked(() -> templates.create(owner, request("Rate my face", "LINK"), null));
        blocked(() -> templates.create(owner, request("How attractive am I?", "LISTED"), null));
        assertThat(templates.get(owner, link.id())).isEqualTo(link);
        var listed = templates.create(owner, request("Damn good show", "LISTED"), null);
        assertThat(listed.listed()).isTrue();
        blocked(() -> templates.update(owner, listed.id(), request("You're an idiot", null), listed.editRevision()));
        assertThat(templates.get(owner, listed.id())).isEqualTo(listed);
        var unlisted = templates.update(owner, listed.id(), request("You're an idiot", "LINK"), listed.editRevision());
        assertThat(unlisted.listed()).isFalse();
        assertThat(unlisted.shareId()).isEqualTo(listed.shareId());
        blocked(() -> templates.update(owner, unlisted.id(), request(null, "LISTED"), unlisted.editRevision()));
        assertThat(templates.get(owner, unlisted.id())).isEqualTo(unlisted);
    }

    private static TemplateRequest request(String description, String visibility) {
        return new TemplateRequest("Show", description, List.of("Music?"), null, null, visibility);
    }

    private static void blocked(ThrowableAssert.ThrowingCallable operation) {
        assertThatThrownBy(operation).isInstanceOfSatisfying(ApiFailure.class,
                failure -> assertThat(failure.code()).isEqualTo("TEXT_FLAGGED"));
    }
}
