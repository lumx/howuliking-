-- A new collection purpose requires a new grant. Historical declines remain declines.
create or replace view measured_accounts as
select c.* from product_consent c join accounts a on a.id=c.account_id
where c.enabled and c.notice_version=2 and a.deleted_at is null and a.suspended_at is null;

create table product_push_receipts (
    dispatch_id uuid primary key,
    audience_id uuid not null references product_consent(audience_id) on delete cascade,
    activity_id uuid not null references activity_items(id) on delete cascade,
    prepared_at timestamptz not null default clock_timestamp(),
    accepted_at timestamptz,
    opened_at timestamptz,
    received_at timestamptz,
    ready_at timestamptz,
    ballot_id uuid unique references ballots(id) on delete set null
);
create index product_push_expiry on product_push_receipts(prepared_at);
create index product_push_audience on product_push_receipts(audience_id);
create index product_push_activity on product_push_receipts(activity_id);

create function clear_push_measurements() returns trigger language plpgsql as $$
begin
    delete from product_push_receipts where audience_id=old.audience_id;
    return new;
end $$;
create trigger clear_push_measurements before update of audience_id on product_consent
    for each row when (old.audience_id is distinct from new.audience_id) execute function clear_push_measurements();

alter view product_export rename to product_action_export;
create view product_export as
select * from product_action_export
union all
select md5(p.audience_id::text||p.dispatch_id::text||e.step||extract(epoch from e.occurred_at)::text)::uuid, p.audience_id,
    e.step||'_'||a.kind, null, null, e.occurred_at
from product_push_receipts p join measured_accounts c using(audience_id)
join activity_items a on a.id=p.activity_id and a.user_id=c.account_id
left join measured_ballots b on b.id=p.ballot_id and b.voter_id=c.account_id and b.round_id=a.entity_id
cross join lateral (values ('PUSH_ACCEPTED',p.accepted_at),('PUSH_OPENED',p.opened_at),
    ('PUSH_BALLOT_READY',case when p.opened_at is not null then p.ready_at end),
    ('PUSH_VOTE',case when p.opened_at is not null then b.submitted_at end)) e(step,occurred_at)
where p.prepared_at>now()-interval '90 days' and e.occurred_at is not null;
