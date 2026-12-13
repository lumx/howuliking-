-- Older revisions inherit the original store beta policy. Keep phrase and admission settings atomic.
alter table moderation_text_rule_revisions
    add column beta_settings jsonb not null default
        '{"allowSelfRating":true,"insultScope":"DISCOVER","cutoffs":{}}'::jsonb
    check (jsonb_typeof(beta_settings) = 'object');
