alter table media_assets add column upload_key uuid;

create unique index media_assets_upload_key on media_assets(owner_id, upload_key)
    where upload_key is not null;
