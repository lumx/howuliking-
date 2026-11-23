alter table media_uploads
    add column reservation_trace_id char(32),
    add column reservation_span_id char(16);

create table mobile_diagnostics_consent (
    account_id uuid primary key references accounts(id) on delete cascade,
    notice_version integer not null,
    enabled boolean not null,
    updated_at timestamptz not null default now()
);

create table mobile_diagnostics_batches (
    account_id uuid not null references mobile_diagnostics_consent(account_id) on delete cascade,
    id uuid not null,
    received_at timestamptz not null default now(),
    events jsonb not null,
    primary key (account_id, id),
    check (jsonb_array_length(events) between 1 and 20)
);
create index mobile_diagnostics_received on mobile_diagnostics_batches(received_at);
create index mobile_diagnostics_quota on mobile_diagnostics_batches(account_id, received_at);

create view mobile_diagnostics_operator as
select b.received_at, e->>'operation' as operation, e->>'outcome' as outcome,
       (e->>'durationMs')::integer as duration_ms, (e->>'status')::integer as status,
       e->>'requestId' as request_id, e->>'traceId' as trace_id, e->>'attemptId' as attempt_id
from mobile_diagnostics_batches b
cross join lateral jsonb_array_elements(b.events) e
where b.received_at > now() - interval '14 days';
