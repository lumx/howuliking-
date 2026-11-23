alter table accounts add column suspended_at timestamptz;

create table media_assets (
    id uuid primary key,
    owner_id uuid not null references accounts(id),
    created_at timestamptz not null default now()
);
create index media_assets_owner on media_assets(owner_id);

create table activity_items (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null references accounts(id),
    kind text not null,
    entity_id uuid not null,
    created_at timestamptz not null default now(),
    unique (user_id, kind, entity_id)
);
create index activity_items_feed on activity_items(user_id, created_at desc);

create table notification_preferences (
    user_id uuid primary key references accounts(id),
    friend_activity boolean not null default true,
    round_invites boolean not null default true,
    round_updates boolean not null default true
);

create table push_devices (
    id uuid primary key,
    user_id uuid not null references accounts(id),
    token varchar(128) not null unique
);
create index push_devices_user on push_devices(user_id);

create table push_deliveries (
    activity_id uuid not null references activity_items(id) on delete cascade,
    device_id uuid not null references push_devices(id) on delete cascade,
    ticket text,
    attempts integer not null default 0,
    next_attempt_at timestamptz not null default now(),
    primary key (activity_id, device_id)
);
create index push_deliveries_due on push_deliveries(next_attempt_at);

create table reports (
    id uuid primary key default gen_random_uuid(),
    reporter_id uuid references accounts(id),
    target_type text not null,
    target_id uuid not null,
    reason varchar(400) not null,
    created_at timestamptz not null default now(),
    resolved_at timestamptz,
    resolved_by uuid references accounts(id),
    action text
);
create index reports_queue on reports(created_at) where resolved_at is null;

create table account_deletions (
    account_id uuid primary key references accounts(id),
    created_at timestamptz not null default now(),
    completed_at timestamptz
);
