package app.howuliking;

import java.time.OffsetDateTime;
import java.util.List;
import java.util.UUID;

import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;

@Component
class GdprErasureStatus {
    private static final int PAGE_SIZE = 20;

    private final JdbcClient jdbc;

    GdprErasureStatus(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    Page page(UUID reference, PageAnchor anchor) {
        var rows = jdbc.sql("""
                select account_id, created_at, requested_by is not null as requested_through_support,
                    database_pending, completed_at, email_sent_at,
                    case when completed_at is not null then 'Complete'
                        when database_pending then 'Database'
                        when exists(select from media_assets where owner_id=d.account_id) then 'Media assets'
                        when exists(select from media_uploads where owner_id=d.account_id) then 'Pending uploads'
                        when exists(select from data_exports e join data_export_objects o on o.export_id=e.id
                            where e.account_id=d.account_id) then 'Export files'
                        else 'Identity and final cleanup' end as stage,
                    case when completed_at is null then
                        case when database_pending then database_after
                            when isfinite(next_attempt_at) then next_attempt_at end
                    end as cleanup_eligible_at,
                    case when email_sent_at is not null then 'ACCEPTED'
                        when completed_at is null then 'AWAITING_ERASURE'
                        when completion_email is null or email_after is null then 'UNAVAILABLE'
                        when completed_at <= now()-interval '72 hours' then 'WINDOW_ELAPSED'
                        else 'QUEUED' end as receipt,
                    case when email_sent_at is null and completed_at > now()-interval '72 hours'
                        and completion_email is not null then email_after end as receipt_eligible_at
                from account_deletions d
                where (cast(:reference as uuid) is null or account_id=:reference)
                    and (cast(:time as timestamptz) is null or (created_at,account_id) < (:time,:cursor))
                order by created_at desc, account_id desc limit :limit
                """).param("reference", reference, java.sql.Types.OTHER)
                .param("time", anchor == null ? null : anchor.time()).param("cursor", anchor == null ? null : anchor.id())
                .param("limit", PAGE_SIZE + 1).query((row, index) -> new Erasure(row.getString("stage"),
                        row.getObject("account_id", UUID.class), row.getObject("created_at", OffsetDateTime.class),
                        row.getBoolean("requested_through_support"), row.getBoolean("database_pending"),
                        row.getObject("completed_at", OffsetDateTime.class),
                        row.getObject("cleanup_eligible_at", OffsetDateTime.class),
                        Receipt.valueOf(row.getString("receipt")), row.getObject("email_sent_at", OffsetDateTime.class),
                        row.getObject("receipt_eligible_at", OffsetDateTime.class))).list();
        if (rows.size() <= PAGE_SIZE) return new Page(rows, null);
        var last = rows.get(PAGE_SIZE - 1);
        return new Page(rows.subList(0, PAGE_SIZE), new PageAnchor(last.requestedAt(), last.accountReference()).encode());
    }

    enum Receipt {
        ACCEPTED("Accepted by mail server"),
        AWAITING_ERASURE("Awaiting erasure completion"),
        UNAVAILABLE("No acceptance or queued receipt recorded"),
        WINDOW_ELAPSED("Retry window elapsed"),
        QUEUED("Queued");

        private final String label;

        Receipt(String label) {
            this.label = label;
        }

        public String label() {
            return label;
        }
    }

    record Erasure(String stage, UUID accountReference, OffsetDateTime requestedAt, boolean requestedThroughSupport,
                   boolean databasePending, OffsetDateTime completedAt, OffsetDateTime cleanupEligibleAt,
                   Receipt receipt, OffsetDateTime receiptSentAt, OffsetDateTime receiptEligibleAt) {}

    record Page(List<Erasure> items, String nextCursor) {}
}
