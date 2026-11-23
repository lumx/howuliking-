create table api_session_revocations (
    account_id uuid not null,
    session_id uuid not null,
    expires_at timestamptz not null,
    primary key (account_id, session_id)
);

create index api_session_revocations_expiry on api_session_revocations(expires_at);
