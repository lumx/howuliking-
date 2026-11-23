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

-- Publish-week cohorts, including weeks whose rounds have yet to receive a ballot.
select date_trunc('week', r.created_at)::date as publication_week,
       :'as_of'::timestamptz as snapshot_at,
       count(*) as published,
       count(*) filter (where exists (
           select 1 from ballots b where b.round_id = r.id and b.submitted_at <= :'as_of'
       )) as received_ballot
from rounds r
where r.created_at between :'as_of'::timestamptz - interval '90 days' and :'as_of'
  and r.status <> 'DELETED' and not r.hidden
group by 1 order by 1;

-- Select the first retained acceptance across the account's whole history.
with first_link as (
    select distinct on (accepted_by) accepted_by, creator_id, accepted_at
    from friend_links where accepted_by is not null and accepted_at <= :'as_of'
    order by accepted_by, accepted_at, token_hash
)
select date_trunc('week', l.accepted_at)::date as acceptance_week,
       count(*) as accepted, count(i.round_id) as invited, count(b.id) as voted,
       count(*) filter (where l.accepted_at + interval '7 days' > :'as_of') as invite_windows_still_open,
       count(*) filter (where b.id is null and i.closes_at > :'as_of' and i.status = 'OPEN') as awaiting_ballot
from first_link l
left join lateral (
    select rr.round_id, rr.invited_at, r.closes_at, r.status from round_recipients rr join rounds r on r.id = rr.round_id
    where rr.user_id = l.accepted_by and r.owner_id = l.creator_id and r.status <> 'DELETED' and not r.hidden
      and rr.invited_at between l.accepted_at and least(l.accepted_at + interval '7 days', :'as_of')
    order by rr.invited_at, rr.round_id limit 1
) i on true
left join ballots b on b.round_id = i.round_id and b.voter_id = l.accepted_by
                   and b.submitted_at between i.invited_at and :'as_of'
where l.accepted_at >= :'as_of'::timestamptz - interval '90 days'
group by 1 order by 1;

with publications as (
    select owner_id, created_at, row_number() over by_host as position, lead(created_at) over by_host as next_at
    from rounds where status <> 'DELETED' and not hidden and created_at <= :'as_of'
    window by_host as (partition by owner_id order by created_at, id)
)
select date_trunc('week', created_at)::date as first_publication_week, count(*) as mature_hosts,
       count(*) filter (where next_at <= created_at + interval '30 days') as repeat_hosts,
       round(avg((coalesce(next_at <= created_at + interval '30 days', false))::int), 3) as repeat_rate
from publications
where position = 1 and created_at between :'as_of'::timestamptz - interval '90 days'
                                     and :'as_of'::timestamptz - interval '30 days'
group by 1 order by 1;
commit;
