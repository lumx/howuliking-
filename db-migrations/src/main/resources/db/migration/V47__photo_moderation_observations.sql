-- Existing assets have no evidence. Enabling observation queues only new validated uploads.
alter table media_assets
    add column moderation_result jsonb check (jsonb_typeof(moderation_result) = 'object'),
    add column moderation_flagged boolean generated always as (coalesce(
        moderation_result @? '$.variants.* ? (@.openModerate.outcome == "flag" || @.singGuard == "sexual_activity" || @.singGuard == "gore")',
        false)) stored not null,
    add column moderation_due_at timestamptz;

create index media_assets_moderation_due on media_assets(moderation_due_at, id)
    where moderation_due_at is not null and ready;
create index media_assets_flagged on media_assets(created_at desc, id desc) where moderation_flagged;
