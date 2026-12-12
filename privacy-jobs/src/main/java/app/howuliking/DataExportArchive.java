package app.howuliking;

import java.io.FilterOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.Timestamp;
import java.time.Duration;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;

import app.howuliking.media.PrivacyMedia;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.util.HtmlUtils;
import tools.jackson.databind.ObjectMapper;

@Component
class DataExportArchive {
    private static final int MAX_ROWS = 5_000;
    private static final long MAX_BYTES = 64L * 1024 * 1024;
    private static final String SCOPE = "This copy covers selected records from how u liking?. "
            + "It omits other people's ballots, contact details, private media and report text. "
            + "Contact support for a copy of additional data, including relevant support, moderation, "
            + "sign-in and diagnostic records.";

    private final JdbcClient jdbc;
    private final ObjectMapper json;
    private final PrivacyMedia media;

    DataExportArchive(JdbcClient jdbc, ObjectMapper json, PrivacyMedia media) {
        this.jdbc = jdbc;
        this.json = json;
        this.media = media;
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ, timeout = 30)
    public Snapshot snapshot(UUID owner, String verifiedEmail) {
        jdbc.sql("""
                select set_config('statement_timeout', '2s', true) as statement_budget,
                    set_config('lock_timeout', '250ms', true) as lock_budget,
                    set_config('work_mem', '2MB', true) as work_memory,
                    set_config('max_parallel_workers_per_gather', '0', true) as parallel_workers
                """).query().singleRow();
        var account = rows(owner, """
                select username, display_name, created_at, accepted_terms_version, accepted_terms_at
                from accounts where id=:owner and deleted_at is null and suspended_at is null
                """);
        if (account.isEmpty()) throw new NeedsSupport();
        account.getFirst().put("email", verifiedEmail);
        var sections = new LinkedHashMap<String, List<Map<String, Object>>>();
        sections.put("Account", account);
        sections.put("Moderation decisions and appeals", rows(owner, """
                select id,surface,reason,decided_at,appeal_until,appealed_at,explanation,resolution,resolution_note,resolved_at
                from moderation_reviews where owner_id=:owner and state='REMOVED' order by decided_at,id
                """));
        sections.put("Policy warnings", rows(owner, """
                select issued_at,message from creator_warnings where owner_id=:owner order by issued_at,id
                """));
        sections.put("Hosted rounds", rows(owner, """
                select id, title, status, hidden, created_at, closes_at, asset_id
                from rounds where owner_id=:owner and status <> 'DELETED' order by created_at, id
                """));
        sections.put("Questions you asked", rows(owner, """
                select q.round_id, q.position, q.prompt from round_questions q join rounds r on r.id=q.round_id
                where r.owner_id=:owner and r.status <> 'DELETED' order by q.round_id, q.position
                """));
        sections.put("Invitations you received", rows(owner, """
                select r.round_id, r.status, r.invited_at, r.responded_at,
                    case when b.id is null then 'No ballot submitted' else 'Ballot submitted' end as ballot
                from round_recipients r left join ballots b on b.round_id=r.round_id and b.voter_id=r.user_id
                where r.user_id=:owner order by r.invited_at, r.round_id
                """));
        sections.put("Your votes", rows(owner, """
                select b.id as ballot_id, b.round_id, q.position, q.prompt, s.score, 5 as maximum_score, b.submitted_at
                from ballots b join ballot_scores s on s.ballot_id=b.id
                join round_questions q on q.id=s.question_id
                where b.voter_id=:owner order by b.submitted_at, b.id, q.position
                """));
        sections.put("Friend requests", rows(owner, """
                select case when sender_id=:owner then 'Sent' else 'Received' end as direction, status, created_at
                from friend_requests where sender_id=:owner or recipient_id=:owner order by created_at, id
                """));
        sections.put("Groups you created", rows(owner, """
                select name, created_at, updated_at from friend_groups where owner_id=:owner order by created_at, id
                """));
        sections.put("Accounts you blocked", rows(owner, """
                select created_at from blocks where blocker_id=:owner order by created_at, blocked_id
                """));
        sections.put("Your templates", rows(owner, """
                select t.id, t.name, t.description, t.visibility, t.created_at, q.position, q.prompt
                from templates t left join template_questions q on q.template_id=t.id
                where t.owner_id=:owner order by t.created_at, t.id, q.position
                """));
        sections.put("Template interactions", rows(owner, """
                with interactions as (
                    select template_id from template_saves where account_id=:owner
                    union select template_id from template_favourites where account_id=:owner
                )
                select i.template_id, s.template_id is not null as saved, r.stars, f.template_id is not null as favourite
                from interactions i
                left join template_saves s on s.account_id=:owner and s.template_id=i.template_id
                left join template_ratings r on r.account_id=:owner and r.template_id=i.template_id
                left join template_favourites f on f.account_id=:owner and f.template_id=i.template_id
                order by i.template_id
                """));
        sections.put("Activity", rows(owner, """
                select kind, created_at from activity_items where user_id=:owner order by created_at, id
                """));
        sections.put("Notification preferences", rows(owner, """
                select coalesce(p.friend_activity, true) as friend_activity,
                    coalesce(p.round_invites, true) as round_invites, coalesce(p.round_updates, true) as round_updates
                from accounts a left join notification_preferences p on p.user_id=a.id where a.id=:owner
                """));
        sections.put("Diagnostics choice", rows(owner, """
                select enabled, notice_version, updated_at from mobile_diagnostics_consent where account_id=:owner
                """));
        sections.put("Analytics choice", rows(owner, """
                select enabled, notice_version, changed_at from product_consent where account_id=:owner
                """));
        sections.put("Analytics events", rows(owner, """
                select name, platform, build, occurred_at from product_events where account_id=:owner
                order by occurred_at, event_id
                """));
        var photoRows = rows(owner, """
                select id, kind, created_at, approved_upload from media_assets
                where owner_id=:owner and ready order by created_at, id
                """);
        var photos = new ArrayList<ExportPhoto>(photoRows.size());
        for (var photo : photoRows) {
            UUID asset = (UUID) photo.get("id");
            String path = "media/" + asset + ".jpg";
            photos.add(new ExportPhoto(asset, (boolean) photo.remove("approved_upload"), path));
            photo.put("file", path);
        }
        sections.put("Your photos", photoRows);
        return new Snapshot(jdbc.sql("select transaction_timestamp()").query(OffsetDateTime.class).single(), sections, photos);
    }

