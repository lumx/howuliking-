create table product_consent (
    account_id uuid primary key references accounts(id) on delete cascade,
    enabled boolean not null,
    revision uuid not null unique default gen_random_uuid(),
    audience_id uuid not null unique default gen_random_uuid(),
    changed_at timestamptz not null default clock_timestamp(),
    notice_version integer not null
);

create table product_events (
    account_id uuid not null references product_consent(account_id) on delete cascade,
    event_id uuid not null,
    export_id uuid not null unique default gen_random_uuid(),
    name text not null,
    platform text not null,
    build text not null,
    occurred_at timestamptz not null,
    round_id uuid references rounds(id) on delete cascade,
    visit_id uuid,
    primary key (account_id, event_id)
);
create index product_events_expiry on product_events(occurred_at);
create index product_events_round on product_events(round_id) where round_id is not null;
create unique index product_ballot_phase on product_events(account_id,visit_id,(name='BALLOT_OPEN'))
    where visit_id is not null;

-- Use the current uninterrupted grant. Withdrawal and later re-enrolment cannot backfill actions.
create view measured_accounts as
select c.* from product_consent c join accounts a on a.id=c.account_id
where c.enabled and c.notice_version=1 and a.deleted_at is null and a.suspended_at is null;

create view measured_rounds as
select r.id,r.owner_id,r.created_at,r.closes_at,r.status,c.audience_id
from rounds r join measured_accounts c on c.account_id=r.owner_id and r.created_at>=c.changed_at
where r.status<>'DELETED';
create view measured_ballots as
select b.id,b.voter_id,b.round_id,b.submitted_at,c.audience_id from ballots b
join measured_accounts c on c.account_id=b.voter_id and b.submitted_at>=c.changed_at;

-- Project only dashboard fields across the database boundary. IDs for committed outcomes are scoped to a grant.
create view product_export as
select e.export_id,c.audience_id,e.name,e.platform,e.build,e.occurred_at
from product_events e join measured_accounts c using(account_id)
where e.occurred_at>=c.changed_at and e.occurred_at>now()-interval '90 days'
union all
select md5('round'||audience_id::text||id::text)::uuid,audience_id,'ROUND_PUBLISHED',null,null,created_at
from measured_rounds where created_at>now()-interval '90 days'
union all
select md5('ballot'||audience_id::text||id::text)::uuid,audience_id,'VOTE_SUBMITTED',null,null,submitted_at
from measured_ballots where submitted_at>now()-interval '90 days';
