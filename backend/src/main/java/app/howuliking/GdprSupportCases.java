package app.howuliking;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Clock;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.List;
import java.util.UUID;
import java.util.regex.Pattern;

import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
class GdprSupportCases {
    private static final ZoneId SUPPORT_ZONE = ZoneId.of("Europe/Amsterdam");
    private static final Pattern CONTACT_REFERENCE = Pattern.compile("[A-Za-z0-9][A-Za-z0-9-]{0,39}");
    private static final int PAGE_SIZE = 25;
    private static final String CASE_COLUMNS = """
            id, kind, access_scope, source, contact_reference, export_reference, erasure_reference,
            received_on, due_on, created_at, created_by, verified_at, verified_by, verification_method,
            extended_due_on, extension_reason, extension_notified_on, extension_recorded_at, extension_recorded_by,
            export_revoked_at, export_revoked_by, disposition, responded_on, closed_at, closed_by
            """;

    private final JdbcClient jdbc;
    private final Clock clock;

    GdprSupportCases(JdbcClient jdbc, Clock clock) {
        this.jdbc = jdbc;
        this.clock = clock;
    }

    LocalDate today() {
        return LocalDate.now(clock.withZone(SUPPORT_ZONE));
    }

    record Attention(long urgent, long overdue, long today, long week) {}

    Attention attention() {
        var date=today();
        return jdbc.sql("""
                select count(*) filter(where kind='UNEXPECTED_EXPORT'),
                    count(*) filter(where deadline<:today), count(*) filter(where deadline=:today),
                    count(*) filter(where deadline>:today and deadline<=:week)
                from (select kind,coalesce(extended_due_on,due_on) as deadline
                    from gdpr_support_cases where closed_at is null) open_cases
                """).param("today",date).param("week",date.plusDays(7))
                .query((r,i) -> new Attention(r.getLong(1),r.getLong(2),r.getLong(3),r.getLong(4))).single();
    }

    CasePage list(UUID reference, UUID accountReference, boolean includeClosed, PageAnchor anchor) {
        return list(reference, accountReference, includeClosed, anchor, Bucket.OPEN, null);
    }

    enum Bucket {
        OPEN("Open"), URGENT("Unexpected exports"), OVERDUE("Overdue"), TODAY("Due today"),
        WEEK("Next 7 days"), VERIFY("Awaiting verification"), PROCESSING("Verified"), CLOSED("Closed");

        private final String label;
        Bucket(String label) { this.label = label; }
        public String label() { return label; }
    }

    CasePage list(UUID reference, UUID accountReference, boolean includeClosed, PageAnchor anchor, Bucket bucket, String ticket) {
        if (ticket != null) validateTicket(ticket);
        boolean byDeadline = List.of(Bucket.OVERDUE, Bucket.TODAY, Bucket.WEEK).contains(bucket);
        var date = today();
        List<CaseItem> rows = jdbc.sql("""
                select %s, case when :byDeadline then coalesce(extended_due_on, due_on) else received_on end as sort_date
                from gdpr_support_cases
                where (cast(:reference as uuid) is null or id=:reference or export_reference=:reference)
                    and (cast(:account as uuid) is null or erasure_reference=:account)
                    and (:includeClosed or closed_at is null)
                    and (cast(:ticket as text) is null or contact_reference=:ticket)
                    and case :bucket
                        when 'URGENT' then kind='UNEXPECTED_EXPORT'
                        when 'OVERDUE' then coalesce(extended_due_on,due_on)<:today
                        when 'TODAY' then coalesce(extended_due_on,due_on)=:today
                        when 'WEEK' then coalesce(extended_due_on,due_on)>:today and coalesce(extended_due_on,due_on)<=:week
                        when 'VERIFY' then verified_at is null
                        when 'PROCESSING' then verified_at is not null
                        when 'CLOSED' then closed_at is not null
                        else true end
                    and (cast(:after as date) is null or (case when :byDeadline then coalesce(extended_due_on, due_on) else received_on end, id) > (:after, :afterId))
                order by sort_date, id
                limit :pageSize
                """.formatted(CASE_COLUMNS)).param("reference", reference).param("account", accountReference)
                .param("byDeadline", byDeadline).param("today", date).param("week",date.plusDays(7))
                .param("bucket",bucket.name()).param("ticket",ticket)
                .param("includeClosed", bucket == Bucket.CLOSED || (bucket == Bucket.OPEN && includeClosed)).param("after", anchor == null ? null : anchor.time().toLocalDate())
                .param("afterId", anchor == null ? null : anchor.id()).param("pageSize", PAGE_SIZE + 1)
                .query((row, index) -> mapCase(row)).list();
        if (rows.size() <= PAGE_SIZE) return new CasePage(rows, null);
        var page = rows.subList(0, PAGE_SIZE);
        var last = page.getLast();
        return new CasePage(page, new PageAnchor((byDeadline ? last.effectiveDueOn() : last.receivedOn()).atStartOfDay().atOffset(ZoneOffset.UTC), last.id()).encode());
    }

