alter table account_deletions
    add column completion_email varchar(320),
    add column email_after timestamptz,
    add column email_sent_at timestamptz;

create index account_deletions_email_due on account_deletions (email_after, account_id)
    where completed_at is not null and completion_email is not null;

create index media_assets_erasure_batch on media_assets (owner_id, id);

create index data_exports_terminal on data_exports (state, requested_at, id)
    where state in ('EXPIRED', 'CONTACT_SUPPORT', 'REVOKED');
