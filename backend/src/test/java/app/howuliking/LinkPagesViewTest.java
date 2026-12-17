package app.howuliking;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Locale;

import org.junit.jupiter.api.Test;
import org.springframework.web.servlet.ModelAndView;
import org.thymeleaf.context.Context;
import org.thymeleaf.spring6.SpringTemplateEngine;
import org.thymeleaf.templateresolver.ClassLoaderTemplateResolver;
import tools.jackson.databind.ObjectMapper;

import static org.assertj.core.api.Assertions.assertThat;

class LinkPagesViewTest {
    private final SpringTemplateEngine engine = new SpringTemplateEngine();

    LinkPagesViewTest() {
        var resolver = new ClassLoaderTemplateResolver();
        resolver.setPrefix("templates/");
        resolver.setSuffix(".html");
        resolver.setCharacterEncoding("UTF-8");
        engine.setTemplateResolver(resolver);
    }

    private String render(ModelAndView page) {
        return engine.process(page.getViewName(), new Context(Locale.ENGLISH, page.getModel()));
    }

    @Test
    void betaPagesRenderWithThePackagedPublicSettings() throws Exception {
        var config = new ObjectMapper().readTree(Path.of("../config/workstation/store-pages.json").toFile());
        var pages = new LinkPages("", config.get("RATING_SUPPORT_EMAIL").asString(), "", "howuliking", "", "",
                config.get("RATING_OPERATOR_NAME").asString(), config.get("RATING_PRIVACY_DETAILS").asString());
        org.springframework.test.util.ReflectionTestUtils.setField(pages, "prePublish", true);
        for (var page : List.of(pages.home(), pages.terms(), pages.childSafety(), pages.support(),
                pages.privacy(), pages.deleteAccount())) {
            String html = render(page);
            String path = page.getModel().get("sitePath").toString();
            assertThat(html).contains("href=\"/support\"", "href=\"/privacy\"", "href=\"/delete-account\"")
                    .doesNotContain("TODO", "Email support is unavailable", "notice is incomplete", "data-export-open");
            if (List.of("/support", "/delete-account", "/privacy").contains(path)) {
                assertThat(html).contains("href=\"mailto:" + config.get("RATING_SUPPORT_EMAIL").asString());
            }
            if (Boolean.getBoolean("previewStorePages")) {
                Path target = Path.of("target/store-pages" + path);
                Files.createDirectories(target);
                Files.writeString(target.resolve("index.html"), html);
            }
        }
        assertThat(render(pages.home())).contains("Operated by " + config.get("RATING_OPERATOR_NAME").asString());
        assertThat(render(pages.privacy())).contains("data-privacy-ready=\"true\"", "Kosovo", "Cloudflare",
                "legitimate interests", "consent", "aip.rks-gov.net", "id=\"retention\"", "href=\"#photos\"",
                "90 days after closure").doesNotContain("visible before checks finish");
        assertThat(render(pages.support())).contains("Without an account", "human review", "Send report");
        assertThat(render(pages.deleteAccount())).contains("Send deletion code", "What can remain", "verification code");
    }

    @Test
    void anUnfinishedNoticeDoesNotPassOrExposeInternalDrafts() {
        var pages = new LinkPages("", "help@howuliking.org", "", "howuliking", "", "", "how u liking?", "TODO draft");
        assertThat(render(pages.privacy())).contains("notice is incomplete", "mailto:help@howuliking.org")
                .doesNotContain("data-privacy-ready", "TODO draft", "Data controller · how u liking?");
        assertThat(render(pages.home())).doesNotContain("Operated by how u liking?");
    }

    @Test
    void privateLinkPagesKeepTheirAppActionsSeparateFromThePublicSite() {
        var pages = new LinkPages("", "help@howuliking.org", "", "howuliking", "", "", "Operator", "Reviewed details");
        var response = new org.springframework.mock.web.MockHttpServletResponse();
        String id = "11111111-2222-3333-4444-555555555555";
        assertThat(render(pages.dataDownload(id, response))).contains("howuliking:///data-download?request=" + id,
                "data-export-open", "data-download-link.js").doesNotContain("mailto:", "class=\"masthead\"");
        assertThat(render(pages.round(id, response))).contains("howuliking:///r/" + id)
                .doesNotContain("data-export-open", "mailto:");
        assertThat(response.getHeader("Cache-Control")).contains("no-store");
    }

    @Test
    void configuredPagesOfferTheSameCopyableAddressAndEmailAction() {
        var pages = new LinkPages("", "help+beta@howuliking.org", "", "howuliking", "", "",
                "Operator <fixture>", "Reviewed details");
        for (var page : List.of(pages.support(), pages.privacy(), pages.deleteAccount())) {
            assertThat(render(page)).containsSubsequence("<!--email_off-->", "href=\"mailto:help+beta@howuliking.org",
                    "<p>help+beta@howuliking.org</p>", "<!--/email_off-->").doesNotContain("TODO");
        }
        assertThat(render(pages.terms())).contains("Version 2", "adults aged 18 and over",
                "When self-ratings are enabled", "score your own appearance",
                "yourself alone", "Never rate a minor", "online templates or profile photos");
        assertThat(render(pages.childSafety())).contains("Child safety concern", "Do not attach or forward");
        assertThat(render(pages.deleteAccount())).containsSubsequence("without reinstalling",
                "?subject=Delete%20my%20how%20u%20liking%20account", "Delete in the app", "90 days", "30 days");
        assertThat(render(pages.privacy())).contains("data-privacy-ready=\"true\"", "Operator &lt;fixture&gt;",
                "Photos and safety checks", "visible before checks finish");
        org.springframework.test.util.ReflectionTestUtils.setField(pages, "prePublish", true);
        assertThat(render(pages.privacy())).contains("private storage before sharing", "malware", "unpublished")
                .doesNotContain("visible before checks finish");
        assertThat(render(pages.support())).contains("Never email a sign-in code", "Do not send the image");
    }

    @Test
    void missingContactDoesNotOfferEmailOrHideInAppActions() {
        var pages = new LinkPages("", "help@example.test", "", "howuliking", "", "", "Operator", "Reviewed details");
        for (var page : List.of(pages.support(), pages.privacy(), pages.deleteAccount())) {
            assertThat(render(page)).contains("Email support is unavailable")
                    .doesNotContain("TODO", "mailto:", "help@example.test", "data-privacy-ready");
        }
        assertThat(render(pages.deleteAccount())).contains("Delete in the app");
        assertThat(render(pages.support())).contains("use Report");
    }
}