    CaseItem get(UUID id) {
        return load(id, false);
    }

    @Transactional
    public void create(UUID id, Kind kind, AccessScope accessScope, Source source, String contactReference, LocalDate receivedOn,
                       UUID exportReference, UUID erasureReference, UUID operator) {
        if (receivedOn.isAfter(today())) throw new FieldFailure("receivedOn", "Enter the original receipt date.");
        if (erasureReference != null && (exportReference != null || kind != Kind.ERASURE)) {
            throw new FieldFailure("erasureReference", "Use one reference that matches the request type.");
        }
        if (kind == Kind.UNEXPECTED_EXPORT && exportReference == null) {
            throw new FieldFailure("exportReference", "Enter the export reference from the request receipt.");
        }
        String contact = contactReference == null ? null : contactReference.strip();
        if (contact != null && !contact.isEmpty() && !CONTACT_REFERENCE.matcher(contact).matches()) {
            throw new FieldFailure("contactReference", "Use a support ticket identifier containing letters, digits or hyphens.");
        }
        if ((contact == null || contact.isEmpty()) && exportReference == null && erasureReference == null) {
            throw new FieldFailure("contactReference", "Enter a support ticket reference for a request without an app reference.");
        }
        if (contact != null && !contact.isEmpty()) checkDuplicate(id, contact, kind);
        if (kind==Kind.UNEXPECTED_EXPORT) checkIncident(id,exportReference);
        jdbc.sql("""
                insert into gdpr_support_cases
                    (id, kind, access_scope, source, contact_reference, received_on, due_on, export_reference, erasure_reference, created_by)
                values (:id, :kind, :scope, :source, :contact, :received, :due, :export, :erasure, :operator)
                on conflict (id) do nothing
                """).param("id", id).param("kind", kind.name()).param("source", source.name())
                .param("scope", kind == Kind.ACCESS ? accessScope.name() : null)
                .param("contact", contact == null || contact.isEmpty() ? null : contact)
                .param("received", receivedOn).param("due", kind == Kind.UNEXPECTED_EXPORT ? null : receivedOn.plusMonths(1))
                .param("export", exportReference).param("erasure", erasureReference).param("operator", operator).update();
    }

    private void validateTicket(String ticket) {
        if (!CONTACT_REFERENCE.matcher(ticket).matches())
            throw new FieldFailure("contactReference", "Enter an opaque ticket identifier with letters, digits or hyphens.");
    }

    private void checkDuplicate(UUID id, String ticket, Kind kind) {
        jdbc.sql("select pg_advisory_xact_lock(hashtextextended(:ticket,0))")
                .param("ticket",ticket).query((r,i) -> true).single();
        if (jdbc.sql("select exists(select from gdpr_support_cases where id<>:id and contact_reference=:ticket and kind=:kind and closed_at is null)")
                .param("id",id).param("ticket",ticket).param("kind",kind.name()).query(Boolean.class).single())
            throw new FieldFailure("contactReference","This ticket already has an open case of this type. Find it by ticket before continuing.");
    }

    private void checkIncident(UUID id, UUID export) {
        jdbc.sql("select pg_advisory_xact_lock(hashtextextended(cast(:export as text),1))")
                .param("export",export).query((r,i) -> true).single();
        if (jdbc.sql("""
                select exists(select from gdpr_support_cases where id<>:id and export_reference=:export
                    and kind='UNEXPECTED_EXPORT' and closed_at is null)
                """).param("id",id).param("export",export).query(Boolean.class).single())
            throw new FieldFailure("exportReference","An incident is already open for this export. Look up the reference.");
    }

