package app.howuliking.templates;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.*;

import app.howuliking.ApiFailure;
import app.howuliking.WriteReplay;
import app.howuliking.DirectoryPage;
import app.howuliking.generated.model.ModerationRuleSurface;
import app.howuliking.media.ContentScreeningService;
import app.howuliking.media.PublicationModerationService;
import app.howuliking.media.ReviewEvents;
import app.howuliking.rounds.RoundText;
import org.springframework.dao.EmptyResultDataAccessException;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.support.SqlArrayValue;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.server.ResponseStatusException;

@Service
public class TemplateService {
    private static String selectTemplate(String sourceColumn) {
        return """
            select t.updated_at page_key, t.id, t.name, t.description, t.public_token, t.owner_id,
                t.edit_revision,t.listed,t.first_listed_at,t.borrowed,%s as source_id,
                array(select m.tag_id from template_tag_memberships m where m.template_id=t.id order by m.slot) as tags,
                t.prompts as questions
            from templates t
            left join accounts owner on owner.id = t.owner_id and owner.deleted_at is null and owner.suspended_at is null
            where (t.owner_id is null or owner.id is not null)
            """.formatted(sourceColumn);
    }
    private static final String SELECT_TEMPLATE = selectTemplate("t.source_id");
    private final ReviewEvents reviews;
    private final TransactionTemplate transactions;
    private final JdbcTemplate jdbc;
    private final ContentScreeningService screening;
    private final PublicationModerationService publicationModeration;

    private final WriteReplay replay;

    private final TemplateAccess access;

    public TemplateService(TransactionTemplate transactions, JdbcTemplate jdbc, ContentScreeningService screening,
            PublicationModerationService publicationModeration, WriteReplay replay, TemplateAccess access, ReviewEvents reviews) {
        this.transactions = transactions;
        this.access = access;
        this.reviews = reviews;
        this.replay = replay;
        this.jdbc = jdbc;
        this.screening = screening;
        this.publicationModeration = publicationModeration;
    }

    public DirectoryPage<TemplateView> page(UUID owner, String q, String cursor) {
        String query = SELECT_TEMPLATE + """
                and t.owner_id=:owner and
                    (strpos(lower(t.name),lower(:q)) > 0 or exists (select from unnest(t.prompts) q(prompt)
                     where strpos(lower(q.prompt),lower(:q)) > 0))
                """;
        return DirectoryPage.read(jdbc, query, Map.of("owner", owner, "q", DirectoryPage.search(q)), cursor, true, this::template);
    }

    public TemplateView create(UUID owner, TemplateRequest request, String key) {
        validate(request);
        if (shared(request.visibility())) prepare(request.name(), request.description(), request.questions());
        return transactions.execute(tx -> enqueueShared(owner, createLocked(owner, request, key)));
    }

    private TemplateView createLocked(UUID owner, TemplateRequest request, String key) {
        access.lockAccount(owner);
        String fingerprint = request.description()==null && request.tagIds()==null && request.sourceId()==null
                ? replay.fingerprint(request.name().trim(), request.questions())
                : replay.fingerprint(request.name().trim(), request.questions(), request.description(), request.tagIds()==null ? null : new TreeSet<>(request.tagIds()), request.sourceId());
        if (request.visibility() != null) fingerprint = replay.fingerprint(fingerprint, request.visibility().name());
        if (key != null) {
            var previous = previousWrite(owner, key, fingerprint);
            if (previous.isPresent()) return previous.get();
        }
        if (request.sourceId() != null) {
            // The phone's saved questions survive a removed source. Only keep a live,
            // verified reference; guessing an ID must not reveal whether it exists.
            UUID source = jdbc.query("""
                    select t.id from templates t where t.id=? and (t.owner_id=? or exists
                      (select 1 from template_interactions s where s.account_id=? and s.template_id=t.id and s.saved)
                      or (t.listed and same_account_group(?, t.owner_id) and not exists(select from moderation_holds h where h.surface='TEMPLATE' and h.target_id=t.id and h.revision=t.edit_revision) and exists(select 1 from active_profiles p where p.id=t.owner_id)
                        and not exists(select 1 from blocks b where (b.blocker_id=? and b.blocked_id=t.owner_id)
                          or (b.blocked_id=? and b.blocker_id=t.owner_id)))) for key share
                    """, (row, index) -> row.getObject(1, UUID.class), request.sourceId(), owner, owner, owner, owner, owner)
                    .stream().findFirst().orElse(null);
            request = new TemplateRequest(request.name(), request.description(), request.questions(),
                    request.tagIds(), source, request.visibility());
        }
        return insert(owner, request, key, fingerprint, false);
    }

