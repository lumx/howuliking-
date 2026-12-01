create table push_firebase_cooldowns (
    project_id text primary key,
    blocked_until timestamptz not null
);
