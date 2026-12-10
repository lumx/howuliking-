alter table data_exports
    add column first_link_opened_at timestamptz,
    add column completed_downloads bigint not null default 0,
    add column last_downloaded_at timestamptz;