    private TemplateView insert(UUID owner, TemplateRequest request, String key, String fingerprint, boolean borrowed) {
        var inserted = jdbc.query("""
                insert into templates(owner_id,name,description,create_key,create_fingerprint,source_id,borrowed,prompts)
                values (?,?,?,?,?,?,?,?) on conflict(owner_id,create_key) do nothing returning id
                """, (row, index) -> row.getObject(1, UUID.class), owner, request.name().trim(), request.description(),
                key, fingerprint, request.sourceId(), borrowed, prompts(request.questions()));
        if (inserted.isEmpty()) {
            return previousWrite(owner, key, fingerprint).orElseThrow(
                    () -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Template is unavailable"));
        }
        UUID id = inserted.getFirst();
        if (borrowed) {
            jdbc.update("""
                    insert into template_tag_memberships(template_id,tag_id,slot)
                    select ?,tag_id,slot from template_tag_memberships where template_id=?
                    """, id, request.sourceId());
        } else {
            replaceTags(id, request.tagIds(), Set.of());
        }
        var created = get(owner, id);
        return shared(request.visibility()) ? setVisibility(owner, created, request.visibility()) : created;
    }

    public TemplateView update(UUID owner, UUID id, TemplateRequest request, Long expectedRevision) {
        validate(request);
        if (publicationModeration.enabled() && request.visibility() != TemplateVisibility.PRIVATE) {
            var previous = ownedSnapshot(owner, id);
            if (expectedRevision != null && previous.editRevision() == expectedRevision
                    && (previous.shareId() != null || shared(request.visibility()))) {
                prepare(request.name(), request.description() == null ? previous.description() : request.description(),
                        request.questions());
            }
        }
        return transactions.execute(tx -> enqueueShared(owner, updateLocked(owner, id, request, expectedRevision)));
    }

    private TemplateView updateLocked(UUID owner, UUID id, TemplateRequest request, Long expectedRevision) {
        var previous = lockedTemplate(owner, id);
        boolean questionsChanged = !previous.questions().equals(request.questions().stream().map(String::trim).toList());
        boolean tagsChanged = request.tagIds() != null && !request.tagIds().equals(previous.tagIds());
        var visibility = request.visibility() == null ? previous.visibility() : request.visibility();
        boolean visibilityChanged = visibility != previous.visibility();
        boolean textChanged = questionsChanged || !previous.name().equals(request.name().trim())
                || (request.description() != null && !request.description().equals(previous.description()));
        boolean contentChanged = textChanged || tagsChanged;
        boolean changed = contentChanged || visibilityChanged;
        if (changed && expectedRevision != null && expectedRevision != previous.editRevision())
            throw new ApiFailure(HttpStatus.CONFLICT, "TEMPLATE_CHANGED", "This template changed on another device.");
        if (previous.borrowed() || previous.everListed() && questionsChanged)
            throw new ApiFailure(HttpStatus.CONFLICT,"NEW_EDITION_REQUIRED","Save your changes as a new template.");
        if (!changed) return previous;
        if (expectedRevision == null)
            throw new ApiFailure(HttpStatus.PRECONDITION_REQUIRED, "TEMPLATE_REVISION_REQUIRED",
                    "Reopen this template in the updated app before editing it.");
        boolean staysListed = visibility == TemplateVisibility.LISTED;
        if (staysListed && request.description() != null && RoundText.isBlank(request.description())) throw descriptionRequired();
        if (contentChanged) {
            if (questionsChanged) {
                jdbc.update("update templates set name=?,description=coalesce(?,description),prompts=?,updated_at=now() where id=?",
                        request.name().trim(), request.description(), prompts(request.questions()), id);
            } else {
                jdbc.update("update templates set name=?,description=coalesce(?,description),updated_at=now() where id=?",
                        request.name().trim(), request.description(), id);
            }
            if (tagsChanged) replaceTags(id, request.tagIds(), previous.tagIds());
        }
        if (visibilityChanged && visibility == TemplateVisibility.PRIVATE) return unpublishLocked(owner, id);
        var edited = contentChanged ? get(owner, id) : previous;
        if (contentChanged && shared(visibility)) {
            requirePrepared(edited);
            if (staysListed && !visibilityChanged) {
                screening.checkDiscover(edited.name(), edited.description(), edited.questions());
            }
            if (textChanged && previous.shareId() != null) {
                screening.recordText(ModerationRuleSurface.TEMPLATE, id, edited.questions(), edited.name(), edited.description());
            }
        }
        return visibilityChanged ? setVisibility(owner, edited, visibility) : edited;
    }

    @Transactional
    public void delete(UUID owner, UUID id) {
        access.lockAccount(owner);
        // Deleting a source also updates each direct child's source_id.
        jdbc.queryForObject("""
                select count(*) from (select t.id from templates t where (t.id=? or t.source_id=?)
                    and exists(select 1 from templates p where p.id=? and p.owner_id=?)
                    order by t.id for no key update of t) locked
                """, Long.class, id, id, id, owner);
        if (jdbc.update("delete from templates where id=? and owner_id=?", id, owner) == 0)
            throw new org.springframework.security.access.AccessDeniedException("Template is not owned by this account");
    }

    public TemplateView get(UUID owner, UUID id) {
        return jdbc.query(selectTemplate("case when t.owner_id=? then t.source_id end") + """
                and t.id=? and (t.owner_id=? or t.owner_id is null or (
                    t.listed and same_account_group(?, t.owner_id)
                    and not exists(select from moderation_holds h
                        where h.surface='TEMPLATE' and h.target_id=t.id and h.revision=t.edit_revision)
                    and not exists(select from blocks b
                        where (b.blocker_id, b.blocked_id) in ((?, t.owner_id), (t.owner_id, ?)))
                ))
                """, this::template, owner, id, owner, owner, owner, owner).stream().findFirst()
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Template is unavailable"));
    }

    private TemplateView publishLocked(UUID owner, TemplateView template) {
        UUID id = template.id();
        if (Boolean.TRUE.equals(jdbc.queryForObject(
                "select moderation_removed from templates where id=? and owner_id=?", Boolean.class, id, owner))) {
            throw new ApiFailure(HttpStatus.FORBIDDEN, "TEMPLATE_MODERATION_REMOVED",
                    "This template cannot be published after moderation removal.");
        }
        if (template.borrowed()) throw new ApiFailure(HttpStatus.CONFLICT,"BORROWED_COPY","Customize this copy before sharing it.");
        screening.checkText(ModerationRuleSurface.TEMPLATE, template.questions(), template.name(), template.description());
        requirePrepared(template);
        if (template.shareId() != null) {
            return template;
        }
        String share = UUID.randomUUID().toString();
        jdbc.update("update templates set visibility='PUBLIC',public_token=?,updated_at=now() where id=?", share, id);
        screening.recordText(ModerationRuleSurface.TEMPLATE, id, template.questions(), template.name(), template.description());
        return get(owner, id);
    }

    private TemplateView unpublishLocked(UUID owner, UUID id) {
        jdbc.update("""
                update templates set visibility='UNPUBLISHED',public_token=null,updated_at=now(),
                    text_moderation_at=null,text_moderation_result=null where id=? and visibility='PUBLIC'
                """, id);
        return get(owner, id);
    }

    TemplateView visibility(UUID owner, UUID id, TemplateVisibility visibility, long expectedRevision) {
        if (shared(visibility) && publicationModeration.enabled()) {
            var snapshot = ownedSnapshot(owner, id);
            // Never send a newer private draft to moderation for an older publication request.
            // Check again under lock below, including retries of an already applied change.
            if (snapshot.editRevision() == expectedRevision && snapshot.visibility() != visibility) {
                prepare(snapshot.name(), snapshot.description(), snapshot.questions());
            }
        }
        return transactions.execute(tx -> {
            var current = lockedTemplate(owner, id);
            if (current.visibility() == visibility) return current;
            if (expectedRevision != current.editRevision())
                throw new ApiFailure(HttpStatus.CONFLICT, "TEMPLATE_CHANGED", "This template changed on another device.");
            return enqueueShared(owner, setVisibility(owner, current, visibility));
        });
    }

    private TemplateView enqueueShared(UUID owner, TemplateView template) {
        if (template.shareId() != null) reviews.enqueue("TEMPLATE", template.id(), template.editRevision(), owner);
        return template;
    }

    private TemplateView ownedSnapshot(UUID owner, UUID id) {
        return jdbc.query(SELECT_TEMPLATE + " and t.id=? and t.owner_id=?", this::template, id, owner)
                .stream().findFirst().orElseThrow(() ->
                        new org.springframework.security.access.AccessDeniedException("Template is not owned by this account"));
    }

    private TemplateView setVisibility(UUID owner, TemplateView template, TemplateVisibility visibility) {
        UUID id = template.id();
        if (visibility == TemplateVisibility.PRIVATE) return unpublishLocked(owner, id);
        var value = publishLocked(owner, template);
        boolean listed = visibility == TemplateVisibility.LISTED;
        if (listed && !Boolean.TRUE.equals(jdbc.queryForObject(
                "select exists(select 1 from active_profiles where id=?)", Boolean.class, owner))) {
            throw new ApiFailure(HttpStatus.CONFLICT, "PROFILE_REQUIRED", "Finish setting up your profile to list a template.");
        }
        if (listed && (RoundText.isBlank(value.description()) || value.description().length()>160)) throw descriptionRequired();
        if (listed) screening.checkDiscover(value.name(), value.description(), value.questions());
        if (value.listed() == listed) return value;
        jdbc.update("""
                update templates set listed=?, first_listed_at=case when ? then coalesce(first_listed_at,now())
                else first_listed_at end where id=?
                """,listed,listed,id);
        return get(owner,id);
    }

    static ApiFailure unavailable() {
        return new ApiFailure(HttpStatus.NOT_FOUND,"TEMPLATE_UNAVAILABLE","Template unavailable.");
    }

    private static ApiFailure descriptionRequired() {
        return new ApiFailure(HttpStatus.BAD_REQUEST,"DESCRIPTION_REQUIRED","Add a description of up to 160 characters to list this template.");
    }

    private TemplateView sourceForCopy(UUID viewer, String shareId) {
        String eligible = """
                not exists(select from moderation_holds h where h.surface='TEMPLATE' and h.target_id=t.id and h.revision=t.edit_revision) and t.public_token=? and t.visibility='PUBLIC' and not t.moderation_removed
                and not exists(select 1 from blocks b where (b.blocker_id=? and b.blocked_id=t.owner_id)
                    or (b.blocked_id=? and b.blocker_id=t.owner_id))
                """;
        // A locking SELECT can wait for an edit while its child subqueries retain the
        // pre-edit snapshot. Start the question and tag read after acquiring the lock.
        var locked = jdbc.query("select t.id from templates t where " + eligible + " for share of t",
                (row, index) -> row.getObject(1, UUID.class), shareId, viewer, viewer);
        if (locked.isEmpty()) throw unavailable();
        return jdbc.query(SELECT_TEMPLATE + " and t.id=? and " + eligible, this::template,
                locked.getFirst(), shareId, viewer, viewer).stream().findFirst().orElseThrow(TemplateService::unavailable);
    }

    @Transactional
    public TemplateView copy(UUID owner, UUID token, String key) {
        String shareId = token.toString();
        UUID author = access.lockActorAndFindAuthor(owner, shareId);
        String fingerprint = key == null ? null : replay.fingerprint("copy", shareId);
        if (key != null) {
            // The committed copy belongs to this caller even after the author withdraws the source.
            var previous = previousWrite(owner, key, fingerprint);
            if (previous.isPresent()) return previous.get();
        }
        access.lockSharingPair(owner, author);
        TemplateView source = sourceForCopy(owner,shareId);
        jdbc.update("""
                insert into template_interactions as i(account_id,template_id,saved) values(?,?,true)
                on conflict(account_id,template_id) do update set saved=true where not i.saved
                """, owner, source.id());
        // The upsert locks the receipt even for a repeated save, serializing concurrent copies.
        var existing = jdbc.query(SELECT_TEMPLATE + " and t.owner_id=? and t.source_id=? and t.borrowed for key share of t",
                this::template, owner, source.id());
        if (!existing.isEmpty()) {
            var copy = existing.getFirst();
            if (key != null) jdbc.update("""
                    insert into template_copy_replays(owner_id,request_key,fingerprint,copy_id) values (?,?,?,?)
                    """, owner, key, fingerprint, copy.id());
            return copy;
        }
        var request = new TemplateRequest(source.name(), source.description(), source.questions(),source.tagIds(),source.id(),null);
        validate(request);
        return insert(owner, request, key, fingerprint,true);
    }

    private Optional<TemplateView> previousWrite(UUID owner, String key, String fingerprint) {
        // Creates and copies share a request-key namespace, including aliases that
        // point at an existing copy. Serialize only requests using this exact key.
        jdbc.queryForObject("select pg_advisory_xact_lock(hashtextextended(?,0))",
                (r, i) -> true, "template-write:" + owner + ":" + key);
        var prior = jdbc.query("""
                select id,create_fingerprint from templates where owner_id=? and create_key=?
                union all
                select copy_id,fingerprint from template_copy_replays where owner_id=? and request_key=?
                """, (row, index) -> {
                    WriteReplay.requireMatch(row.getString(2), fingerprint);
                    return row.getObject(1, UUID.class);
                }, owner, key, owner, key);
        return prior.stream().findFirst().map(id -> get(owner, id));
    }

    private TemplateView template(ResultSet rs, int row) throws SQLException {
        return new TemplateView(rs.getObject("id", UUID.class), rs.getString("name"), rs.getString("description"),
                rs.getString("public_token"), List.of((String[]) rs.getArray("questions").getArray()),rs.getObject("owner_id")==null,
                rs.getBoolean("listed"),rs.getObject("first_listed_at")!=null,rs.getBoolean("borrowed"),rs.getObject("source_id",UUID.class),
                new LinkedHashSet<>(Arrays.asList((String[])rs.getArray("tags").getArray())), rs.getLong("edit_revision"));
    }

    private void replaceTags(UUID id, Set<String> tags, Set<String> previous) {
        if (tags == null) return;
        if (!previous.isEmpty()) jdbc.update("delete from template_tag_memberships where template_id=?", id);
        if (tags.isEmpty()) return;
        // The locked snapshot allows keeping a retired tag, never adding one.
        int added = jdbc.update("""
                insert into template_tag_memberships(template_id, tag_id, slot)
                select ?, t.id, requested.slot
                from unnest(?::text[]) with ordinality as requested(id, slot)
                join template_tags t on t.id=requested.id
                where t.active or t.id=any(?::text[])
                """, id, new SqlArrayValue("text", tags.toArray()), new SqlArrayValue("text", previous.toArray()));
        if (added != tags.size()) throw invalidTag();
    }

    private static ApiFailure invalidTag() {
        return new ApiFailure(HttpStatus.BAD_REQUEST, "INVALID_TAG", "Choose up to three available tags.");
    }

    private static SqlArrayValue prompts(List<String> questions) {
        return new SqlArrayValue("text", questions.stream().map(String::trim).toArray());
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
        if (request.tagIds() != null && (request.tagIds().size() > 3
                || request.tagIds().stream().anyMatch(tag -> tag == null || tag.isBlank()))) {
            throw invalidTag();
        }
        screening.checkText(ModerationRuleSurface.TEMPLATE, request.questions(), request.name(), request.description());
    }

    private void prepare(String name, String description, List<String> questions) {
        publicationModeration.prepareText(ModerationRuleSurface.TEMPLATE,
                Map.of("name", name.trim(), "description", description == null ? "" : description,
                        "questions", questions.stream().map(String::trim).toList()));
    }

    private void requirePrepared(TemplateView template) {
        publicationModeration.requireTextAllowed(ModerationRuleSurface.TEMPLATE,
                Map.of("name", template.name(), "description", template.description() == null ? "" : template.description(),
                        "questions", template.questions()));
    }

    private static boolean shared(TemplateVisibility visibility) {
        return visibility != null && visibility != TemplateVisibility.PRIVATE;
    }

    private TemplateView lockedTemplate(UUID owner, UUID id) {
        access.lockAccount(owner);
        try {
            jdbc.queryForObject("select id from templates where id=? and owner_id=? for update", UUID.class, id, owner);
        } catch (EmptyResultDataAccessException e) {
            throw new org.springframework.security.access.AccessDeniedException("Template is not owned by this account");
        }
        // Read tags in a fresh statement after any concurrent editor has released the lock.
        return get(owner, id);
    }
}
