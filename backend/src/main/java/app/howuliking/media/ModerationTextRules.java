package app.howuliking.media;

import java.io.IOException;
import java.text.Normalizer;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.Function;
import java.util.regex.Pattern;
import java.util.stream.Collectors;

import app.howuliking.ApiFailure;
import app.howuliking.generated.model.ModerationRuleAction;
import app.howuliking.generated.model.ModerationRuleCount;
import app.howuliking.generated.model.ModerationRuleMatch;
import app.howuliking.generated.model.ModerationRuleMatchStrategy;
import app.howuliking.generated.model.ModerationRuleMode;
import app.howuliking.generated.model.ModerationRuleSurface;
import app.howuliking.generated.model.ModerationRulesEvaluation;
import app.howuliking.generated.model.ModerationRulesEvaluationSample;
import app.howuliking.generated.model.ModerationRulesEvaluationSummary;
import app.howuliking.generated.model.ModerationRulesMatch;
import app.howuliking.generated.model.ModerationRulesPreview;
import app.howuliking.generated.model.ModerationRulesPreviewInput;
import app.howuliking.generated.model.ModerationRulesState;
import app.howuliking.generated.model.ModerationRulesUpdate;
import app.howuliking.generated.model.ModerationTextRule;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.ObjectMapper;

@Service
public class ModerationTextRules {
    private static final String LEGACY_TERMS = "hot or not,ugliest,rate my body,rate my looks,rate my face,"
            + "rate their appearance,rate their looks,rate their face,rate their body,how attractive,"
            + "rank their looks,prettiest friend,who is hotter";
    private static final UUID IMPORTED = UUID.fromString("00000000-0000-0000-0000-000000000001");
    public static final int MAX_RULES = 32;
    public static final int MAX_RULE_NAME_LENGTH = 60;
    public static final int MAX_PHRASES_PER_RULE = 128;
    public static final int MAX_PHRASE_LENGTH = 120;
    private static final int MAX_TOTAL_PHRASES = 256;
    private static final Pattern SEPARATORS = Pattern.compile("[^\\p{L}\\p{N}]+");
    private static final List<ModerationRuleSurface> PUBLICATION_SURFACES =
            List.of(ModerationRuleSurface.ROUND, ModerationRuleSurface.TEMPLATE);
    private static final TypeReference<List<ModerationTextRule>> SAVED_RULES = new TypeReference<>() {};
    private static final TypeReference<List<String>> STARTER_PHRASES = new TypeReference<>() {};
    private static final TypeReference<List<EvaluationExample>> EVALUATION_EXAMPLES = new TypeReference<>() {};

    private final JdbcClient jdbc;
    private final ObjectMapper json;
    private final ApplicationEventPublisher events;
    private final boolean enabled;
    private final boolean prePublish;
    private final long refreshNanos;
    private final List<String> configuredTerms;
    private final List<EvaluationExample> examples;
    private final ModerationTextRule importedRule;
    private final AtomicReference<PublicationRules> publicationRules =
            new AtomicReference<>(new PublicationRules(null, 0, true));
    private volatile Bootstrap bootstrap;

    public ModerationTextRules(JdbcClient jdbc, ObjectMapper json, ApplicationEventPublisher events,
            @Value("${rating.screened-terms:#{null}}") String configuredTerms,
            @Value("${rating.moderation.single-owner:false}") boolean singleOwner,
            @Value("${rating.moderation.observe-only:false}") boolean observeOnly,
            @Value("${rating.moderation.pre-publish:false}") boolean prePublish,
            @Value("${rating.moderation.text-rules-refresh-ms}") long refreshMs) {
        this.jdbc = jdbc;
        this.json = json;
        this.events = events;
        this.prePublish = prePublish;
        this.enabled = singleOwner && (observeOnly || prePublish);
        this.examples = enabled ? loadExamples(json) : List.of();
        if (refreshMs < 0) throw new IllegalArgumentException("Text rule refresh interval must be nonnegative.");
        this.refreshNanos = TimeUnit.MILLISECONDS.toNanos(refreshMs);
        // Preserve explicit site phrases and saved revisions. New store sites use the narrower policy.
        if (configuredTerms == null) configuredTerms = prePublish ? "" : LEGACY_TERMS;
        var terms = Arrays.stream(configuredTerms.split(",")).map(String::strip)
                .filter(term -> !normalize(term).isEmpty()).toList();
        this.configuredTerms = terms.stream().map(ModerationTextRules::normalize).toList();
        this.importedRule = new ModerationTextRule(IMPORTED, "Imported phrase rules",
                terms.isEmpty() ? ModerationRuleMode.OFF : ModerationRuleMode.FLAG,
                PUBLICATION_SURFACES, terms);
    }