    record Amendment(String previousTicket, LocalDate previousReceived, UUID previousExport, String ticket,
            LocalDate received, UUID correctedExport, String reason, OffsetDateTime at, UUID operatorId) {}

    List<Amendment> amendments(UUID id) {
        return jdbc.sql("""
                select previous_ticket, previous_received, previous_export, ticket, received,
                    corrected_export, reason, at, operator_id
                from gdpr_case_amendments where case_id=:id order by id
                """).param("id", id).query(Amendment.class).list();
    }

    @Transactional
    public void amend(UUID id, String ticket, LocalDate received, UUID replacement, String reason, int revision, UUID operator) {
        var item = load(id,true);
        requireOpen(item);
        validateTicket(reason);
        ticket = ticket.isBlank() ? null : ticket.strip();
        if (ticket != null) validateTicket(ticket);
        if (ticket == null && item.exportReference()==null && item.erasureReference()==null)
            throw conflict("Keep a ticket reference for this request.");
        if (received.isAfter(today()) || (item.extension()!=null && !received.equals(item.receivedOn())))
            throw conflict("Check the original receipt date. An extended deadline cannot be changed here.");
        UUID export = item.exportReference();
        if (replacement!=null && !replacement.equals(export)) {
            if (item.verification()!=null || export==null || !"Unknown reference".equals(exportStatus(id)))
                throw conflict("Only an unknown, unverified export reference can be corrected.");
            if (!jdbc.sql("select exists(select from data_exports where id=:id)").param("id",replacement).query(Boolean.class).single())
                throw conflict("The corrected export reference could not be matched.");
            export = replacement;
        }
        if (java.util.Objects.equals(ticket,item.contactReference()) && received.equals(item.receivedOn())
                && java.util.Objects.equals(export,item.exportReference())) return;
        long currentRevision = jdbc.sql("select count(*) from gdpr_case_amendments where case_id=:id")
                .param("id", id).query(Long.class).single();
        if (currentRevision != revision) throw conflict("The case changed. Check the latest intake before correcting it.");
        if (ticket!=null) checkDuplicate(id,ticket,item.kind());
        if (item.kind()==Kind.UNEXPECTED_EXPORT) checkIncident(id,export);
        jdbc.sql("""
                insert into gdpr_case_amendments(case_id,operator_id,previous_ticket,previous_received,ticket,received,reason,
                    previous_export,corrected_export)
                select id,:operator,contact_reference,received_on,:ticket,:received,:reason,export_reference,:export from gdpr_support_cases where id=:id
                """).param("id",id).param("operator",operator).param("ticket",ticket).param("received",received)
                .param("reason",reason).param("export",export).update();
        jdbc.sql("update gdpr_support_cases set contact_reference=:ticket,received_on=:received,due_on=:due,export_reference=:export where id=:id")
                .param("export",export)
                .param("ticket",ticket).param("received",received).param("id",id)
                .param("due",item.kind()==Kind.UNEXPECTED_EXPORT ? null : received.plusMonths(1)).update();
    }

    String exportStatus(UUID id) {
        return jdbc.sql("""
                select case when c.export_revoked_at is not null or e.support_revoked_at is not null then 'Revoked'
                    when e.id is null and c.export_matched_at is null then 'Unknown reference'
                    when e.id is null then 'Previously verified · record removed'
                    when e.state='READY' and e.expires_at<=now() then 'Expired'
                    else initcap(e.state) end
                from gdpr_support_cases c left join data_exports e on e.id=c.export_reference where c.id=:id
                """).param("id",id).query(String.class).single();
    }

