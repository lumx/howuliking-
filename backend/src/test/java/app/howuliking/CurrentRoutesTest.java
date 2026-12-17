package app.howuliking;

import org.junit.jupiter.api.Test;

class CurrentRoutesTest extends ActivityApiFixture {
    @Test
    void registerOnlyCurrentOperations() {
        var mappings = context.getBean("requestMappingHandlerMapping",
                org.springframework.web.servlet.mvc.method.annotation.RequestMappingHandlerMapping.class);
        var handlers = mappings.getHandlerMethods().values().stream()
                .map(handler -> handler.getMethod().getName()).toList();
        org.assertj.core.api.Assertions.assertThat(handlers)
                .contains("editGroup","changeTemplateVisibility","updateTemplateInteraction",
                        "listActivityFeed","updateNotificationPreference","pageReports")
                .doesNotContain("editGroupMembers","saveGroup","setTemplateVisibility","recordTemplateSave",
                        "favouriteTemplate","unfavouriteTemplate","rateTemplate","removeTemplateRating",
                        "publishTemplate","unpublishTemplate","listActivity","saveNotificationPreferences");
        org.assertj.core.api.Assertions.assertThat(mappings.getHandlerMethods().keySet())
                .noneMatch(mapping -> mapping.getPatternValues().contains("/v1/moderation/reports"));
    }
}
