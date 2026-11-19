create table media_upload_buckets (
    id uuid primary key references accounts(id),
    state bytea,
    expires_at bigint
);
create index media_upload_buckets_expiry on media_upload_buckets(expires_at);

alter table account_deletions add column next_attempt_at timestamptz not null default now();
create index account_deletions_ready on account_deletions(next_attempt_at, created_at, account_id)
    where completed_at is null;
