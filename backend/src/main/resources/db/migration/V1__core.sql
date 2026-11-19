create extension if not exists pgcrypto;

create table if not exists accounts (
    id uuid primary key,
    auth_subject varchar(255) not null unique,
    email varchar(320),
    username varchar(32),
    display_name varchar(80),
    avatar_url text,
    avatar_id uuid,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    deleted_at timestamptz
);

create unique index if not exists ux_accounts_username_ci
    on accounts (lower(username))
    where username is not null and deleted_at is null;

create table if not exists friend_requests (
    id uuid primary key default gen_random_uuid(),
    sender_id uuid not null references accounts(id),
    recipient_id uuid not null references accounts(id),
    status varchar(16) not null default 'PENDING',
    created_at timestamptz not null default now(),
    responded_at timestamptz,
    constraint friend_requests_different_users check (sender_id <> recipient_id)
);

create unique index if not exists ux_friend_requests_pending
    on friend_requests (sender_id, recipient_id)
    where status = 'PENDING';

create table if not exists friendships (
    user_id uuid not null references accounts(id),
    friend_id uuid not null references accounts(id),
    created_at timestamptz not null default now(),
    primary key (user_id, friend_id),
    constraint friendships_different_users check (user_id <> friend_id)
);

create table if not exists blocks (
    blocker_id uuid not null references accounts(id),
    blocked_id uuid not null references accounts(id),
    created_at timestamptz not null default now(),
    primary key (blocker_id, blocked_id),
    constraint blocks_different_users check (blocker_id <> blocked_id)
);

create table if not exists friend_links (
    token_hash varchar(128) primary key,
    creator_id uuid not null references accounts(id) on delete cascade,
    expires_at timestamptz not null,
    created_at timestamptz not null default now(),
    accepted_by uuid references accounts(id),
    accepted_at timestamptz
);

create table if not exists friend_groups (
    id uuid primary key default gen_random_uuid(),
    owner_id uuid not null references accounts(id),
    name varchar(80) not null,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

create table if not exists friend_group_members (
    group_id uuid not null references friend_groups(id) on delete cascade,
    user_id uuid not null references accounts(id),
    created_at timestamptz not null default now(),
    primary key (group_id, user_id)
);

create table if not exists templates (
    id uuid primary key default gen_random_uuid(),
    owner_id uuid references accounts(id),
    name varchar(100) not null,
    description varchar(500),
    visibility varchar(16) not null default 'PRIVATE',
    public_token varchar(64) unique,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    constraint templates_visibility check (visibility in ('PRIVATE', 'PUBLIC', 'UNPUBLISHED'))
);

create table if not exists template_questions (
    id uuid primary key default gen_random_uuid(),
    template_id uuid not null references templates(id) on delete cascade,
    position integer not null,
    prompt varchar(200) not null,
    unique (template_id, position)
);

create table if not exists rounds (
    id uuid primary key default gen_random_uuid(),
    owner_id uuid not null references accounts(id),
    title varchar(160) not null,
    asset_id uuid,
    photo_key text,
    status varchar(16) not null default 'OPEN',
    hidden boolean not null default false,
    closes_at timestamptz not null,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    constraint rounds_status check (status in ('OPEN', 'CLOSED', 'DELETED')),
    constraint rounds_title_nonempty check (length(trim(title)) > 0)
);

create table if not exists round_questions (
    id uuid primary key default gen_random_uuid(),
    round_id uuid not null references rounds(id) on delete cascade,
    position integer not null,
    prompt varchar(200) not null,
    unique (round_id, position)
);

create table if not exists round_recipients (
    round_id uuid not null references rounds(id) on delete cascade,
    user_id uuid not null references accounts(id),
    status varchar(16) not null default 'INVITED',
    invited_at timestamptz not null default now(),
    responded_at timestamptz,
    primary key (round_id, user_id),
    constraint round_recipients_status check (status in ('INVITED', 'DECLINED', 'BLOCKED'))
);

create table if not exists ballots (
    id uuid primary key default gen_random_uuid(),
    round_id uuid not null references rounds(id) on delete cascade,
    voter_id uuid not null references accounts(id),
    submitted_at timestamptz not null default now(),
    unique (round_id, voter_id)
);

create table if not exists ballot_scores (
    ballot_id uuid not null references ballots(id) on delete cascade,
    question_id uuid not null references round_questions(id) on delete cascade,
    score smallint not null check (score between 0 and 5),
    primary key (ballot_id, question_id)
);

create index if not exists ix_rounds_owner_created on rounds (owner_id, created_at desc);
create index if not exists ix_round_recipients_user on round_recipients (user_id, invited_at desc);
create index if not exists ix_ballots_round on ballots (round_id, submitted_at desc);
