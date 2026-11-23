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
    where accepted_by is not null and accepted_at between :'retained_since'::timestamptz and :'as_of'
    order by accepted_by, accepted_at, token_hash
)
select date_trunc('week', l.accepted_at)::date as acceptance_week,
       count(*) as accepted, count(i.round_id) as invited,
       count(*) filter (where phases.opened) as opened, count(*) filter (where phases.usable) as usable,
       count(b.id) as voted,
       count(b.id) filter (where not exists (
           select 1 from measured_ballots earlier where earlier.voter_id=b.voter_id
               and earlier.submitted_at >= :'retained_since'::timestamptz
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
group by 1 order by 1;

with publications as (
    select owner_id, created_at, row_number() over by_host as position, lead(created_at) over by_host as next_at
    from measured_rounds where created_at between :'retained_since'::timestamptz and :'as_of'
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
    select audience_id,min(created_at) as first_at from measured_rounds
    where created_at between :'retained_since'::timestamptz and :'as_of' group by audience_id
)
select date_trunc('week',occurred_at)::date as week,name,count(*) as actions,
       count(distinct e.audience_id) as accounts,
       count(distinct e.audience_id) filter(where first_at is null or occurred_at<=first_at) as first_round_accounts
from product_export e left join first_publication using(audience_id) where occurred_at between :'retained_since'::timestamptz and :'as_of'
  and name in ('COMPOSER_OPEN','SEND_ATTEMPT','UPLOAD_FAILED','RETRY_SUCCEEDED','ROUND_PUBLISHED')
group by 1,2 order by 1,2;
-- Count per-device dispatches, and count distinct users separately. Give the phone another
-- 24 hours to upload an offline tap before closing the comparable acceptance-day cohort.
with dispatches as (
    select a.kind,p.audience_id,p.accepted_at,p.opened_at,p.received_at,r.closes_at,
           p.opened_at is not null and p.opened_at<=:'as_of' and p.received_at<=:'as_of' as observed,
           p.ready_at,p.ballot_id
    from product_push_receipts p join measured_accounts c using(audience_id)
    join activity_items a on a.id=p.activity_id
    left join rounds r on r.id=a.entity_id and a.kind='ROUND_INVITE'
    where p.prepared_at between :'retained_since'::timestamptz and :'as_of'
      and p.accepted_at<=:'as_of'
), cohorts as (
    select *,date_trunc('day',accepted_at)::date as send_day,
           observed and opened_at<=accepted_at+interval '24 hours' as opened_24h
    from dispatches
)
select send_day,kind,count(*) as accepted,
       count(*) filter (where observed) as opened,count(distinct audience_id) filter (where observed) as users_who_opened,
       count(*) filter (where opened_24h) as opened_24h,
       case when (send_day+3)::timestamptz<=:'as_of' then round(avg(opened_24h::int),3) end as mature_24h_rate,
       count(*) filter (where observed and opened_at<accepted_at) as taps_before_ack,
       count(*) filter (where observed and received_at>opened_at+interval '1 hour') as uploaded_over_one_hour_later,
       percentile_cont(array[0.5,0.96]) within group (order by extract(epoch from opened_at-accepted_at))
           filter (where observed and opened_at>=accepted_at) as median_and_p96_seconds,
       count(*) filter (where observed and closes_at<=:'as_of' and opened_at<=closes_at) as opened_before_invite_close,
       count(*) filter (where observed and ready_at<=:'as_of') as ballots_ready,
       count(*) filter (where observed and exists(select 1 from measured_ballots b
           where b.id=cohorts.ballot_id and b.submitted_at<=:'as_of')) as votes_from_invite
from cohorts group by send_day,kind order by send_day,kind;

select a.kind,date_trunc('hour',p.opened_at) as opened_hour_utc,count(*) as opens,
       count(*) filter (where p.accepted_at is null or p.accepted_at>:'as_of') as without_ack_at_snapshot
from product_push_receipts p join measured_accounts c using(audience_id)
join activity_items a on a.id=p.activity_id
where p.opened_at between :'retained_since'::timestamptz and :'as_of' and p.received_at<=:'as_of'
group by 1,2 order by 2,1;
commit;
