package app.howuliking.templates;

import app.howuliking.generated.model.Template;
import app.howuliking.generated.model.TemplateInput;
import org.mapstruct.Mapper;

@Mapper
interface TemplateMapper {
    TemplateRequest request(TemplateInput input);
    Template template(TemplateView view);
}
