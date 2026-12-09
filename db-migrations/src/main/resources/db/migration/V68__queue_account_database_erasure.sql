alter table account_deletions
    add column database_pending boolean not null default false,
    add column database_after timestamptz not null default now();

create index account_deletions_database_due on account_deletions(database_after, created_at, account_id)
    where database_pending;
