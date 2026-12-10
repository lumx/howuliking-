alter table data_exports
    add column delivery_issue text check (delivery_issue in ('RETRYING', 'UNVERIFIED_EMAIL')),
    add column receipt_issue text check (receipt_issue in ('RETRYING', 'UNVERIFIED_EMAIL', 'EXPIRED')),
    add column failure_reason text check (failure_reason in ('BUILD_FAILED', 'BUILD_TIMED_OUT')),
    add column resend_after timestamptz;

create table data_export_download_tokens (
    export_id uuid not null references data_exports(id) on delete cascade,
    token_hash char(64) not null,
    primary key (export_id, token_hash)
);

create index data_exports_ready_delivery_due on data_exports (email_after, id)
    where state='READY' and email_after is not null;
