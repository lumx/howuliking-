package app.howuliking.templates;

import java.time.OffsetDateTime;
import java.util.*;

import app.howuliking.ApiFailure;
import app.howuliking.media.ContentScreeningService;
import org.springframework.dao.EmptyResultDataAccessException;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class TemplateService {
    private final JdbcTemplate jdbc;
    private final ContentScreeningService screening;

    public TemplateService(JdbcTemplate jdbc, ContentScreeningService screening) {
        this.jdbc = jdbc;
        this.screening = screening;
    }

    public List<TemplateView> list(UUID owner) {
        return jdbc.query("""
            select id,name,description,visibility,public_token,created_at,updated_at,owner_id
            from templates
            where owner_id=? or owner_id is null
            order by owner_id nulls first, updated_at desc
            """, (rs, n) -> load(rs.getObject("id", UUID.class), rs.getString("name"), rs.getString("description"),
                rs.getString("visibility"), rs.getString("public_token"), rs.getObject("created_at", OffsetDateTime.class),
                rs.getObject("updated_at", OffsetDateTime.class), rs.getObject("owner_id") == null), owner);
    }

    @Transactional
    public TemplateView create(UUID owner, TemplateRequest request) {
        validate(request);
        UUID id = jdbc.queryForObject("insert into templates(owner_id,name,description) values (?,?,?) returning id",
            UUID.class, owner, request.name().trim(), request.description());
        replaceQuestions(id, request.questions());
        return get(owner, id);
    }

    @Transactional
    public TemplateView update(UUID owner, UUID id, TemplateRequest request) {
        own(owner, id);
        validate(request);
        jdbc.update("update templates set name=?,description=?,updated_at=now() where id=?",
            request.name().trim(), request.description(), id);
        replaceQuestions(id, request.questions());
        return get(owner, id);
    }

    @Transactional
    public void delete(UUID owner, UUID id) {
        own(owner, id);
        jdbc.update("delete from templates where id=?", id);
    }

    public TemplateView get(UUID owner, UUID id) {
        return jdbc.queryForObject("""
            select id,name,description,visibility,public_token,created_at,updated_at,owner_id
            from templates where id=? and (owner_id=? or owner_id is null or visibility='PUBLIC')
            """, (rs, n) -> load(rs.getObject("id", UUID.class), rs.getString("name"), rs.getString("description"),
                rs.getString("visibility"), rs.getString("public_token"), rs.getObject("created_at", OffsetDateTime.class),
                rs.getObject("updated_at", OffsetDateTime.class), rs.getObject("owner_id") == null), id, owner);
    }

    @Transactional
    public TemplateView publish(UUID owner, UUID id) {
        own(owner, id);
        var template = get(owner, id);
        screening.checkText(template.name(), String.join(" ", template.questions()));
        if (template.shareId() != null) {
            return template;
        }
        String share = UUID.randomUUID().toString();
        jdbc.update("update templates set visibility='PUBLIC',public_token=?,updated_at=now() where id=?", share, id);
        return get(owner, id);
    }

    @Transactional
    public void unpublish(UUID owner, UUID id) {
        own(owner, id);
        jdbc.update("update templates set visibility='UNPUBLISHED',public_token=null,updated_at=now() where id=?", id);
    }

    public TemplateView publicTemplate(String shareId) {
        try {
            return jdbc.queryForObject("""
                select id,name,description,visibility,public_token,created_at,updated_at
                from templates where public_token=? and visibility='PUBLIC'
                """, (rs, n) -> load(rs.getObject("id", UUID.class), rs.getString("name"), rs.getString("description"),
                    rs.getString("visibility"), rs.getString("public_token"), rs.getObject("created_at", OffsetDateTime.class),
                    rs.getObject("updated_at", OffsetDateTime.class), false), shareId);
        } catch (EmptyResultDataAccessException e) {
            throw new org.springframework.web.server.ResponseStatusException(
                org.springframework.http.HttpStatus.NOT_FOUND, "Template is not public");
        }
    }

    @Transactional
    public TemplateView copy(UUID owner, String shareId) {
        TemplateView source = publicTemplate(shareId);
        return create(owner, new TemplateRequest(source.name(), source.description(), source.questions()));
    }

    private TemplateView load(UUID id, String name, String description, String visibility, String share,
                              OffsetDateTime created, OffsetDateTime updated, boolean builtIn) {
        List<String> questions = jdbc.query("""
            select prompt from template_questions where template_id=? order by position
            """, (rs, n) -> rs.getString("prompt"), id);
        return new TemplateView(id, name, description, visibility, share, questions, created, updated, builtIn);
    }

    private void replaceQuestions(UUID id, List<String> questions) {
        jdbc.update("delete from template_questions where template_id=?", id);
        for (int i = 0; i < questions.size(); i++) {
            jdbc.update("insert into template_questions(template_id,position,prompt) values (?,?,?)",
                id, i, questions.get(i).trim());
        }
    }

    private void validate(TemplateRequest request) {
        if (request == null || request.name() == null || request.name().isBlank()) {
            throw new ApiFailure(HttpStatus.BAD_REQUEST, "TEMPLATE_NAME_REQUIRED", "Enter a template name.");
        }
        if (request.questions() == null || request.questions().isEmpty() || request.questions().size() > 10) {
            throw new ApiFailure(HttpStatus.BAD_REQUEST, "TEMPLATE_QUESTIONS_REQUIRED", "Add between 1 and 10 questions.");
        }
        if (request.name().trim().length() > 80) {
            throw new ApiFailure(HttpStatus.BAD_REQUEST, "TEMPLATE_NAME_TOO_LONG", "Use 80 characters or fewer.");
        }
        if (request.questions().stream().anyMatch(q -> q == null || q.isBlank() || q.trim().length() > 120)) {
            throw new ApiFailure(HttpStatus.BAD_REQUEST, "INVALID_TEMPLATE_QUESTION", "Use 1 to 120 characters per question.");
        }
        screening.checkText(request.name(), String.join(" ", request.questions()));
    }

    private void own(UUID owner, UUID id) {
        try {
            jdbc.queryForObject("select id from templates where id=? and owner_id=? for update", UUID.class, id, owner);
        } catch (EmptyResultDataAccessException e) {
            throw new org.springframework.security.access.AccessDeniedException("Template is not owned by this account");
        }
    }
}
