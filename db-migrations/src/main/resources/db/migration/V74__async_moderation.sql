-- The committed row is the event. Redis only wakes a subscriber after commit.
create table moderation_reviews (
    id uuid primary key default gen_random_uuid(),
    owner_id uuid not null references accounts(id) on delete cascade,
    surface text not null check (surface in ('ROUND','TEMPLATE','PHOTO','AVATAR')),
    target_id uuid not null,
    revision bigint not null,
    rule_revision bigint not null,
    policy_version integer not null default 1,
    state text not null default 'QUEUED' check (state in
        ('QUEUED','PROCESSING','ALLOWED','OBSERVED','REMOVED','STALE','EXHAUSTED')),
    created_at timestamptz not null default now(),
    due_at timestamptz not null default now(),
    attempts integer not null default 0,
    lease uuid,
    evidence jsonb,
    reviewed_text jsonb,
    reason text,
    decided_at timestamptz,
    appeal_until timestamptz,
    appealed_at timestamptz,
    explanation varchar(1000),
    resolution text check (resolution in ('UPHELD','OVERTURNED')),
    resolution_note varchar(1000),
    resolved_at timestamptz,
    reviewer_id uuid references accounts(id) on delete set null,
    source_report uuid unique,
    review_asset uuid
);
create unique index moderation_automated_review on moderation_reviews(surface,target_id,revision,policy_version) where source_report is null;
create index moderation_reviews_due on moderation_reviews(due_at,id) where state in ('QUEUED','PROCESSING');
create index moderation_reviews_owner on moderation_reviews(owner_id,decided_at desc) where state='REMOVED';
create index moderation_reviews_holds on moderation_reviews(target_id,surface,revision)
    where state='REMOVED' and resolution is distinct from 'OVERTURNED';
create index moderation_reviews_appeals on moderation_reviews(appealed_at) where appealed_at is not null and resolution is null;
create table moderation_appeal_access (
    review_id uuid not null references moderation_reviews(id) on delete cascade,
    reviewer_id uuid references accounts(id) on delete set null,
    surface text not null,
    accessed_at timestamptz not null default now()
);
create index moderation_appeal_access_review on moderation_appeal_access(review_id);

create view moderation_holds as
select target_id,surface,revision from moderation_reviews
where state='REMOVED' and resolution is distinct from 'OVERTURNED';

create function moderation_round_visible(round_id uuid, asset uuid) returns boolean language sql stable as $$
    select not exists(select from moderation_holds where (surface='ROUND' and target_id=round_id)
        or (surface='PHOTO' and target_id=asset))
$$;
create function moderation_asset_visible(asset uuid) returns boolean language sql stable as $$
    select not exists(select from moderation_holds where surface in ('PHOTO','AVATAR') and target_id=asset)
$$;
create view moderation_visible_templates as
select t.* from templates t where not exists(select from moderation_holds h where
    h.surface='TEMPLATE' and h.target_id=t.id and h.revision=t.edit_revision);


-- A terminal automatic removal already has its own appeal case. Keep its exact
-- revision out of the legacy model-flags inbox, including after an overturn.
create view moderation_reviewable_flags as
select f.* from moderation_flagged_targets f where not exists (
    select from moderation_reviews v where v.state='REMOVED' and v.source_report is null and (
        (v.surface=f.target_type and v.target_id=f.target_id and
            (v.surface<>'TEMPLATE' or v.revision=(select edit_revision from templates where id=f.target_id)))
        or (f.target_type='ROUND' and v.surface='PHOTO' and v.target_id=(select asset_id from rounds where id=f.target_id))
    )
);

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
left join friend_requests f on f.id = a.entity_id and a.kind in ('FRIEND_REQUEST', 'FRIEND_ACCEPTED')
left join accounts friend on friend.id = case when a.kind = 'FRIEND_REQUEST' then f.sender_id else f.recipient_id end
    and friend.deleted_at is null and friend.suspended_at is null
left join rounds r on r.id = a.entity_id and a.kind in ('ROUND_INVITE', 'FIRST_BALLOT', 'ALL_VOTES_IN', 'ROUND_CLOSED', 'ROUND_SENT', 'ROUND_REMINDER')
left join accounts host on host.id = r.owner_id and host.deleted_at is null and host.suspended_at is null
left join round_recipients rr on rr.round_id = r.id and rr.user_id = a.user_id
left join ballots b on b.round_id = r.id and b.voter_id = a.user_id
where (a.kind not in ('FRIEND_REQUEST', 'FRIEND_ACCEPTED') or (
    friend.id is not null and not exists (
        select 1 from blocks z where (z.blocker_id = a.user_id and z.blocked_id = friend.id)
            or (z.blocked_id = a.user_id and z.blocker_id = friend.id)
    )
))
and (a.kind <> 'ROUND_REMINDER' or (r.owner_id <> a.user_id and r.status = 'OPEN'
    and r.closes_at > now() and b.id is null))
and (a.kind not in ('ROUND_INVITE', 'FIRST_BALLOT', 'ALL_VOTES_IN', 'ROUND_CLOSED', 'ROUND_SENT', 'ROUND_REMINDER') or (
    host.id is not null and not exists(select from moderation_holds h where
        (h.surface='ROUND' and h.target_id=r.id) or (h.surface='PHOTO' and h.target_id=r.asset_id)) and r.status <> 'DELETED' and (r.owner_id = a.user_id or (
        a.kind not in ('ALL_VOTES_IN', 'ROUND_SENT') and rr.status = 'INVITED' and not exists (
            select 1 from blocks z where (z.blocker_id = a.user_id and z.blocked_id = r.owner_id)
                or (z.blocked_id = a.user_id and z.blocker_id = r.owner_id)
        )
    ))
))
and (a.kind <> 'DATA_EXPORT_READY' or exists (
    select 1 from data_exports e where e.id = a.entity_id and e.account_id = a.user_id
        and e.state = 'READY' and e.expires_at > now()
));
