alter table media_assets add column approved_upload boolean not null default false;

create table media_uploads (
    id uuid primary key,
    owner_id uuid not null references accounts(id),
    upload_key uuid not null,
    kind text not null check (kind in ('ROUND', 'AVATAR')),
    fingerprint text not null,
    payload jsonb,
    status text not null default 'UPLOADING'
        check (status in ('UPLOADING', 'PROCESSING', 'SUCCEEDED', 'FAILED', 'CANCELLED', 'EXPIRED')),
    upload_until timestamptz not null default (now() + interval '15 minutes'),
    processing_until timestamptz not null default (now() + interval '1 hour'),
    next_attempt_at timestamptz not null default now(),
    claim_id uuid,
    retries integer not null default 0,
    staging_purge_at timestamptz default (now() + interval '20 minutes'),
    asset_id uuid,
    round_id uuid,
    error_code text,
    unique (owner_id, upload_key)
);
create index media_uploads_due on media_uploads(next_attempt_at, id)
    where status in ('UPLOADING', 'PROCESSING');
create index media_uploads_staging_purge on media_uploads(staging_purge_at, id)
    where staging_purge_at is not null and status not in ('UPLOADING', 'PROCESSING');

create table media_upload_attempts (
    id uuid primary key,
    has_thumbnail boolean not null,
    cleanup_at timestamptz not null,
    purging boolean not null default false
);
create index media_upload_attempts_due on media_upload_attempts(cleanup_at, id);