    @Transactional
    public void verify(UUID id, VerificationMethod method, UUID verifiedAccount, UUID operator) {
        var item = load(id, true);
        if (item.verification() != null) return;
        requireOpen(item);
        var linkedAccount = item.exportReference() == null ? item.erasureReference() : jdbc.sql("""
                select account_id from data_exports where id=:reference for share
                """).param("reference", item.exportReference()).query(UUID.class).optional().orElse(null);
        if (item.exportReference()!=null && linkedAccount==null)
            throw new FieldFailure("verifiedAccount","Unknown export reference. Check the original receipt before verification.");
        if (linkedAccount != null && !linkedAccount.equals(verifiedAccount)) {
            throw new FieldFailure("verifiedAccount", "The verified account reference must match the linked request.");
        }
        jdbc.sql("""
                update gdpr_support_cases set verification_method=:method,
                    export_matched_at=case when export_reference is not null then now() end, verified_at=now(), verified_by=:operator
                where id=:id
                """).param("id", id).param("method", method.name()).param("operator", operator).update();
    }

    @Transactional
    public void extend(UUID id, LocalDate extendedDueOn, ExtensionReason reason, LocalDate notifiedOn, UUID operator) {
        var item = load(id, true);
        if (item.extension() != null) {
            var previous = item.extension();
            if (previous.dueOn().equals(extendedDueOn) && previous.reason() == reason
                    && previous.notifiedOn().equals(notifiedOn)) return;
            throw conflict("An extension is already recorded.");
        }
        requireOpen(item);
        if (item.dueOn() == null) throw new FieldFailure("extendedDueOn", "This case has no rights-request deadline.");
        if (notifiedOn.isBefore(item.receivedOn()) || notifiedOn.isAfter(item.dueOn()) || notifiedOn.isAfter(today())) {
            throw new FieldFailure("notifiedOn", "Record the date the requester was notified by the ordinary response target.");
        }
        if (!extendedDueOn.isAfter(item.dueOn()) || extendedDueOn.isAfter(item.receivedOn().plusMonths(3))) {
            throw new FieldFailure("extendedDueOn", "Enter an extended deadline within three calendar months of receipt.");
        }
        jdbc.sql("""
                update gdpr_support_cases set extended_due_on=:due, extension_reason=:reason,
                    extension_notified_on=:notified, extension_recorded_at=now(), extension_recorded_by=:operator
                where id=:id
                """).param("id", id).param("due", extendedDueOn).param("reason", reason.name())
                .param("notified", notifiedOn).param("operator", operator).update();
    }

    @Transactional
    public void revoke(UUID id, UUID operator) {
        var item = load(id, true);
        if (item.revocation() != null) return;
        requireOpen(item);
        if (item.kind() != Kind.UNEXPECTED_EXPORT || item.verification() == null) {
            throw conflict("Verify the requester in an unexpected export case before revoking a download.");
        }
        var target = jdbc.sql("""
                select state from data_exports where id=:export and state in ('QUEUED', 'REVIEW', 'READY') for update
                """).param("export", item.exportReference()).query(String.class).optional()
                .orElseThrow(() -> conflict("This export is already unavailable. Record the outcome after replying to the requester."));
        jdbc.sql("""
                update data_exports set state='EXPIRED', expires_at=now(), support_revoked_at=now(),
                    recipient_email=null, receipt_after=null, email_after=null
                where id=:export
                """).param("export", item.exportReference()).update();
        jdbc.sql("delete from data_export_download_tokens where export_id=:export")
                .param("export", item.exportReference()).update();
        if (!"QUEUED".equals(target)) {
            jdbc.sql("""
                    update data_export_objects set purge_at=now(), retry_at=now() where export_id=:export
                    """).param("export", item.exportReference()).update();
        }
        jdbc.sql("""
                update gdpr_support_cases set export_revoked_at=now(), export_revoked_by=:operator where id=:id
                """).param("id", id).param("operator", operator).update();
    }

    @Transactional
    public void close(UUID id, Disposition disposition, LocalDate respondedOn, UUID operator) {
        var item = load(id, true);
        if (item.resolution() != null && item.resolution().disposition() == disposition
                && item.resolution().respondedOn().equals(respondedOn)) return;
        requireOpen(item);
        if (respondedOn.isBefore(item.receivedOn()) || respondedOn.isAfter(today())) {
            throw new FieldFailure("respondedOn", "Enter the date you sent the final response.");
        }
        var problem = closureProblem(item, disposition, respondedOn);
        if (problem != null) throw problem;
        jdbc.sql("""
                update gdpr_support_cases set disposition=:disposition, responded_on=:responded,
                    closed_at=now(), closed_by=:operator where id=:id
                """).param("id", id).param("disposition", disposition.name())
                .param("responded", respondedOn).param("operator", operator).update();
    }