    public boolean enabled() {
        return enabled;
    }

    public ModerationRulesState state(Long revision) {
        var selected = revision == null ? active() : historical(revision);
        return state(selected, revision == null);
    }

    public ModerationRulesState activate(UUID owner, ModerationRulesUpdate input) {
        var rules = validate(input.getRules());
        var previous = lockRevision(input.getExpectedRevision());
        return state(save(owner, previous, rules, previous.settings()), true);
    }

    public record SettingsRevision(long revision, BetaModerationSettings settings) {}

    public SettingsRevision settings(Long revision) {
        var selected = revision == null ? active() : historical(revision);
        return new SettingsRevision(selected.revision(), selected.settings());
    }

    public void activateSettings(UUID owner, long expected, BetaModerationSettings settings) {
        var previous = lockRevision(expected);
        if (!previous.settings().equals(settings)) save(owner, previous, previous.rules(), settings);
    }

    private Snapshot lockRevision(long expected) {
        // All replicas serialize activations before reading the starting or active revision.
        jdbc.sql("select pg_advisory_xact_lock(hashtextextended('moderation-text-rules', 0))")
                .query((row, i) -> true).single();
        var previous = active();
        requireRevision(expected, previous);
        return previous;
    }

    private Snapshot save(UUID owner, Snapshot previous, List<ModerationTextRule> rules, BetaModerationSettings settings) {
        if (previous.revision() == 0 && previous == bootstrap().snapshot()) insert(previous, owner);
        var next = snapshot(previous.revision() + 1, rules, settings);
        insert(next, owner);
        events.publishEvent(new Activated(next.revision()));
        return next;
    }

    private Snapshot draft(Snapshot current, long expected, List<ModerationTextRule> rules) {
        requireRevision(expected, current);
        return snapshot(current.revision(), validate(rules), current.settings());
    }

    private ModerationRulesPreview compare(Snapshot current, Snapshot draft, ModerationRuleSurface surface, String text) {
        var normalized = normalize(text);
        var fields = List.of(normalized);
        var wholeFields = List.of(pad(normalized));
        return new ModerationRulesPreview().revision(current.revision())
                .active(match(current, surface, wholeFields, fields))
                .draft(match(draft, surface, wholeFields, fields));
    }

    public ModerationRulesPreview preview(ModerationRulesPreviewInput input) {
        var current = active();
        var draft = draft(current, input.getExpectedRevision(), input.getRules());
        return compare(current, draft, input.getSurface(), input.getText());
    }

    public ModerationRulesEvaluation evaluate(ModerationRulesUpdate input) {
        var current = active();
        var draft = draft(current, input.getExpectedRevision(), input.getRules());
        var samples = examples.stream().map(example -> {
            var comparison = compare(current, draft, example.surface(), example.text());
            return new ModerationRulesEvaluationSample().surface(example.surface()).text(example.text())
                    .expectedMatch(example.expectedMatch()).expectedReview(example.expectedReview())
                    .active(comparison.getActive().getAction()).draft(comparison.getDraft().getAction());
        }).toList();
        return new ModerationRulesEvaluation().revision(current.revision()).samples(samples)
                .activeSummary(summarize(samples, ModerationRulesEvaluationSample::getActive))
                .draftSummary(summarize(samples, ModerationRulesEvaluationSample::getDraft));
    }

