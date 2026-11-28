alter table template_shadow_decisions
    add column completed_attempts integer not null default 0 check (completed_attempts >= 0),
    add column retry_at timestamptz,
    add check (retry_at is null or (decision is not null and decision = 'incomplete'));

-- V43 stored the first completed check even when the workstation model was offline.
update template_shadow_decisions
set completed_attempts = 1,
    retry_at = case when decision = 'incomplete' and reason in ('model_unavailable', 'interrupted')
                    then clock_timestamp() end
where decision is not null;
