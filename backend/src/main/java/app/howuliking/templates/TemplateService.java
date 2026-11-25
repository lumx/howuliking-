package app.howuliking.templates;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.OffsetDateTime;
import java.util.*;

import app.howuliking.ApiFailure;
import app.howuliking.WriteReplay;
import app.howuliking.DirectoryPage;
import app.howuliking.media.ContentScreeningService;
import app.howuliking.rounds.RoundText;
import org.springframework.dao.EmptyResultDataAccessException;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.support.SqlArrayValue;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

@Service
public class TemplateService {
    private static final String SELECT_TEMPLATE = """
            select t.updated_at page_key, t.id, t.name, t.description, t.visibility, t.public_token, t.created_at, t.updated_at, t.owner_id, t.create_fingerprint,
                array(select q.prompt from template_questions q where q.template_id = t.id order by q.position) as questions
            from templates t
            left join accounts owner on owner.id = t.owner_id and owner.deleted_at is null and owner.suspended_at is null
            where (t.owner_id is null or owner.id is not null)
            """;
    private final JdbcTemplate jdbc;
    private final ContentScreeningService screening;

    private final WriteReplay replay;

    public TemplateService(JdbcTemplate jdbc, ContentScreeningService screening, WriteReplay replay) {
        this.replay = replay;
        this.jdbc = jdbc;
        this.screening = screening;
    }

    public List<TemplateView> list(UUID owner) {
        return jdbc.query(SELECT_TEMPLATE + """
            and (t.owner_id=? or t.owner_id is null) order by t.owner_id nulls first, t.updated_at desc
            """, this::template, owner);
    }

    public DirectoryPage<TemplateView> page(UUID owner, String q, String cursor) {
        String query = SELECT_TEMPLATE + """
                and (t.owner_id=:owner or t.owner_id is null) and
                    (strpos(lower(t.name),lower(:q)) > 0 or exists (select 1 from template_questions q
                     where q.template_id=t.id and strpos(lower(q.prompt),lower(:q)) > 0))
                """;
        return DirectoryPage.read(jdbc, query, Map.of("owner", owner, "q", DirectoryPage.search(q)), cursor, true, this::template);
    }

    @Transactional
    public TemplateView create(UUID owner, TemplateRequest request, String key) {
        lockActiveOwner(owner);
        validate(request);
        String fingerprint = key == null ? null : replay.fingerprint(request.name().trim(), request.questions());
        return insert(owner, request, key, fingerprint);
    }

    private TemplateView insert(UUID owner, TemplateRequest request, String key, String fingerprint) {
        var inserted = jdbc.query("""
                insert into templates(owner_id,name,description,create_key,create_fingerprint) values (?,?,?,?,?)
                on conflict(owner_id,create_key) do nothing returning id
                """, (row, index) -> row.getObject(1, UUID.class), owner, request.name().trim(), request.description(), key, fingerprint);
        if (inserted.isEmpty()) {
            return previousWrite(owner, key, fingerprint).orElseThrow(
                    () -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Template is unavailable"));
        }
        UUID id = inserted.getFirst();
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
        return jdbc.query(SELECT_TEMPLATE + """
            and t.id=? and (t.owner_id=? or t.owner_id is null or t.visibility='PUBLIC')
            """, this::template, id, owner).stream().findFirst()
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Template is unavailable"));
    }

    @Transactional
    public TemplateView publish(UUID owner, UUID id) {
        own(owner, id);
        if (Boolean.TRUE.equals(jdbc.queryForObject(
                "select moderation_removed from templates where id=? and owner_id=?", Boolean.class, id, owner))) {
            throw new ApiFailure(HttpStatus.FORBIDDEN, "TEMPLATE_MODERATION_REMOVED",
                    "This template cannot be published after moderation removal.");
        }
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
    public TemplateView unpublish(UUID owner, UUID id) {
        own(owner, id);
        jdbc.update("update templates set visibility='UNPUBLISHED',public_token=null,updated_at=now() where id=?", id);
        return get(owner, id);
    }

    public TemplateView publicTemplate(String shareId) {
        return jdbc.query(SELECT_TEMPLATE + "and t.owner_id is not null and t.public_token=? and t.visibility='PUBLIC'",
                this::template, shareId).stream().findFirst()
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Template is not public"));
    }

    @Transactional
    public TemplateView copy(UUID owner, String shareId, String key) {
        lockActiveOwner(owner);
        String fingerprint = key == null ? null : replay.fingerprint("copy", shareId);
        if (key != null) {
            // The committed copy belongs to this caller even after the author withdraws the source.
            var previous = previousWrite(owner, key, fingerprint);
            if (previous.isPresent()) return previous.get();
        }
        TemplateView source = publicTemplate(shareId);
        var request = new TemplateRequest(source.name(), source.description(), source.questions());
        validate(request);
        return insert(owner, request, key, fingerprint);
    }

    private Optional<TemplateView> previousWrite(UUID owner, String key, String fingerprint) {
        return jdbc.query(SELECT_TEMPLATE + "and t.owner_id=? and t.create_key=? for share of t",
                (row, index) -> {
                    WriteReplay.requireMatch(row.getString("create_fingerprint"), fingerprint);
                    return template(row, index);
                }, owner, key).stream().findFirst();
    }

    private TemplateView template(ResultSet rs, int row) throws SQLException {
        return new TemplateView(rs.getObject("id", UUID.class), rs.getString("name"), rs.getString("description"),
                rs.getString("visibility"), rs.getString("public_token"), List.of((String[]) rs.getArray("questions").getArray()),
                rs.getObject("created_at", OffsetDateTime.class), rs.getObject("updated_at", OffsetDateTime.class),
                rs.getObject("owner_id") == null);
    }

    private void replaceQuestions(UUID id, List<String> questions) {
        jdbc.update("delete from template_questions where template_id=?", id);
        jdbc.update("""
                insert into template_questions(template_id,position,prompt)
                select ?, position - 1, prompt from unnest(?::text[]) with ordinality as q(prompt,position)
                """, id, new SqlArrayValue("text",
                    questions.stream().map(String::trim).toArray()));
    }

    private void validate(TemplateRequest request) {
        if (request == null || RoundText.isBlank(request.name())) {
            throw new ApiFailure(HttpStatus.BAD_REQUEST, "TEMPLATE_NAME_REQUIRED", "Enter a template name.");
        }
        if (request.questions() == null || request.questions().isEmpty() || request.questions().size() > 10) {
            throw new ApiFailure(HttpStatus.BAD_REQUEST, "TEMPLATE_QUESTIONS_REQUIRED", "Add between 1 and 10 questions.");
        }
        if (request.name().trim().length() > 80) {
            throw new ApiFailure(HttpStatus.BAD_REQUEST, "TEMPLATE_NAME_TOO_LONG", "Use 80 characters or fewer.");
        }
        if (request.questions().stream().anyMatch(q -> RoundText.isBlank(q) || q.trim().length() > 120)) {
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

    private void lockActiveOwner(UUID owner) {
        try {
            jdbc.queryForObject("""
                    select id from accounts
                    where id=? and deleted_at is null and suspended_at is null
                    for share
                    """, UUID.class, owner);
        } catch (EmptyResultDataAccessException e) {
            throw new org.springframework.security.access.AccessDeniedException("Template owner is unavailable");
        }
    }
}
