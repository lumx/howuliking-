create table data_exports (
    id uuid primary key default gen_random_uuid(),
    account_id uuid not null references accounts(id),
    state text not null check (state in ('QUEUED', 'REVIEW', 'READY', 'EXPIRED', 'CONTACT_SUPPORT', 'REVOKED')),
    requested_at timestamptz not null default now(),
    build_after timestamptz not null default now(),
    build_attempts integer not null default 0,
    object_id uuid,
    expires_at timestamptz,
    reviewed_by uuid references accounts(id),
    reviewed_at timestamptz,
    retry_allowed_by uuid references accounts(id),
    retry_allowed_at timestamptz,
    recipient_email varchar(320),
    email_after timestamptz,
    email_sent_at timestamptz
);
create index data_exports_account on data_exports (account_id, requested_at desc, id);
create unique index data_exports_active on data_exports (account_id)
    where state in ('QUEUED', 'REVIEW', 'READY');

create table data_export_objects (
    id uuid primary key,
    export_id uuid not null references data_exports(id),
    purge_at timestamptz not null,
    retry_at timestamptz not null default now()
);
create index data_export_objects_due on data_export_objects (purge_at);
create index data_export_objects_request on data_export_objects (export_id);