    private List<Map<String, Object>> rows(UUID owner, String query) {
        var records = jdbc.sql(query + " limit " + (MAX_ROWS + 1)).param("owner", owner).query().listOfRows();
        if (records.size() > MAX_ROWS) throw new NeedsSupport();
        var rows = new ArrayList<Map<String, Object>>(records.size());
        for (var record : records) {
            var row = new LinkedHashMap<String, Object>();
            record.forEach((key, value) -> row.put(key, value instanceof Timestamp timestamp
                    ? timestamp.toInstant().toString() : value));
            rows.add(row);
        }
        return rows;
    }

    void write(Snapshot snapshot, Path file) throws IOException {
        long start = System.nanoTime();
        var files = new ArrayList<>(List.of("index.html", "personal-data.json", "votes.csv"));
        snapshot.photos().forEach(photo -> files.add(photo.path()));
        var manifest = Map.of("formatVersion", 1, "snapshotAt", snapshot.time().toInstant().toString(),
                "files", files, "scope", SCOPE);
        try (var zip = new ZipOutputStream(new SizeLimit(Files.newOutputStream(file)), StandardCharsets.UTF_8)) {
            zip.setLevel(java.util.zip.Deflater.BEST_SPEED);
            add(zip, "index.html", html(snapshot).getBytes(StandardCharsets.UTF_8));
            add(zip, "manifest.json", json.writeValueAsBytes(manifest));
            add(zip, "personal-data.json", json.writeValueAsBytes(snapshot.sections()));
            add(zip, "votes.csv", csv(snapshot.sections().get("Your votes")).getBytes(StandardCharsets.UTF_8));
            for (var photo : snapshot.photos()) {
                if (System.nanoTime() - start > Duration.ofMinutes(3).toNanos()) throw new NeedsSupport();
                zip.putNextEntry(new ZipEntry(photo.path()));
                media.copyExportPhoto(photo.asset(), photo.approved(), zip);
                zip.closeEntry();
            }
        }
    }

    private static void add(ZipOutputStream zip, String name, byte[] bytes) throws IOException {
        zip.putNextEntry(new ZipEntry(name));
        zip.write(bytes);
        zip.closeEntry();
    }

