create table report_review_access (
    report_id uuid not null references reports(id) on delete cascade,
    moderator_id uuid references accounts(id) on delete set null,
    viewed_at timestamptz not null default now(),
    surface text not null check (surface in ('review', 'detail', 'thumbnail'))
);
create index report_review_access_report on report_review_access(report_id, viewed_at);
create index report_review_access_moderator on report_review_access(moderator_id) where moderator_id is not null;
