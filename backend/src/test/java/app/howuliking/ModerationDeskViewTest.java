package app.howuliking;

import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;

import app.howuliking.generated.model.ModerationCaseSource;
import app.howuliking.generated.model.ReportCategory;
import app.howuliking.generated.model.ReportReview;
import app.howuliking.generated.model.ReportSubmission;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.mock.web.MockServletContext;
import org.thymeleaf.context.WebContext;
import org.thymeleaf.spring6.SpringTemplateEngine;
import org.thymeleaf.templateresolver.ClassLoaderTemplateResolver;
import org.thymeleaf.web.servlet.JakartaServletWebApplication;
import tools.jackson.databind.ObjectMapper;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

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
    void urgentSubmissionComesFirstAndAccountActionsHaveSeparateConfirmations() {
        var moderation = mock(ModerationController.class);
        var desk = mock(ReviewDesk.class);
        var view = new ModerationWebController(moderation, new ObjectMapper(), null, desk);
        UUID id = UUID.randomUUID();
        UUID batch = UUID.randomUUID();
        var now = OffsetDateTime.parse("2026-01-03T11:00:00Z");
        var reports = new ArrayList<>(Collections.nCopies(99, new ReportSubmission("Routine", now)));
        reports.add(new ReportSubmission("Urgent <example>", now).category(ReportCategory.SAFETY_THREAT));
        var review = new ReportReview(true, "Fixture", "", List.of(), true, false)
                .source(ModerationCaseSource.REPORT).reviewBatchId(batch).submissions(reports);
        when(moderation.reviewCase(id)).thenReturn(new ModerationController.CaseDetail("ACCOUNT", review));

        var html = render(view.report(id, ModerationController.QueueSource.URGENT, null, null).getModel());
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