    private static String html(Snapshot snapshot) {
        var html = new StringBuilder("""
                <!doctype html><html lang="en"><head><meta charset="utf-8">
                <meta name="viewport" content="width=device-width, initial-scale=1">
                <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
                <title>Your how u liking? data</title>
                <style>
                html { color-scheme: light dark; }
                body { font: 1rem/1.5 system-ui, sans-serif; max-width: 46rem; margin: auto; padding: 1.25rem; }
                section { margin-block: 2rem; }
                nav ul { display: flex; flex-wrap: wrap; gap: .35rem 1rem; padding: 0; list-style: none; }
                dl { display: grid; grid-template-columns: minmax(7rem, 1fr) minmax(0, 3fr);
                     gap: .3rem .8rem; border: 1px solid GrayText; border-radius: .4rem; padding: .8rem; }
                dt { font-weight: 600; }
                dd { margin: 0; overflow-wrap: anywhere; }
                </style></head><body><main><h1>Your how u liking? data</h1>
                """);
        html.append("<p>Snapshot time (UTC) <time datetime=\"").append(snapshot.time().toInstant()).append("\">")
                .append(snapshot.time().toInstant().truncatedTo(java.time.temporal.ChronoUnit.SECONDS))
                .append("</time></p><p>").append(SCOPE)
                .append("</p><p><a href=\"personal-data.json\">JSON copy</a> · <a href=\"votes.csv\">Votes CSV</a></p>")
                .append("<nav aria-label=\"Sections with records\"><ul>");
        int index = 0;
        for (var section : snapshot.sections().entrySet()) {
            if (!section.getValue().isEmpty()) {
                html.append("<li><a href=\"#section-").append(index).append("\">").append(section.getKey()).append("</a></li>");
            }
            index++;
        }
        html.append("</ul></nav>");
        index = 0;
        for (var section : snapshot.sections().entrySet()) {
            html.append("<section id=\"section-").append(index++).append("\"><h2>").append(section.getKey()).append("</h2>");
            if (section.getValue().isEmpty()) {
                html.append("<p>No records in this copy.</p></section>");
                continue;
            }
            for (var row : section.getValue()) {
                html.append("<dl>");
                for (var field : row.entrySet()) {
                    var column = field.getKey();
                    var value = field.getValue();
                    html.append("<dt>").append(column.replace('_', ' ')).append("</dt><dd>");
                    if ("file".equals(column)) html.append("<a href=\"").append(HtmlUtils.htmlEscape(value.toString())).append("\">Open photo</a>");
                    else if ("score".equals(column)) html.append(value).append(" out of 5");
                    else if (value != null) html.append(HtmlUtils.htmlEscape(value.toString()));
                    else html.append("—");
                    html.append("</dd>");
                }
                html.append("</dl>");
            }
            html.append("</section>");
        }
        return html.append("</main></body></html>").toString();
    }

    private static String csv(List<Map<String, Object>> votes) {
        var result = new StringBuilder("ballot_id,round_id,position,prompt,score,maximum_score,submitted_at\r\n");
        for (var vote : votes) {
            boolean first = true;
            for (Object value : vote.values()) {
                if (!first) result.append(',');
                String text = value == null ? "" : value.toString();
                if (value instanceof String && spreadsheetFormula(text)) text = "'" + text;
                result.append('"').append(text.replace("\"", "\"\"")).append('"');
                first = false;
            }
            result.append("\r\n");
        }
        return result.toString();
    }

    private static boolean spreadsheetFormula(String text) {
        String leading = text.stripLeading();
        return (!leading.isEmpty() && "=+-@＝＋－＠".indexOf(leading.charAt(0)) >= 0)
                || text.startsWith("\t") || text.startsWith("\r") || text.startsWith("\n");
    }

    record Snapshot(OffsetDateTime time, Map<String, List<Map<String, Object>>> sections, List<ExportPhoto> photos) {}

    private record ExportPhoto(UUID asset, boolean approved, String path) {}

    static final class NeedsSupport extends RuntimeException {}

    private static final class SizeLimit extends FilterOutputStream {
        private long remaining = MAX_BYTES;

        SizeLimit(OutputStream output) {
            super(output);
        }

        @Override
        public void write(int value) throws IOException {
            reserve(1);
            out.write(value);
        }

        @Override
        public void write(byte[] buffer, int offset, int length) throws IOException {
            reserve(length);
            out.write(buffer, offset, length);
        }

        private void reserve(int bytes) {
            if (bytes > remaining) throw new NeedsSupport();
            remaining -= bytes;
        }
    }
}
