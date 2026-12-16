alter table media_assets drop constraint media_assets_kind_check,
    add constraint media_assets_kind_check check (kind in ('LEGACY','ROUND','AVATAR','TEMPLATE_COVER'));
alter table media_uploads drop constraint media_uploads_kind_check,
    add constraint media_uploads_kind_check check (kind in ('ROUND','AVATAR','TEMPLATE_COVER'));

alter table templates add column cover_id uuid,
    add constraint template_cover_owner foreign key (owner_id,cover_id)
        references media_assets(owner_id,id) on delete set null (cover_id),
    add constraint template_cover_creator check (cover_id is null or (owner_id is not null and not borrowed));
create index templates_cover on templates(cover_id) where cover_id is not null;

-- Expand the original view's t.* with the new trailing column.
create or replace view moderation_visible_templates as
select t.* from templates t where not exists(select from moderation_holds h where
    h.surface='TEMPLATE' and h.target_id=t.id and h.revision=t.edit_revision);