    private static ModerationRulesEvaluationSummary summarize(List<ModerationRulesEvaluationSample> samples,
            Function<ModerationRulesEvaluationSample, ModerationRuleAction> action) {
        long matched = 0, queued = 0, missed = 0, benign = 0;
        for (var sample : samples) {
            var result = action.apply(sample);
            if (result != ModerationRuleAction.NONE) matched++;
            if (result == ModerationRuleAction.FLAG) {
                queued++;
                if (!Boolean.TRUE.equals(sample.getExpectedMatch())) benign++;
            } else if (Boolean.TRUE.equals(sample.getExpectedReview())) {
                missed++;
            }
        }
        return new ModerationRulesEvaluationSummary(matched, queued, missed, benign);
    }

    private static List<EvaluationExample> loadExamples(ObjectMapper json) {
        try (var source = ModerationTextRules.class.getResourceAsStream("/moderation/filter-evaluation.json")) {
            if (source == null) throw new IllegalStateException("Moderation filter examples are missing.");
            return List.copyOf(json.readValue(source, EVALUATION_EXAMPLES));
        } catch (IOException failure) {
            throw new IllegalStateException("Unable to read moderation filter examples.", failure);
        }
    }

    TextObservation observe(ModerationRuleSurface surface, List<String> questions, String... otherFields) {
        return observe(publicationSnapshot(), surface, questions, otherFields);
    }

    private Snapshot publicationSnapshot() {
        var cached = publicationRules.get();
        return fresh(cached) ? cached.rules().snapshot() : refreshPublicationRules();
    }

    record PhotoPolicy(long revision, BetaModerationSettings settings, java.util.function.Predicate<String> prohibited) {}

    PhotoPolicy photoPolicy(boolean privateRound) {
        var snapshot = publicationSnapshot();
        return new PhotoPolicy(snapshot.revision(), snapshot.settings(), text ->
                (prePublish && !privateRound && StoreBetaTextPolicy.selfRating(normalize(text)))
                || observe(snapshot, ModerationRuleSurface.ROUND, List.of(), text).result().getAction() == ModerationRuleAction.FLAG);
    }

    TextObservation observeRevision(long revision, ModerationRuleSurface surface, List<String> questions, String... otherFields) {
        return observe(historical(revision), surface, questions, otherFields);
    }

    private TextObservation observe(Snapshot active, ModerationRuleSurface surface, List<String> questions, String... otherFields) {
        var fields = new ArrayList<String>(otherFields.length + questions.size());
        for (String field : otherFields) {
            if (field != null) fields.add(normalize(field));
        }
        var importedFields = new ArrayList<>(fields);
        var normalizedQuestions = questions.stream().map(ModerationTextRules::normalize)
                .filter(question -> !question.isEmpty()).toList();
        importedFields.add(String.join(" ", normalizedQuestions));
        fields.addAll(normalizedQuestions);
        return new TextObservation(active.revision(),
                match(active, surface, fields.stream().map(ModerationTextRules::pad).toList(), importedFields));
    }

    int configuredMatch(String... values) {
        for (String value : values) {
            if (value == null) continue;
            String normalized = normalize(value);
            for (int i = 0; i < configuredTerms.size(); i++) {
                if (normalized.contains(configuredTerms.get(i))) return i;
            }
        }
        return -1;
    }

