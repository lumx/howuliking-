-- Run against the synthetic application database with psql -v schema=howuliking.
-- Optional UTC cutoff: -v as_of=2026-11-23T12:00:00Z
\set ON_ERROR_STOP on
\if :{?as_of}
\else
select now() as as_of \gset
\endif
begin isolation level repeatable read read only;
set local search_path to :"schema", pg_catalog;
set local timezone to 'UTC';
set local statement_timeout to '30s';
select least(:'as_of'::timestamptz,now()) as as_of \gset
select now() - interval '90 days' as retained_since \gset

-- Publish-week cohorts, including weeks whose rounds have yet to receive a ballot.
select date_trunc('week', r.created_at)::date as publication_week,
       :'as_of'::timestamptz as snapshot_at,
       count(*) as published,
       count(*) filter (where exists (
           select 1 from measured_ballots b where b.round_id = r.id and b.submitted_at <= :'as_of'
       )) as rounds_with_observed_vote
from measured_rounds r
where r.created_at between :'retained_since'::timestamptz and :'as_of'
group by 1 order by 1;

-- Begin at the first observed acceptance in the current grant.
with first_link as (
    select distinct on (accepted_by) accepted_by, creator_id, accepted_at
    from friend_links join measured_accounts c on c.account_id=accepted_by and accepted_at>=c.changed_at
    where accepted_by is not null and accepted_at <= :'as_of'
    order by accepted_by, accepted_at, token_hash
)
select date_trunc('week', l.accepted_at)::date as acceptance_week,
       count(*) as accepted, count(i.round_id) as invited,
       count(*) filter (where phases.opened) as opened, count(*) filter (where phases.usable) as usable,
       count(b.id) as voted,
       count(b.id) filter (where not exists (
           select 1 from measured_ballots earlier where earlier.voter_id=b.voter_id
               and (earlier.submitted_at,earlier.id)<(b.submitted_at,b.id)
       )) as first_observed_votes,
       count(*) filter (where l.accepted_at + interval '7 days' > :'as_of') as invite_windows_still_open,
       count(*) filter (where b.id is null and i.closes_at > :'as_of' and i.status = 'OPEN') as awaiting_ballot
from first_link l
left join lateral (
    select rr.round_id, rr.invited_at, r.closes_at, r.status from round_recipients rr join rounds r on r.id = rr.round_id
    join measured_accounts host on host.account_id=r.owner_id and rr.invited_at>=host.changed_at
    where rr.user_id = l.accepted_by and r.owner_id = l.creator_id and r.status <> 'DELETED'
      and rr.invited_at between l.accepted_at and least(l.accepted_at + interval '7 days', :'as_of')
    order by rr.invited_at, rr.round_id limit 1
) i on true
left join lateral (
    select bool_or(e.name='BALLOT_OPEN') as opened,
           bool_or(e.name in ('BALLOT_READY_FAST','BALLOT_READY_SLOW')) as usable
    from product_events e where e.account_id=l.accepted_by and e.round_id=i.round_id
      and e.occurred_at between i.invited_at and :'as_of'
) phases on true
left join measured_ballots b on b.round_id = i.round_id and b.voter_id = l.accepted_by
                   and b.submitted_at between i.invited_at and :'as_of'
where l.accepted_at >= :'retained_since'::timestamptz
group by 1 order by 1;

with publications as (
    select owner_id, created_at, row_number() over by_host as position, lead(created_at) over by_host as next_at
    from measured_rounds where created_at <= :'as_of'
    window by_host as (partition by owner_id order by created_at, id)
)
select date_trunc('week', created_at)::date as first_observed_publication_week, count(*) as mature_hosts,
       count(*) filter (where next_at <= created_at + interval '30 days') as repeat_hosts,
       round(avg((coalesce(next_at <= created_at + interval '30 days', false))::int), 3) as repeat_rate
from publications
where position = 1 and created_at between :'retained_since'::timestamptz
                                     and :'as_of'::timestamptz - interval '30 days'
group by 1 order by 1;
-- One denominator per authorized open. Missing outcomes and load failures stay in it.
with opens as (
    select o.occurred_at, e.name as outcome from product_events o join measured_accounts c on c.account_id=o.account_id
    left join product_events e on e.account_id=o.account_id and e.visit_id=o.visit_id and e.round_id=o.round_id
        and e.name in ('BALLOT_READY_FAST','BALLOT_READY_SLOW','BALLOT_LOAD_FAILED') and e.occurred_at<=:'as_of'
    where o.name='BALLOT_OPEN' and o.occurred_at between :'retained_since'::timestamptz and :'as_of'
)
select date_trunc('week',occurred_at)::date as week,count(*) as opens,
       count(*) filter(where outcome='BALLOT_READY_FAST') as within_three_seconds,
       count(*) filter(where outcome='BALLOT_READY_SLOW') as slower,
       count(*) filter(where outcome='BALLOT_LOAD_FAILED') as load_failed,
       count(*) filter(where outcome is null) as outcome_unobserved
from opens group by 1 order by 1;

-- Feature counts are distinct measured accounts in the eligible weekly cohort.
with steps as (
    select date_trunc('week',e.occurred_at)::date as week,e.account_id,e.name
    from product_events e join measured_accounts c using(account_id)
    where e.occurred_at between :'retained_since'::timestamptz and :'as_of'
), people as (
    select week,account_id,bool_or(name='COMPOSER_OPEN') as composed,bool_or(name='TEMPLATE_APPLIED') as template,
           bool_or(name='BELL_OPEN') as bell,bool_or(name='RESULTS_OPEN') as results
    from steps group by 1,2
)
select p.week,count(*) as active_accounts,count(*) filter(where bell) as bell_users,
       count(*) filter(where composed) as composers,count(*) filter(where composed and template) as template_users,
       count(*) filter(where host.eligible) as eligible_active_hosts,
       count(*) filter(where host.eligible and results) as hosts_opening_results
from people p cross join lateral (
    select exists(select 1 from rounds r where r.owner_id=p.account_id and r.status<>'DELETED'
        and r.created_at < least(p.week+interval '7 days',:'as_of'::timestamptz+interval '1 microsecond')) as eligible
) host group by 1 order by 1;

-- Count steps before or at the host's first observed publication separately from later use.
with first_publication as (
    select audience_id,min(created_at) as first_at from measured_rounds group by audience_id
)
select date_trunc('week',occurred_at)::date as week,name,count(*) as actions,
       count(distinct e.audience_id) as accounts,
       count(distinct e.audience_id) filter(where first_at is null or occurred_at<=first_at) as first_round_accounts
from product_export e left join first_publication using(audience_id) where occurred_at between :'retained_since'::timestamptz and :'as_of'
  and name in ('COMPOSER_OPEN','SEND_ATTEMPT','UPLOAD_FAILED','RETRY_SUCCEEDED','ROUND_PUBLISHED')
group by 1,2 order by 1,2;
commit;
