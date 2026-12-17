package app.howuliking;

import java.util.Arrays;
import java.util.Set;

import org.junit.jupiter.api.Test;
import org.springframework.context.annotation.ClassPathScanningCandidateComponentProvider;
import org.springframework.core.annotation.AnnotatedElementUtils;
import org.springframework.core.type.filter.AnnotationTypeFilter;
import org.springframework.http.ResponseEntity;
import org.springframework.stereotype.Controller;
import org.springframework.stereotype.Repository;
import org.springframework.stereotype.Service;

import static org.assertj.core.api.Assertions.assertThat;

class BackendBoundariesTest {
    private static final Set<String> COMMAND_PACKAGES = Set.of("app.howuliking.people", "app.howuliking.activity",
            "app.howuliking.rounds", "app.howuliking.voting", "app.howuliking.templates");

    @Test
    void controllersAreEntryPointsAndCommandsStayIndependentOfHttp() throws ClassNotFoundException {
        var scanner = new ClassPathScanningCandidateComponentProvider(false);
        for (var annotation : Set.of(Controller.class, Service.class, Repository.class)) {
            scanner.addIncludeFilter(new AnnotationTypeFilter(annotation));
        }
        var beans = scanner.findCandidateComponents("app.howuliking");
        assertThat(beans).isNotEmpty();
        for (var bean : beans) {
            var type = Class.forName(bean.getBeanClassName(), false, getClass().getClassLoader());
            var controller = AnnotatedElementUtils.hasAnnotation(type, Controller.class);
            var commandPackage = COMMAND_PACKAGES.contains(type.getPackageName());
            for (var constructor : type.getDeclaredConstructors()) {
                for (var dependency : constructor.getParameterTypes()) {
                    assertThat(AnnotatedElementUtils.hasAnnotation(dependency, Controller.class))
                            .as("%s injects controller %s", type, dependency).isFalse();
                    if (controller && (commandPackage || type == ModerationController.class)) {
                        assertThat(dependency.getPackageName()).as("%s injects JDBC", type)
                                .doesNotStartWith("org.springframework.jdbc");
                    }
                }
            }
            if (controller || !commandPackage) continue;
            for (var method : type.getDeclaredMethods()) {
                assertThat(method.getReturnType()).as(method.toString()).isNotEqualTo(ResponseEntity.class);
                assertThat(Arrays.stream(method.getParameterTypes())
                        .filter(parameter -> parameter.getPackageName().equals("app.howuliking.generated.model"))
                        .map(Class::getSimpleName)).as(method.toString())
                        .noneMatch(name -> name.endsWith("Input") || name.endsWith("Request")
                                || name.endsWith("Change") || name.endsWith("Changes") || name.endsWith("Update")
                                || name.equals("RecipientSelection") || name.equals("FriendDecision"));
            }
        }
    }
}