    private ModerationRulesMatch match(Snapshot snapshot, ModerationRuleSurface surface,
            List<String> wholeFields, List<String> importedFields) {
        var matches = new ArrayList<ModerationRuleMatch>();
        if (prePublish) StoreBetaTextPolicy.addSafetyMatches(surface == ModerationRuleSurface.ROUND, snapshot.settings(), wholeFields, matches);
        var action = matches.isEmpty() ? ModerationRuleAction.NONE : ModerationRuleAction.FLAG;
        for (var candidate : snapshot.compiled()) {
            var rule = candidate.rule();
            if (!rule.getSurfaces().contains(surface)) continue;
            var targets = candidate.substring() ? importedFields : wholeFields;
            if (!containsMatch(targets, candidate.needles())) continue;
            matches.add(new ModerationRuleMatch().id(rule.getId()).name(rule.getName()).mode(rule.getMode()));
            if (rule.getMode() == ModerationRuleMode.FLAG) action = ModerationRuleAction.FLAG;
            else if (action == ModerationRuleAction.NONE) action = ModerationRuleAction.COUNT;
        }
        return new ModerationRulesMatch().action(action).matches(matches);
    }

    public static boolean restrictedInDiscover(String text) {
        return text != null && StoreBetaTextPolicy.excludedFromDiscover(normalize(text));
    }

    private static boolean containsMatch(List<String> fields, List<String> needles) {
        for (String field : fields) {
            for (String needle : needles) {
                if (field.contains(needle)) return true;
            }
        }
        return false;
    }

    private Bootstrap bootstrap() {
        var starting = bootstrap;
        return starting == null ? loadBootstrap() : starting;
    }

    private synchronized Bootstrap loadBootstrap() {
        if (bootstrap == null) {
            var starters = jdbc.sql("select id, name, phrases::text from moderation_text_rule_starters order by id")
                    .query((row, i) -> new ModerationTextRule(row.getObject("id", UUID.class), row.getString("name"),
                            ModerationRuleMode.COUNT, PUBLICATION_SURFACES,
                            json.readValue(row.getString("phrases"), STARTER_PHRASES))).list();
            var rules = new ArrayList<ModerationTextRule>(starters.size() + 1);
            rules.add(importedRule);
            rules.addAll(starters);
            bootstrap = new Bootstrap(snapshot(0, List.copyOf(rules), BetaModerationSettings.DEFAULTS), List.copyOf(starters));
        }
        return bootstrap;
    }

    private Snapshot active() {
        return readActive(publicationRules.get().rules()).snapshot();
    }

    void invalidate(long revision) {
        publicationRules.updateAndGet(cached -> cached.rules() != null
                && cached.rules().snapshot().revision() >= revision
                ? cached : new PublicationRules(cached.rules(), cached.checkedAt(), true));
    }

    private boolean fresh(PublicationRules cached) {
        return !cached.invalidated() && System.nanoTime() - cached.checkedAt() < refreshNanos;
    }

    private synchronized Snapshot refreshPublicationRules() {
        // An invalidation received during a refresh wins over the in-flight query.
        for (;;) {
            var cached = publicationRules.get();
            if (fresh(cached)) return cached.rules().snapshot();
            long checkedAt = System.nanoTime();
            var refreshed = readActive(cached.rules());
            if (publicationRules.compareAndSet(cached, new PublicationRules(refreshed, checkedAt, false))) {
                return refreshed.snapshot();
            }
        }
    }

    private StoredSnapshot readActive(StoredSnapshot known) {
        return jdbc.sql("""
                select revision, created_at, beta_settings::text,
                    case when revision=:cachedRevision and created_at=:cachedAt then null else rules::text end as rules
                from moderation_text_rule_revisions order by revision desc limit 1
                """).param("cachedRevision", known == null ? null : known.snapshot().revision())
                .param("cachedAt", known == null ? null : known.createdAt())
                .query((row, index) -> {
                    var rules = row.getString("rules");
                    if (rules == null) return known;
                    var current = snapshot(row.getLong("revision"), json.readValue(rules, SAVED_RULES),
                            json.readValue(row.getString("beta_settings"), BetaModerationSettings.class));
                    return new StoredSnapshot(row.getObject("created_at", OffsetDateTime.class), current);
                }).optional().orElseGet(() -> new StoredSnapshot(null, bootstrap().snapshot()));
    }

