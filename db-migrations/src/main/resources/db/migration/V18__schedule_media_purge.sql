alter table media_assets
    add column purge_after timestamptz,
    drop constraint media_legacy_ready,
    add constraint media_legacy_ready check (kind <> 'LEGACY' or ready or purge_after is not null),
    add constraint media_purge_unavailable check (purge_after is null or (not ready and upload_key is null));
