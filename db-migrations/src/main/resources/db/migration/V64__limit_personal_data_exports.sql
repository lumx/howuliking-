create table data_export_build_slot (
    singleton boolean primary key default true check (singleton),
    lease_id uuid,
    available_at timestamptz not null default now()
);
insert into data_export_build_slot default values;

create index data_exports_build_due on data_exports (build_after, requested_at, id) where state='QUEUED';
create index data_exports_email_due on data_exports (email_after, id) where state='READY' and email_sent_at is null;
create index data_exports_expiry_due on data_exports (expires_at) where state in ('READY','REVIEW');
create index data_exports_referrals on data_exports (requested_at, id) where state='CONTACT_SUPPORT';
