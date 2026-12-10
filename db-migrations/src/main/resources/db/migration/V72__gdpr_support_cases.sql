alter table data_exports add column support_revoked_at timestamptz;

-- References survive expiry of the operational export or erasure record.
create table gdpr_support_cases (
    id uuid primary key,
    kind text not null check (kind in ('ACCESS', 'ERASURE', 'OTHER_RIGHTS', 'UNEXPECTED_EXPORT')),
    access_scope text check (access_scope in ('FULL', 'SPECIFIC', 'ADDITIONAL')),
    source text not null check (source in ('EMAIL', 'APP_REFERRAL', 'OTHER')),
    contact_reference varchar(40),
    export_reference uuid,
    erasure_reference uuid,
    received_on date not null,
    due_on date,
    created_at timestamptz not null default now(),
    created_by uuid not null references accounts(id),
    verification_method text check (verification_method in ('SIGNED_IN_ACCOUNT', 'VERIFIED_EMAIL', 'OTHER_VERIFICATION')),
    verified_at timestamptz,
    verified_by uuid references accounts(id),
    extended_due_on date,
    extension_reason text check (extension_reason in ('COMPLEXITY', 'NUMBER_OF_REQUESTS', 'BOTH')),
    extension_notified_on date,
    extension_recorded_at timestamptz,
    extension_recorded_by uuid references accounts(id),
    export_revoked_at timestamptz,
    export_revoked_by uuid references accounts(id),
    disposition text check (disposition in ('FULFILLED', 'PARTIAL_WITH_REASONS', 'DECLINED_WITH_REASONS',
        'IDENTITY_UNVERIFIED', 'WITHDRAWN', 'SECURITY_RESOLVED')),
    responded_on date,
    closed_at timestamptz,
    closed_by uuid references accounts(id),
    check (export_reference is null or erasure_reference is null),
    check (erasure_reference is null or kind = 'ERASURE'),
    check (kind <> 'UNEXPECTED_EXPORT' or export_reference is not null),
    check ((kind = 'ACCESS') = (access_scope is not null)),
    check (contact_reference is not null or export_reference is not null or erasure_reference is not null),
    check ((kind = 'UNEXPECTED_EXPORT') = (due_on is null))
);

create index gdpr_support_case_sequence on gdpr_support_cases (received_on, id);
create index gdpr_support_case_closed on gdpr_support_cases (closed_at, id) where closed_at is not null;
create index gdpr_support_case_export on gdpr_support_cases (export_reference) where export_reference is not null;
create index gdpr_support_case_erasure on gdpr_support_cases (erasure_reference) where erasure_reference is not null;
