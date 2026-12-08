create table moderation_text_rule_revisions (
    revision bigint primary key check (revision >= 0),
    rules jsonb not null check (jsonb_typeof(rules) = 'array'),
    created_by uuid references accounts(id) on delete set null,
    created_at timestamptz not null default now()
);

create index moderation_text_rule_revisions_creator on moderation_text_rule_revisions(created_by)
    where created_by is not null;

create index rounds_recent_moderation_rule_matches on rounds(text_moderation_at)
    where status in ('OPEN', 'CLOSED') and text_moderation_result ? 'matchedRules';

create index templates_recent_moderation_rule_matches on templates(text_moderation_at)
    where visibility = 'PUBLIC' and not moderation_removed and text_moderation_result ? 'matchedRules';
