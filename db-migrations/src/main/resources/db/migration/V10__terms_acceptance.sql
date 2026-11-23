alter table accounts
    add column accepted_terms_version integer not null default 0,
    add column accepted_terms_at timestamptz;
