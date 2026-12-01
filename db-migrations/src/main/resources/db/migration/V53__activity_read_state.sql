-- Initialize existing items as read with PostgreSQL's metadata-only constant default.
-- New Activity items start unread once the default is removed.
alter table activity_items add column read_at timestamptz default now();
alter table activity_items alter column read_at drop default;
create index activity_items_unread on activity_items(user_id) where read_at is null;

create or replace view visible_activity as
select a.id, a.user_id, a.kind, a.entity_id, a.created_at, coalesce(r.title, friend.display_name) as label,
    case a.kind
        when 'FRIEND_REQUEST' then f.status = 'PENDING'
        when 'ROUND_INVITE' then rr.status = 'INVITED' and r.status = 'OPEN'
            and r.closes_at > now() and b.id is null
        else false
    end as pending, r.asset_id as round_asset_id, host.display_name as round_host_name, b.submitted_at, a.read_at
from activity_items a
join accounts viewer on viewer.id = a.user_id and viewer.deleted_at is null and viewer.suspended_at is null
left join friend_requests f on f.id = a.entity_id and a.kind in ('FRIEND_REQUEST', 'FRIEND_ACCEPTED')
left join accounts friend on friend.id = case when a.kind = 'FRIEND_REQUEST' then f.sender_id else f.recipient_id end
    and friend.deleted_at is null and friend.suspended_at is null
left join rounds r on r.id = a.entity_id and a.kind in ('ROUND_INVITE', 'FIRST_BALLOT', 'ROUND_CLOSED')
left join accounts host on host.id = r.owner_id and host.deleted_at is null and host.suspended_at is null
left join round_recipients rr on rr.round_id = r.id and rr.user_id = a.user_id
left join ballots b on b.round_id = r.id and b.voter_id = a.user_id
where (a.kind not in ('FRIEND_REQUEST', 'FRIEND_ACCEPTED') or (
    friend.id is not null and not exists (
        select 1 from blocks z where (z.blocker_id = a.user_id and z.blocked_id = friend.id)
            or (z.blocked_id = a.user_id and z.blocker_id = friend.id)
    )
))
and (a.kind not in ('ROUND_INVITE', 'FIRST_BALLOT', 'ROUND_CLOSED') or (
    host.id is not null and r.status <> 'DELETED' and (r.owner_id = a.user_id or (
        rr.status = 'INVITED' and not exists (
            select 1 from blocks z where (z.blocker_id = a.user_id and z.blocked_id = r.owner_id)
                or (z.blocked_id = a.user_id and z.blocker_id = r.owner_id)
        )
    ))
));
