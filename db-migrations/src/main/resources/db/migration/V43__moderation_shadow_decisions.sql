create table photo_shadow_decisions (
    upload_id uuid not null references media_uploads(id) on delete cascade,
    policy_version text not null,
    text_model text not null,
    decision text not null check (decision in ('would_allow', 'would_block', 'incomplete')),
    checks jsonb not null check (jsonb_typeof(checks) = 'array'),
    recorded_at timestamptz not null default clock_timestamp(),
    primary key (upload_id, policy_version)
);

create table template_shadow_decisions (
    template_id uuid not null references templates(id) on delete cascade,
    edit_revision bigint not null,
    policy_version text not null,
    text_model text not null,
    claim_id uuid,
    claim_until timestamptz,
    decision text check (decision in ('would_allow', 'would_block', 'incomplete')),
    reason text,
    recorded_at timestamptz,
    primary key (template_id, edit_revision, policy_version),
    check ((decision is null and claim_id is not null and claim_until is not null and recorded_at is null)
        or (decision is not null and reason is not null and claim_id is null and claim_until is null and recorded_at is not null))
);

create index reports_target_reporter on reports(target_type, target_id, reporter_id, created_at);
create index templates_public_shadow_scan on templates(updated_at, id)
    where visibility='PUBLIC' and not moderation_removed;
