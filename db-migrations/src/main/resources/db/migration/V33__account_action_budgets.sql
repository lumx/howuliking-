-- One current-window counter row per account keeps budget state bounded.
create table account_action_budgets (
    account_id uuid primary key references accounts(id) on delete cascade,
    window_started_at timestamptz not null default clock_timestamp(),
    friend_request_count integer not null default 0 check (friend_request_count >= 0),
    friend_link_count integer not null default 0 check (friend_link_count >= 0),
    round_invite_count integer not null default 0 check (round_invite_count >= 0),
    report_count integer not null default 0 check (report_count >= 0)
);
