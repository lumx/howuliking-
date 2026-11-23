-- Dedicated Umami 3.5 database. Run with psql -v ON_ERROR_STOP=1.
begin;
set local search_path to public, pg_catalog;
set local lock_timeout = '5s';
set local statement_timeout = '30s';
select now() - interval '89 days 23 hours' as cutoff \gset

-- Keep the cut between recent events and orphaned sessions consistent with ingestion.
lock table website_event, event_data, revenue, session, session_data, session_link,
           heatmap_event, session_replay, session_replay_saved, error_issue, error_event
    in share row exclusive mode;
delete from event_data d where d.created_at <= :'cutoff' or exists (
    select 1 from website_event e where e.event_id = d.website_event_id and e.created_at <= :'cutoff'
);
delete from revenue r where r.created_at <= :'cutoff' or exists (
    select 1 from website_event e where e.event_id = r.event_id and e.created_at <= :'cutoff'
);
delete from website_event where created_at <= :'cutoff';
delete from heatmap_event where created_at <= :'cutoff';
delete from session_replay where least(created_at, started_at) <= :'cutoff';
delete from session_replay_saved s where s.created_at <= :'cutoff' or not exists (
    select 1 from session_replay r where r.website_id = s.website_id and r.visit_id = s.visit_id
);
delete from error_event where least(created_at, received_at) <= :'cutoff';
delete from error_issue i where i.created_at <= :'cutoff' and not exists (
    select 1 from error_event e where e.issue_id = i.issue_id and e.website_id = i.website_id
);
delete from session_data where created_at <= :'cutoff';
delete from session_link where created_at <= :'cutoff';
delete from session s where s.created_at <= :'cutoff'
    and not exists (select 1 from website_event e where e.session_id = s.session_id)
    and not exists (select 1 from session_data d where d.session_id = s.session_id)
    and not exists (select 1 from session_link l where l.session_id = s.session_id)
    and not exists (select 1 from session_replay r where r.session_id = s.session_id)
    and not exists (select 1 from heatmap_event h where h.session_id = s.session_id)
    and not exists (select 1 from error_event e where e.session_id = s.session_id)
    and not exists (select 1 from revenue r where r.session_id = s.session_id);
commit;
