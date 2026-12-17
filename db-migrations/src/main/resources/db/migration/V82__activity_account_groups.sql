-- Restored or stale activity rows must obey the same group boundary as direct reads.
-- Both the API and the sender check this view on the primary.
create or replace view visible_activity as
select a.id, a.user_id, a.kind, a.entity_id, a.created_at, coalesce(r.title, friend.display_name) as label,
    case
        when a.kind = 'FRIEND_REQUEST' then f.status = 'PENDING'
        when a.kind in ('ROUND_INVITE', 'ROUND_REMINDER') then rr.status = 'INVITED' and r.status = 'OPEN'
            and r.closes_at > now() and b.id is null
        else false
    end as pending, r.asset_id as round_asset_id, host.display_name as round_host_name, b.submitted_at, a.read_at
from activity_items a
join accounts viewer on viewer.id = a.user_id and viewer.deleted_at is null and viewer.suspended_at is null
-- A null key avoids probing the request index for each round notification.
left join friend_requests f on f.id = case when a.kind in ('FRIEND_REQUEST', 'FRIEND_ACCEPTED') then a.entity_id end
left join accounts friend on friend.id = case when a.kind = 'FRIEND_REQUEST' then f.sender_id else f.recipient_id end
    and friend.deleted_at is null and friend.suspended_at is null
left join rounds r on r.id = a.entity_id and a.kind in ('ROUND_INVITE', 'FIRST_BALLOT', 'ALL_VOTES_IN', 'ROUND_CLOSED', 'ROUND_APPROVED', 'ROUND_SENT', 'ROUND_REMINDER')
left join accounts host on host.id = r.owner_id and host.deleted_at is null and host.suspended_at is null
left join round_recipients rr on rr.round_id = r.id and rr.user_id = a.user_id
left join ballots b on b.round_id = r.id and b.voter_id = a.user_id
where (a.kind not in ('FRIEND_REQUEST', 'FRIEND_ACCEPTED') or (
    friend.id is not null and viewer.store_review_group is not distinct from friend.store_review_group
    and not exists (
        select 1 from blocks z where (z.blocker_id = a.user_id and z.blocked_id = friend.id)
            or (z.blocked_id = a.user_id and z.blocker_id = friend.id)
    )
))
and (a.kind <> 'ROUND_REMINDER' or (r.owner_id <> a.user_id and r.status = 'OPEN'
    and r.closes_at > now() and b.id is null))
and (a.kind not in ('ROUND_INVITE', 'FIRST_BALLOT', 'ALL_VOTES_IN', 'ROUND_CLOSED', 'ROUND_APPROVED', 'ROUND_SENT', 'ROUND_REMINDER') or (
    host.id is not null and viewer.store_review_group is not distinct from host.store_review_group
    -- Separate predicates let PostgreSQL hash the two hold sets once per feed page.
    and not exists (select from moderation_holds h where h.surface='ROUND' and h.target_id=r.id)
    and not exists (select from moderation_holds h where h.surface='PHOTO' and h.target_id=r.asset_id)
    and r.status <> 'DELETED' and (r.owner_id = a.user_id or (
        a.kind not in ('ALL_VOTES_IN', 'ROUND_APPROVED', 'ROUND_SENT') and rr.status = 'INVITED' and not exists (
            select 1 from blocks z where (z.blocker_id = a.user_id and z.blocked_id = r.owner_id)
                or (z.blocked_id = a.user_id and z.blocker_id = r.owner_id)
        )
    ))
))
and (a.kind <> 'DATA_EXPORT_READY' or exists (
    select 1 from data_exports e where e.id = a.entity_id and e.account_id = a.user_id
        and e.state = 'READY' and e.expires_at > now()
));