    private Snapshot historical(long revision) {
        return jdbc.sql("select rules::text, beta_settings::text from moderation_text_rule_revisions where revision=:revision")
                .param("revision", revision).query((row, i) -> snapshot(revision,
                        json.readValue(row.getString("rules"), SAVED_RULES),
                        json.readValue(row.getString("beta_settings"), BetaModerationSettings.class))).optional()
                .orElseGet(() -> {
                    if (revision == 0) return bootstrap().snapshot();
                    throw new ApiFailure(HttpStatus.NOT_FOUND, "MODERATION_RULES_REVISION_NOT_FOUND",
                            "This rules revision is unavailable.");
                });
    }

    private void insert(Snapshot value, UUID owner) {
        jdbc.sql("""
                insert into moderation_text_rule_revisions(revision, rules, beta_settings, created_by)
                values (:revision, cast(:rules as jsonb), cast(:settings as jsonb), :owner)
                """).param("revision", value.revision()).param("rules", json.writeValueAsString(value.rules()))
                .param("settings", json.writeValueAsString(value.settings())).param("owner", owner).update();
    }

    private ModerationRulesState state(Snapshot snapshot, boolean counts) {
        var result = new ModerationRulesState().revision(snapshot.revision()).rules(responseRules(snapshot.rules()));
        if (snapshot.revision() > 0) result.previousRevision(snapshot.revision() - 1);
        if (counts) {
            var recent = recentCounts();
            result.counts7d(snapshot.rules().stream().map(rule -> new ModerationRuleCount()
                    .id(rule.getId()).count(recent.getOrDefault(rule.getId(), 0L))).toList());
            result.starterRules(responseRules(bootstrap().starters()));
        } else {
            result.counts7d(null);
        }
        return result;
    }

    private static List<ModerationTextRule> responseRules(List<ModerationTextRule> rules) {
        // Generated models are mutable. Keep the cached rules and their lists private.
        return rules.stream().map(rule -> new ModerationTextRule(rule.getId(), rule.getName(), rule.getMode(),
                new ArrayList<>(rule.getSurfaces()), new ArrayList<>(rule.getPhrases()))
                .matchStrategy(matchStrategy(rule.getId()))).toList();
    }

    public static ModerationRuleMatchStrategy matchStrategy(UUID ruleId) {
        return IMPORTED.equals(ruleId) ? ModerationRuleMatchStrategy.LEGACY_SUBSTRING : ModerationRuleMatchStrategy.WHOLE_PHRASE;
    }

    private Map<UUID, Long> recentCounts() {
        return jdbc.sql("""
                with observations as (
                    select text_moderation_result->'matchedRules' as matches from rounds
                    where status in ('OPEN', 'CLOSED') and text_moderation_result ?? 'matchedRules'
                        and text_moderation_at > now() - interval '7 days'
                    union all
                    select text_moderation_result->'matchedRules' from templates
                    where visibility='PUBLIC' and not moderation_removed and text_moderation_result ?? 'matchedRules'
                        and text_moderation_at > now() - interval '7 days'
                )
                select (matched.value->>'id')::uuid as id, count(*) as count
                from observations cross join lateral jsonb_array_elements(observations.matches) as matched(value)
                group by (matched.value->>'id')::uuid
                """).query((row, i) -> Map.entry(row.getObject("id", UUID.class), row.getLong("count")))
                .list().stream().collect(Collectors.toMap(Map.Entry::getKey, Map.Entry::getValue));
    }

