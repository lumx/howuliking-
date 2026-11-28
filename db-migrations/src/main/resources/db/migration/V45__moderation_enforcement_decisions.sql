-- Enforcement decisions are keyed by a bounded content key rather than storing
-- submitted text or OCR.  Round and template keys are content digests; photo
-- keys are approved asset ids.  This lets the write transaction require the exact
-- decision prepared outside the transaction and makes stale retries harmless.
create table moderation_enforcement_decisions (
    surface text not null check (surface in ('ROUND', 'TEMPLATE', 'PHOTO')),
    subject_key text not null check (length(subject_key) between 1 and 128),
    policy_version text not null,
    text_model text not null,
    decision text not null check (decision in ('would_allow', 'would_block', 'incomplete')),
    reason text not null check (length(reason) between 1 and 64),
    details jsonb not null default '{}'::jsonb check (jsonb_typeof(details) = 'object'),
    recorded_at timestamptz not null default clock_timestamp(),
    primary key (surface, subject_key, policy_version)
);

create index moderation_enforcement_decisions_recent
    on moderation_enforcement_decisions(recorded_at desc);
