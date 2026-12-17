package app.howuliking;

import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;

import app.howuliking.generated.model.ModerationCaseSource;
import app.howuliking.generated.model.ModerationRulesState;
import app.howuliking.generated.model.ReportCategory;
import app.howuliking.generated.model.ReportReview;
import app.howuliking.generated.model.ReportSubmission;
import app.howuliking.media.BetaModerationSettings;
import app.howuliking.media.ModerationTextRules.SettingsRevision;
import org.junit.jupiter.api.Test;
import org.springframework.ui.ExtendedModelMap;
import org.springframework.util.LinkedMultiValueMap;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.mock.web.MockServletContext;
import org.thymeleaf.context.WebContext;
import org.thymeleaf.spring6.SpringTemplateEngine;
import org.thymeleaf.templateresolver.ClassLoaderTemplateResolver;
import org.thymeleaf.web.servlet.JakartaServletWebApplication;
import tools.jackson.databind.ObjectMapper;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.*;


class ModerationDeskViewTest {
    private static String render(Map<String,Object> model) {
        var resolver = new ClassLoaderTemplateResolver();
        resolver.setPrefix("templates/");
        resolver.setSuffix(".html");
        var engine = new SpringTemplateEngine();
        engine.setTemplateResolver(resolver);
        var servlet = new MockServletContext();
        var exchange = JakartaServletWebApplication.buildApplication(servlet)
                .buildExchange(new MockHttpServletRequest(servlet), new MockHttpServletResponse());
        return engine.process("moderation", new WebContext(exchange, Locale.ENGLISH, model));
    }

    @Test
    void settingsCompareBeforeSavingAndRejectStaleOrPartialChanges() {
        var moderation = mock(ModerationRules.class);
        var view = new ModerationWebController(null, null, null, moderation, null, null, new ObjectMapper(), null, null);
        var model = new ExtendedModelMap();
        assertThatThrownBy(() -> view.settings("current", model)).isInstanceOf(ApiFailure.class);
        org.springframework.test.util.ReflectionTestUtils.setField(view, "prePublish", true);
        model.addAttribute("betaEnabled", view.betaEnabled());
        var settings = new BetaModerationSettings(false, BetaModerationSettings.InsultScope.ALL, Map.of("suggestive", 75));
        when(moderation.betaSettings(null)).thenReturn(new SettingsRevision(3L, BetaModerationSettings.DEFAULTS));
        when(moderation.betaSettings(2L)).thenReturn(new SettingsRevision(2L, settings));
        view.settings("current", model);
        assertThat(render(model)).contains("Live revision 3", "Photo thresholds", "Live · Provider only",
                "Live · Discover only", "Save beta settings");
        view.settings("previous", model);
        assertThat(render(model)).contains("Unsaved changes", "Templates, rounds and photo text", "value=\"75\"");
        var form = new LinkedMultiValueMap<String, String>();
        form.set("selfRating", "block");
        form.set("insultScope", "ALL");
        for (var key : BetaModerationSettings.CATEGORIES) form.set("limit_" + key, "");
        form.set("limit_suggestive", "75");
        view.updateSettings(3L, "preview", form, model);
        String html = render(model);
        assertThat(html).contains("Live · Allow in private rounds", "draft-change", "value=\"75\"");
        for (var key : BetaModerationSettings.CATEGORIES) assertThat(html).contains("name=\"limit_" + key + "\"");
        verify(moderation, never()).updateBetaSettings(anyLong(), any());
        view.updateSettings(3L, "save", form, model);
        verify(moderation).updateBetaSettings(3L, settings);
        assertThatThrownBy(() -> view.updateSettings(2L, "save", form, model)).isInstanceOfSatisfying(
                ApiFailure.class, failure -> assertThat(failure.status().value()).isEqualTo(409));
        for (String invalid : List.of("-1", "0", "101", "NaN", "4.5")) {
            form.set("limit_suggestive", invalid);
            assertThatThrownBy(() -> view.updateSettings(3L, "save", form, model)).isInstanceOf(ApiFailure.class);
        }
        form.remove("limit_suggestive");
        assertThatThrownBy(() -> view.updateSettings(3L, "save", form, model)).isInstanceOf(ApiFailure.class);
        verify(moderation, times(1)).updateBetaSettings(anyLong(), any());
        when(moderation.betaSettings(null)).thenReturn(new SettingsRevision(4L, settings));
        view.settings("defaults", model);
        assertThat(render(model)).contains("Live · Block everywhere", "Live · 75%", "Live · Templates, rounds and photo text",
                "Unsaved changes").doesNotContain("value=\"75\"");
    }