    List<Disposition> availableDispositions(CaseItem item) {
        if (item.resolution() != null) return List.of();
        var today = today();
        return java.util.Arrays.stream(Disposition.values())
                .filter(outcome -> closureProblem(item, outcome, today) == null).toList();
    }

    private ApiFailure closureProblem(CaseItem item, Disposition disposition, LocalDate respondedOn) {
        if (disposition.requiresVerification && item.verification() == null) {
            return conflict("Record identity verification before closing with this outcome.");
        }
        if (disposition == Disposition.IDENTITY_UNVERIFIED && item.verification() != null) {
            return conflict("Identity verification is already recorded for this case.");
        }
        boolean securityCase = item.kind() == Kind.UNEXPECTED_EXPORT;
        if ((securityCase && disposition != Disposition.SECURITY_RESOLVED
                && disposition != Disposition.IDENTITY_UNVERIFIED && disposition != Disposition.WITHDRAWN)
                || (!securityCase && disposition == Disposition.SECURITY_RESOLVED)) {
            return new FieldFailure("disposition", "Choose an outcome that matches the request type.");
        }
        if (disposition == Disposition.SECURITY_RESOLVED && !jdbc.sql(
                "select export_matched_at is not null from gdpr_support_cases where id=:id")
                .param("id",item.id()).query(Boolean.class).single())
            return conflict("Confirm the export reference before marking the incident resolved.");
        if (disposition == Disposition.SECURITY_RESOLVED && item.revocation() == null && jdbc.sql("""
                select exists(select 1 from data_exports where id=:reference
                    and (state in ('QUEUED', 'REVIEW') or (state='READY' and expires_at>now())))
                """).param("reference", item.exportReference()).query(Boolean.class).single()) {
            return conflict("Revoke the active export before recording a resolved security case.");
        }
        if (disposition == Disposition.FULFILLED && item.erasureReference() != null) {
            return erasureProblem(item.erasureReference(), respondedOn);
        }
        return null;
    }

    private ApiFailure erasureProblem(UUID erasureReference, LocalDate respondedOn) {
        var completed = jdbc.sql("""
                select completed_at from account_deletions where account_id=:reference and completed_at is not null
                """).param("reference", erasureReference).query(OffsetDateTime.class).optional();
        if (completed.isEmpty() || respondedOn.isBefore(completed.get().atZoneSameInstant(SUPPORT_ZONE).toLocalDate())) {
            return conflict("Confirm linked erasure cleanup before recording a fulfilled response.");
        }
        return null;
    }

    private CaseItem load(UUID id, boolean editing) {
        // Keep the displayed fields and amendment revision together until the console finishes reading.
        return jdbc.sql("select " + CASE_COLUMNS + " from gdpr_support_cases where id=:id"
                + (editing ? " for update" : " for share"))
                .param("id", id).query((row, index) -> mapCase(row)).optional()
                .orElseThrow(() -> new ApiFailure(HttpStatus.NOT_FOUND, "GDPR_CASE_NOT_FOUND", "This support case is unavailable."));
    }

    private static void requireOpen(CaseItem item) {
        if (item.resolution() != null) throw conflict("This support case is already closed.");
    }

    private static CaseItem mapCase(ResultSet row) throws SQLException {
        var verified = event(row, "verified_at", "verified_by");
        var extended = event(row, "extension_recorded_at", "extension_recorded_by");
        var closed = event(row, "closed_at", "closed_by");
        String scope = row.getString("access_scope");
        return new CaseItem(row.getObject("id", UUID.class), Kind.valueOf(row.getString("kind")),
                scope == null ? null : AccessScope.valueOf(scope),
                Source.valueOf(row.getString("source")), row.getString("contact_reference"),
                row.getObject("export_reference", UUID.class), row.getObject("erasure_reference", UUID.class),
                row.getObject("received_on", LocalDate.class), row.getObject("due_on", LocalDate.class),
                event(row, "created_at", "created_by"),
                verified == null ? null : new Verification(VerificationMethod.valueOf(row.getString("verification_method")), verified),
                extended == null ? null : new Extension(row.getObject("extended_due_on", LocalDate.class),
                        ExtensionReason.valueOf(row.getString("extension_reason")),
                        row.getObject("extension_notified_on", LocalDate.class), extended),
                event(row, "export_revoked_at", "export_revoked_by"),
                closed == null ? null : new Resolution(Disposition.valueOf(row.getString("disposition")),
                        row.getObject("responded_on", LocalDate.class), closed));
    }

