alter table media_assets
    add column kind text not null default 'LEGACY'
        check (kind in ('LEGACY', 'ROUND', 'AVATAR')),
    add column ready boolean not null default true,
    add constraint media_legacy_ready check (kind <> 'LEGACY' or ready);
