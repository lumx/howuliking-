-- Short-lived, reviewer-bound selection. No report bodies or media are copied.
create table review_batches (
    id uuid primary key default gen_random_uuid(),
    report_id uuid not null references reports on delete cascade,
    reviewer uuid not null references accounts on delete cascade,
    members uuid[] not null check (cardinality(members) between 1 and 100),
    fingerprint bytea not null,
    opened_at timestamptz not null default clock_timestamp()
);
create index review_batches_anchor on review_batches(report_id,reviewer,opened_at desc);
create index review_batches_members on review_batches using gin(members);
create index review_batches_expiry on review_batches(opened_at);

create table review_events (
    id uuid primary key default gen_random_uuid(),
    report_id uuid not null references reports on delete cascade,
    reviewer uuid references accounts on delete set null,
    action text not null,
    rationale text not null,
    note varchar(500) not null default '',
    findings jsonb not null default '{}',
    created_at timestamptz not null default now(),
    corrects uuid references review_events on delete cascade unique
);
create index review_events_history on review_events(created_at desc,id desc);
create index review_events_report on review_events(report_id,created_at desc);
alter table reports add column decision_event uuid references review_events on delete set null,
    add column follow_up boolean not null default false;
create index reports_decision_event on reports(decision_event) where decision_event is not null;
create table creator_warnings (
    id uuid primary key references review_events on delete cascade,
    owner_id uuid not null references accounts on delete cascade,
    message varchar(500) not null,
    issued_at timestamptz not null default now()
);
create index creator_warnings_owner on creator_warnings(owner_id,issued_at desc);

-- Evidence of a successful link survives normal export expiry and cleanup.
alter table gdpr_support_cases add column export_matched_at timestamptz;
update gdpr_support_cases c set export_matched_at=verified_at where verified_at is not null
    and (export_revoked_at is not null or exists(select from data_exports e where e.id=c.export_reference));
create index gdpr_case_ticket on gdpr_support_cases(contact_reference) where contact_reference is not null;
create index gdpr_case_deadline on gdpr_support_cases((coalesce(extended_due_on,due_on)),id) where closed_at is null;
create table gdpr_case_amendments (
    id bigint generated always as identity primary key,
    case_id uuid not null references gdpr_support_cases on delete cascade,
    operator_id uuid not null references accounts,
    at timestamptz not null default now(),
    previous_ticket varchar(40), previous_received date not null,
    previous_export uuid, corrected_export uuid,
    ticket varchar(40), received date not null,
    reason varchar(40) not null
);
create index gdpr_case_amendments_case on gdpr_case_amendments(case_id,id);
