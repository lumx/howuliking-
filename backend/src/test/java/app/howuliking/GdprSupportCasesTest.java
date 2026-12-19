package app.howuliking;

import java.time.OffsetDateTime;
import java.time.YearMonth;
import java.util.UUID;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;

import static app.howuliking.GdprSupportCases.AccessScope.FULL;
import static app.howuliking.GdprSupportCases.Disposition.FULFILLED;
import static app.howuliking.GdprSupportCases.Disposition.SECURITY_RESOLVED;
import static app.howuliking.GdprSupportCases.ExtensionReason.COMPLEXITY;
import static app.howuliking.GdprSupportCases.Kind.ACCESS;
import static app.howuliking.GdprSupportCases.Kind.ERASURE;
import static app.howuliking.GdprSupportCases.Kind.UNEXPECTED_EXPORT;
import static app.howuliking.GdprSupportCases.Source.EMAIL;
import static app.howuliking.GdprSupportCases.VerificationMethod.VERIFIED_EMAIL;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class GdprSupportCasesTest extends JdbcServiceFixture {
    @Autowired GdprSupportCases cases;
    @Autowired JdbcClient jdbc;
    private UUID operator;

    @BeforeEach
    void insertOperator() {
        operator = account();
    }

    @Test
    void deadlineCursorKeepsCasesWithTheSameDueDateInOrder() {
        var received = cases.today().minusMonths(2);
        for (int i = 26; i > 0; i--) {
            cases.create(new UUID(0, i), ACCESS, FULL, EMAIL, "PAGE-" + i, received, null, null, operator);
        }
        var overdue = GdprSupportCases.Bucket.OVERDUE;
        var first = cases.list(null, null, false, null, overdue, null);
        assertThat(first.items()).hasSize(25);
        var cursor = PageAnchor.parse(first.nextCursor());
        assertThat(cursor.time().toLocalDate()).isEqualTo(received.plusMonths(1));
        assertThat(cursor.id()).isEqualTo(new UUID(0, 25));
        var last = cases.list(null, null, false, cursor, overdue, null);
        assertThat(last.items()).extracting(GdprSupportCases.CaseItem::id).containsExactly(new UUID(0, 26));
        assertThat(last.nextCursor()).isNull();
    }

    @Test
    void manualIntakeKeepsOriginalDeadlineAndAuditsTheResponse() {
        var id = UUID.randomUUID();
        var today = cases.today();
        var received = YearMonth.from(today).minusMonths(5).atEndOfMonth();
        assertThatThrownBy(() -> cases.create(id, ACCESS, FULL, EMAIL, null, received, null, null, operator))
                .isInstanceOfSatisfying(ApiFailure.class, failure -> assertThat(failure.status()).isEqualTo(HttpStatus.BAD_REQUEST));
        cases.create(id, ACCESS, FULL, EMAIL, "support-42", received, null, null, operator);
        cases.create(id, ACCESS, FULL, EMAIL, "support-42", received, null, null, operator);
        var initial = cases.get(id);
        var deadline = received.plusMonths(1);
        assertThat(initial.receivedOn()).isEqualTo(received);
        assertThat(initial.dueOn()).isEqualTo(deadline);
        assertThat(initial.creation().operator()).isEqualTo(operator);
        assertThat(initial.stage()).isEqualTo("Verify identity");
        assertThatThrownBy(() -> cases.close(id, FULFILLED, today, operator)).isInstanceOf(ApiFailure.class);
        assertThatThrownBy(() -> cases.extend(id, received.plusMonths(3), COMPLEXITY, deadline.plusDays(1), operator))
                .isInstanceOf(ApiFailure.class);
        cases.verify(id, VERIFIED_EMAIL, null, operator);
        cases.extend(id, received.plusMonths(3), COMPLEXITY, deadline.minusDays(1), operator);
        cases.close(id, FULFILLED, today, operator);
        cases.close(id, FULFILLED, today, operator);

        var result = cases.get(id);
        assertThat(result.verification().recorded().operator()).isEqualTo(operator);
        assertThat(result.effectiveDueOn()).isEqualTo(received.plusMonths(3));
        assertThat(result.extension().notifiedOn()).isEqualTo(deadline.minusDays(1));
        assertThat(result.resolution().disposition()).isEqualTo(FULFILLED);
        assertThat(result.resolution().recorded().operator()).isEqualTo(operator);
        assertThat(result.overdue(today)).isTrue();
        assertThat(cases.list(id, null, false, null, GdprSupportCases.Bucket.OPEN, null).items()).isEmpty();
        assertThat(cases.list(id, null, true, null, GdprSupportCases.Bucket.OPEN, null).items()).extracting(GdprSupportCases.CaseItem::id).containsExactly(id);
    }

    @Test
    void revocationRequiresMatchingVerificationAndLeavesTheCaseAfterExportCleanup() {
        var id = UUID.randomUUID();
        var owner = account();
        var export = UUID.randomUUID();
        var object = UUID.randomUUID();
        var today = cases.today();
        jdbc.sql("""
                insert into data_exports (id, account_id, state, object_id, expires_at, receipt_after, email_after)
                values (:id, :owner, 'READY', :object, now()+interval '72 hours', now(), now())
                """).param("id", export).param("owner", owner).param("object", object).update();
        jdbc.sql("""
                insert into data_export_objects (id, export_id, purge_at) values (:object, :export, now()+interval '72 hours')
                """).param("object", object).param("export", export).update();
        jdbc.sql("insert into data_export_download_tokens values (:export, repeat('a',64)), (:export, repeat('b', 64))")
                .param("export", export).update();
        cases.create(id, UNEXPECTED_EXPORT, FULL, EMAIL, null, today, export, null, operator);
        assertThatThrownBy(() -> cases.revoke(id, operator)).isInstanceOf(ApiFailure.class);
        assertThatThrownBy(() -> cases.verify(id, VERIFIED_EMAIL, operator, operator)).isInstanceOf(ApiFailure.class);
        cases.verify(id, VERIFIED_EMAIL, owner, operator);
        assertThatThrownBy(() -> cases.close(id, SECURITY_RESOLVED, today, operator)).isInstanceOf(ApiFailure.class);
        cases.revoke(id, operator);
        var firstRevocation = cases.get(id).revocation();
        cases.revoke(id, operator);
        assertThat(cases.get(id).revocation()).isEqualTo(firstRevocation);
        assertThat(firstRevocation.operator()).isEqualTo(operator);
        assertThat(jdbc.sql("""
                select state='EXPIRED' and support_revoked_at is not null and receipt_after is null
                    and email_after is null from data_exports where id=:export
                """).param("export", export).query(Boolean.class).single()).isTrue();
        assertThat(jdbc.sql("select count(*) from data_export_download_tokens where export_id=:export")
                .param("export", export).query(Long.class).single()).isZero();
        assertThat(jdbc.sql("select purge_at<=now() from data_export_objects where id=:object")
                .param("object", object).query(Boolean.class).single()).isTrue();
        jdbc.sql("delete from data_export_objects where id=:object").param("object", object).update();
        jdbc.sql("delete from data_exports where id=:export").param("export", export).update();
        cases.close(id, SECURITY_RESOLVED, today, operator);
        assertThat(cases.list(export, null, true, null, GdprSupportCases.Bucket.OPEN, null).items()).extracting(GdprSupportCases.CaseItem::id).containsExactly(id);
    }

    @Test
    void unknownExportsStayUrgentAndCannotBeVerifiedOrResolved() {
        var id = UUID.randomUUID();
        var export = UUID.randomUUID();
        var today = cases.today();
        cases.create(id,UNEXPECTED_EXPORT,FULL,EMAIL,"INC-11",today,export,null,operator);
        assertThat(cases.exportStatus(id)).isEqualTo("Unknown reference");
        assertThat(cases.list(null,null,false,null,GdprSupportCases.Bucket.URGENT,"INC-11").items())
                .extracting(GdprSupportCases.CaseItem::id).containsExactly(id);
        assertThatThrownBy(() -> cases.verify(id,VERIFIED_EMAIL,operator,operator)).isInstanceOf(ApiFailure.class);
        assertThatThrownBy(() -> cases.close(id,SECURITY_RESOLVED,today,operator)).isInstanceOf(ApiFailure.class);
        assertThatThrownBy(() -> cases.create(UUID.randomUUID(),UNEXPECTED_EXPORT,FULL,EMAIL,"INC-12",
                today,export,null,operator)).isInstanceOf(ApiFailure.class);
        assertThat(cases.get(id).verification()).isNull();
    }

    @Test
    void amendmentsKeepTheOriginalIntakeAndGuardAgainstConcurrentChanges() {
        var id=UUID.randomUUID();
        var today=cases.today();
        var received=today.minusDays(8);
        cases.create(id,ACCESS,FULL,EMAIL,"TICKET-10",today,null,null,operator);
        assertThatThrownBy(() -> cases.create(UUID.randomUUID(),ACCESS,FULL,EMAIL,"TICKET-10",today,null,null,operator))
                .isInstanceOf(ApiFailure.class);
        cases.amend(id,"TICKET-11",received,null,"CORRECTION-1",0,operator);
        assertThat(cases.get(id).dueOn()).isEqualTo(received.plusMonths(1));
        assertThat(cases.amendments(id)).singleElement().satisfies(change -> {
            assertThat(change.previousTicket()).isEqualTo("TICKET-10");
            assertThat(change.operatorId()).isEqualTo(operator);
            assertThat(change.received()).isEqualTo(received);
            assertThat(change.ticket()).isEqualTo("TICKET-11");
        });
        assertThatThrownBy(() -> cases.amend(id,"TICKET-12",today,null,"CORRECTION-2",0,operator))
                .isInstanceOf(ApiFailure.class);
        assertThat(cases.get(id).contactReference()).isEqualTo("TICKET-11");
    }

    @Test
    void linkedErasureCannotBeRecordedAsFulfilledBeforeItsCleanup() {
        var id = UUID.randomUUID();
        var owner = account();
        var today = cases.today();
        cases.create(id, ERASURE, FULL, EMAIL, null, today, null, owner, operator);
        cases.verify(id, VERIFIED_EMAIL, owner, operator);
        assertThatThrownBy(() -> cases.close(id, FULFILLED, today, operator)).isInstanceOf(ApiFailure.class);
        jdbc.sql("insert into account_deletions (account_id, completed_at) values (:account, :completedAt)")
                .param("account", owner).param("completedAt", OffsetDateTime.now()).update();
        cases.close(id, FULFILLED, today, operator);
        assertThat(cases.list(null, owner, true, null, GdprSupportCases.Bucket.OPEN, null).items()).extracting(GdprSupportCases.CaseItem::id).containsExactly(id);
    }

    private UUID account() {
        UUID id = UUID.randomUUID();
        jdbc.sql("insert into accounts(id, auth_subject) values (:id, :subject)")
                .param("id", id).param("subject", id.toString()).update();
        return id;
    }
}
