-- NULL means the current publication has no observation, including pre-beta content.
alter table rounds
    add column text_moderation_at timestamptz,
    add column text_moderation_result jsonb,
    add column text_moderation_flagged boolean generated always as
        ((text_moderation_result->>'outcome' = 'flag') is true) stored,
    add check ((text_moderation_at is null) = (text_moderation_result is null)),
    add check (text_moderation_result is null or
        (jsonb_typeof(text_moderation_result) = 'object' and text_moderation_result ? 'outcome'
         and (text_moderation_result->>'outcome' in ('allow','flag')) is true));

alter table templates
    add column text_moderation_at timestamptz,
    add column text_moderation_result jsonb,
    add column text_moderation_flagged boolean generated always as
        ((text_moderation_result->>'outcome' = 'flag') is true) stored,
    add check ((text_moderation_at is null) = (text_moderation_result is null)),
    add check (text_moderation_result is null or
        (jsonb_typeof(text_moderation_result) = 'object' and text_moderation_result ? 'outcome'
         and (text_moderation_result->>'outcome' in ('allow','flag')) is true));

create index rounds_flagged_text on rounds(text_moderation_at desc,id desc) where text_moderation_flagged;
create index templates_flagged_text on templates(text_moderation_at desc,id desc) where text_moderation_flagged;
