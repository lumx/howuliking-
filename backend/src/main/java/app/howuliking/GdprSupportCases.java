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

    private final JdbcClient jdbc;
    private final Clock clock;

    GdprSupportCases(JdbcClient jdbc, Clock clock) {
        this.jdbc = jdbc;
        this.clock = clock;
    }

    LocalDate today() {
        return LocalDate.now(clock.withZone(SUPPORT_ZONE));
    }

    CasePage list(UUID reference, UUID accountReference, boolean includeClosed, PageAnchor anchor) {
        return list(reference, accountReference, includeClosed, anchor, false);
    }

    CasePage list(UUID reference, UUID accountReference, boolean includeClosed, PageAnchor anchor, boolean overdueOnly) {
        List<CaseItem> rows = jdbc.sql("""
                select *, case when :overdueOnly then coalesce(extended_due_on, due_on) else received_on end as sort_date
                from gdpr_support_cases
                where (cast(:reference as uuid) is null or id=:reference or export_reference=:reference)
                    and (cast(:account as uuid) is null or erasure_reference=:account)
                    and (:includeClosed or closed_at is null)
                    and (not :overdueOnly or coalesce(extended_due_on, due_on) < :today)
                    and (cast(:after as date) is null or (case when :overdueOnly then coalesce(extended_due_on, due_on) else received_on end, id) > (:after, :afterId))
                order by sort_date, id
                limit :pageSize
                """).param("reference", reference).param("account", accountReference)
                .param("overdueOnly", overdueOnly).param("today", today())
                .param("includeClosed", includeClosed).param("after", anchor == null ? null : anchor.time().toLocalDate())
                .param("afterId", anchor == null ? null : anchor.id()).param("pageSize", PAGE_SIZE + 1)
                .query((row, index) -> mapCase(row)).list();
        if (rows.size() <= PAGE_SIZE) return new CasePage(rows, null);
        var page = rows.subList(0, PAGE_SIZE);
        var last = page.getLast();
        return new CasePage(page, new PageAnchor((overdueOnly ? last.effectiveDueOn() : last.receivedOn()).atStartOfDay().atOffset(ZoneOffset.UTC), last.id()).encode());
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

    @Transactional
    public void verify(UUID id, VerificationMethod method, UUID verifiedAccount, UUID operator) {
        var item = load(id, true);
        if (item.verification() != null) return;
        requireOpen(item);
        var linkedAccount = item.exportReference() == null ? item.erasureReference() : jdbc.sql("""
                select account_id from data_exports where id=:reference
                """).param("reference", item.exportReference()).query(UUID.class).optional().orElse(null);
        if (linkedAccount != null && !linkedAccount.equals(verifiedAccount)) {
            throw new FieldFailure("verifiedAccount", "The verified account reference must match the linked request.");
        }
        jdbc.sql("""
                update gdpr_support_cases set verification_method=:method, verified_at=now(), verified_by=:operator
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
                    recipient_email=null, receipt_after=null, email_after=null, download_token_hash=null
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

    private CaseItem load(UUID id, boolean lock) {
        return jdbc.sql("select * from gdpr_support_cases where id=:id" + (lock ? " for update" : ""))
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
