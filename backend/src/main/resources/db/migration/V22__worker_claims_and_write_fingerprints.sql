alter table account_deletions add column cleanup_claim uuid;
alter table push_deliveries add column delivery_claim uuid;

alter table round_invite_sends add column send_fingerprint char(64);
alter table media_assets add column upload_fingerprint char(64);

-- Device removal and token handoff cascade by device_id, the second key column.
create index push_deliveries_device on push_deliveries(device_id);
create index push_deliveries_claim on push_deliveries(delivery_claim) where delivery_claim is not null;
