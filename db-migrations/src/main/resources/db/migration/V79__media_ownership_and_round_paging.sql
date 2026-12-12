-- A soft-deleted round may outlive its purged object. Do not repair live links
-- implicitly: validation must stop the upgrade on an invalid active attachment.
update rounds r set asset_id=null
where r.status='DELETED' and r.asset_id is not null
  and not exists (select from media_assets m where m.owner_id=r.owner_id and m.id=r.asset_id);

-- Also serves the existing per-owner erasure cursor.
create unique index media_assets_owner_id on media_assets(owner_id,id);
drop index media_assets_erasure_batch;
alter table rounds add constraint rounds_owned_photo
    foreign key (owner_id,asset_id) references media_assets(owner_id,id) on delete set null (asset_id);
alter table accounts add constraint accounts_owned_avatar
    foreign key (id,avatar_id) references media_assets(owner_id,id) on delete set null (avatar_id);

create index rounds_owner_date_page on rounds(owner_id,created_at desc,id desc);
drop index ix_rounds_owner_created;

-- The appeal window also covers overturned reviews. The visibility index excludes them.
create index moderation_removed_target on moderation_reviews(target_id) where state='REMOVED';
create index moderation_removed_asset on moderation_reviews(review_asset)
    where state='REMOVED' and review_asset is not null;
