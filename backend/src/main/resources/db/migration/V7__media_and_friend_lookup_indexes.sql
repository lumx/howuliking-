create index rounds_asset_lookup on rounds (asset_id) where asset_id is not null;
create index accounts_avatar_lookup on accounts (avatar_id) where avatar_id is not null;
create index media_assets_cleanup_order on media_assets (created_at, id);
create index friend_requests_pending_recipient on friend_requests (recipient_id) where status = 'PENDING';