    @Test
    void rulesEditorExplainsThatStoreBetaFlagsBlockBeforePublication() {
        var moderation = mock(ModerationRules.class);
        var view = new ModerationWebController(null, null, null, moderation, null, null, new ObjectMapper(), null, null);
        var state = new ModerationRulesState(1L, List.of()).counts7d(List.of()).starterRules(List.of());
        when(moderation.getModerationRules(null)).thenReturn(state);
        var model = new org.springframework.ui.ExtendedModelMap();
        view.rules(false, model);
        assertThat(render(model)).contains("Send to review").doesNotContain("Block before sharing");
        org.springframework.test.util.ReflectionTestUtils.setField(view, "prePublish", true);
        view.rules(false, model);
        assertThat(render(model)).contains("Block before sharing", "profile photos", "Beta settings").doesNotContain("Send to review");
    }

    @Test
    void urgentSubmissionComesFirstAndAccountActionsHaveSeparateConfirmations() {
        var moderation = mock(ReportReviews.class);
        var desk = mock(ReviewDesk.class);
        var view = new ModerationWebController(null, moderation, null, null, null, null, new ObjectMapper(), null, desk);
        UUID id = UUID.randomUUID();
        UUID batch = UUID.randomUUID();
        var now = OffsetDateTime.parse("2026-01-03T11:00:00Z");
        var reports = new ArrayList<>(Collections.nCopies(99, new ReportSubmission("Routine", now)));
        reports.add(new ReportSubmission("Urgent <example>", now).category(ReportCategory.SAFETY_THREAT));
        var review = new ReportReview(true, "Fixture", "", List.of(), true, false)
                .source(ModerationCaseSource.REPORT).reviewBatchId(batch).submissions(reports);
        when(moderation.reviewCase(id)).thenReturn(new ReportReviews.CaseDetail("ACCOUNT", review));

        var html = render(view.report(id, ReportQueue.QueueSource.URGENT, null, null).getModel());
        assertThat(html).contains("Urgent &lt;example&gt;", "Routine", batch.toString(), "100 reports",
                "view-photo?source=URGENT", "Remove profile photo only", "confirmSuspension", "confirmRemoval");
        assertThat(html.indexOf("Urgent &lt;example&gt;")).isLessThan(html.indexOf("Routine"));
    }

    @Test
    void attentionIncludesUnexpectedExportsWithNoDeadlineAndSeparateDeadlineLinks() {
        var now = OffsetDateTime.parse("2026-01-03T11:00:00Z");
        var item = new GdprSupportCases.CaseItem(UUID.randomUUID(), GdprSupportCases.Kind.UNEXPECTED_EXPORT,
                null, GdprSupportCases.Source.EMAIL, "INC-26", UUID.randomUUID(), null, now.toLocalDate(),
                null, new GdprSupportCases.Event(now, UUID.randomUUID()), null, null, null, null);
        var html = render(Map.of("exports", new DataExports.ConsolePage(List.of(), null),
                "urgentCases", new GdprSupportCases.CasePage(List.of(item), null),
                "overdueCases", new GdprSupportCases.CasePage(List.of(), null),
                "attention", new GdprSupportCases.Attention(1,0,2,3)));
        assertThat(html).contains("INC-26", "/gdpr/support/" + item.id(), "Verify identity",
                "bucket=TODAY", "bucket=WEEK", "No overdue cases.");
    }
}
