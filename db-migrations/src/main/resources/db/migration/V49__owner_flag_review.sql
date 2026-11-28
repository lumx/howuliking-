-- An owner deliberately opens each case. User reports continue to have no observation key.
alter table reports add column observation_key uuid unique;

create view moderation_flagged_targets as
with current_targets(target_type,target_id,asset_id,text_at,observed_at,result) as (
    select 'ROUND'::text, r.id, a.id, r.text_moderation_at,
        greatest(r.text_moderation_at, a.created_at),
        jsonb_strip_nulls(jsonb_build_object('text', r.text_moderation_result, 'photo', a.moderation_result))
    from rounds r join accounts owner on owner.id=r.owner_id
    left join media_assets a on a.id=r.asset_id and a.owner_id=r.owner_id and a.kind='ROUND' and a.ready
    where r.status in ('OPEN','CLOSED') and owner.deleted_at is null and owner.suspended_at is null
        and (r.text_moderation_flagged or a.moderation_flagged)
    union all
    select 'TEMPLATE', t.id, null::uuid, t.text_moderation_at, t.text_moderation_at,
        jsonb_build_object('text',t.text_moderation_result)
    from templates t join accounts owner on owner.id=t.owner_id
    where t.text_moderation_flagged and t.visibility='PUBLIC' and not t.moderation_removed
      and t.public_token is not null and owner.deleted_at is null and owner.suspended_at is null
    union all
    select 'AVATAR', a.id, a.id, null::timestamptz, a.created_at,
        jsonb_build_object('photo', a.moderation_result)
    from accounts owner join media_assets a on a.id=owner.avatar_id and a.owner_id=owner.id
    where a.moderation_flagged and a.kind='AVATAR' and a.ready
        and owner.deleted_at is null and owner.suspended_at is null
)
select md5(concat_ws('/', target_type, target_id::text, asset_id::text, extract(epoch from text_at)::text, result::text))::uuid as id,
       target_type, target_id, observed_at, result
from current_targets
where observed_at > now() - interval '90 days';