    private static Event event(ResultSet row, String timestampColumn, String operatorColumn) throws SQLException {
        var at = row.getObject(timestampColumn, OffsetDateTime.class);
        return at == null ? null : new Event(at, row.getObject(operatorColumn, UUID.class));
    }

    static final class FieldFailure extends ApiFailure {
        final String field;

        FieldFailure(String field, String message) {
            super(HttpStatus.BAD_REQUEST, "GDPR_CASE_INVALID", message);
            this.field = field;
        }
    }

    private static ApiFailure conflict(String message) {
        return new ApiFailure(HttpStatus.CONFLICT, "GDPR_CASE_CONFLICT", message);
    }

    enum Kind {
        ACCESS("Access to personal data"), ERASURE("Erasure"), OTHER_RIGHTS("Other privacy right"),
        UNEXPECTED_EXPORT("Unexpected export");

        private final String label;
        Kind(String label) { this.label = label; }
        public String label() { return label; }
    }

    enum Source {
        EMAIL("Support email"), APP_REFERRAL("App referral"), OTHER("Other intake");

        private final String label;
        Source(String label) { this.label = label; }
        public String label() { return label; }
    }

    enum AccessScope {
        FULL("All personal data"), SPECIFIC("Specific records requested"), ADDITIONAL("Additional records beyond the self-service ZIP");

        private final String label;
        AccessScope(String label) { this.label = label; }
        public String label() { return label; }
    }

    enum VerificationMethod {
        SIGNED_IN_ACCOUNT("Signed-in account"), VERIFIED_EMAIL("Verified email challenge"),
        OTHER_VERIFICATION("Other verification recorded in support");

        private final String label;
        VerificationMethod(String label) { this.label = label; }
        public String label() { return label; }
    }

    enum ExtensionReason {
        COMPLEXITY("Complexity of the request"), NUMBER_OF_REQUESTS("Number of requests"), BOTH("Complexity and number of requests");

        private final String label;
        ExtensionReason(String label) { this.label = label; }
        public String label() { return label; }
    }

    enum Disposition {
        FULFILLED("Fulfilled", true), PARTIAL_WITH_REASONS("Partly fulfilled with reasons", true),
        DECLINED_WITH_REASONS("Declined with reasons", true), IDENTITY_UNVERIFIED("Could not verify identity", false),
        WITHDRAWN("Withdrawn", false), SECURITY_RESOLVED("Unexpected export resolved", true);

        private final String label;
        private final boolean requiresVerification;
        Disposition(String label, boolean requiresVerification) {
            this.label = label;
            this.requiresVerification = requiresVerification;
        }
        public String label() { return label; }
    }

    record Event(OffsetDateTime at, UUID operator) {}
    record Verification(VerificationMethod method, Event recorded) {}
    record Extension(LocalDate dueOn, ExtensionReason reason, LocalDate notifiedOn, Event recorded) {}
    record Resolution(Disposition disposition, LocalDate respondedOn, Event recorded) {}
    record CasePage(List<CaseItem> items, String nextCursor) {}
    record CaseItem(UUID id, Kind kind, AccessScope accessScope, Source source, String contactReference,
                    UUID exportReference, UUID erasureReference,
                    LocalDate receivedOn, LocalDate dueOn, Event creation, Verification verification, Extension extension,
                    Event revocation, Resolution resolution) {
        public LocalDate effectiveDueOn() { return extension == null ? dueOn : extension.dueOn(); }
        public boolean overdue(LocalDate today) {
            var deadline = effectiveDueOn();
            return deadline != null && (resolution == null ? today : resolution.respondedOn()).isAfter(deadline);
        }
        public String stage() {
            if (resolution != null) return "Closed";
            return verification == null ? "Verify identity" : "Handle request";
        }
    }
}