    private static List<ModerationTextRule> validate(List<ModerationTextRule> input) {
        if (input == null || input.isEmpty() || input.size() > MAX_RULES) {
            throw invalid("Keep between 1 and 32 rules. Turn a rule off to stop it matching.");
        }
        Set<UUID> ids = new HashSet<>();
        var rules = new ArrayList<ModerationTextRule>(input.size());
        int phraseCount = 0;
        for (var item : input) {
            if (item == null || item.getId() == null || item.getMode() == null || item.getName() == null
                    || item.getSurfaces() == null || item.getPhrases() == null
                    || item.getSurfaces().stream().anyMatch(Objects::isNull)
                    || item.getPhrases().stream().anyMatch(Objects::isNull)) {
                throw invalid("Complete all rule fields and remove any empty entries.");
            }
            if (!ids.add(item.getId())) throw invalid("Each rule must have a unique ID.");
            // Match generated @Size validation: Java String.length counts UTF-16 code units.
            if (item.getName().length() > MAX_RULE_NAME_LENGTH) {
                throw invalid("Give every rule a name of at most 60 characters.");
            }
            var name = item.getName().strip();
            if (name.isBlank()) throw invalid("Give every rule a name.");
            var surfaces = item.getSurfaces().stream().distinct().toList();
            if (item.getPhrases().size() > MAX_PHRASES_PER_RULE
                    || item.getPhrases().stream().anyMatch(phrase -> phrase.length() > MAX_PHRASE_LENGTH)) {
                throw invalid("Use at most 128 phrases of up to 120 characters per rule.");
            }
            var phrases = item.getPhrases().stream().map(String::strip).toList();
            if (phrases.stream().anyMatch(phrase -> normalize(phrase).isEmpty())) {
                throw invalid("Each phrase must contain a letter or number.");
            }
            if (item.getMode() != ModerationRuleMode.OFF && (surfaces.isEmpty() || phrases.isEmpty())) {
                throw invalid("Choose at least one surface and phrase for each enabled rule.");
            }
            phraseCount += phrases.size();
            if (phraseCount > MAX_TOTAL_PHRASES) throw invalid("Use at most 256 phrases across all rules.");
            rules.add(new ModerationTextRule(item.getId(), name, item.getMode(), surfaces, phrases));
        }
        return List.copyOf(rules);
    }

    private static ApiFailure invalid(String message) {
        return new ApiFailure(HttpStatus.BAD_REQUEST, "INVALID_MODERATION_RULES", message);
    }

    private static void requireRevision(long expected, Snapshot current) {
        if (expected != current.revision()) throw new ApiFailure(HttpStatus.CONFLICT, "MODERATION_RULES_CHANGED",
                "The active rules changed. Reload them before continuing.");
    }

    private static Snapshot snapshot(long revision, List<ModerationTextRule> rules, BetaModerationSettings settings) {
        return new Snapshot(revision, rules, settings, rules.stream().filter(rule -> rule.getMode() != ModerationRuleMode.OFF)
                .map(rule -> {
                    boolean substring = matchStrategy(rule.getId()) == ModerationRuleMatchStrategy.LEGACY_SUBSTRING;
                    return new CompiledRule(rule, substring, rule.getPhrases().stream().map(ModerationTextRules::normalize)
                            .distinct().map(phrase -> substring ? phrase : pad(phrase)).toList());
                }).toList());
    }

    private static String normalize(String value) {
        String lower = Normalizer.normalize(value, Normalizer.Form.NFKC).toLowerCase(Locale.ROOT);
        return SEPARATORS.matcher(lower).replaceAll(" ").strip();
    }

    // Padded fields and phrases enforce word boundaries using literal searches.
    private static String pad(String value) {
        return " " + value + " ";
    }

    record TextObservation(long revision, ModerationRulesMatch result) {}
    private record CompiledRule(ModerationTextRule rule, boolean substring, List<String> needles) {}
    private record Snapshot(long revision, List<ModerationTextRule> rules, BetaModerationSettings settings, List<CompiledRule> compiled) {}
    record Activated(long revision) {}
    private record StoredSnapshot(OffsetDateTime createdAt, Snapshot snapshot) {}
    private record PublicationRules(StoredSnapshot rules, long checkedAt, boolean invalidated) {}
    private record Bootstrap(Snapshot snapshot, List<ModerationTextRule> starters) {}
    private record EvaluationExample(ModerationRuleSurface surface, String text, boolean expectedMatch,
                                     boolean expectedReview) {}
}
