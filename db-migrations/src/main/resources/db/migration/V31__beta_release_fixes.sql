-- Earlier rows have no reliable record of the collection switch. Exclude them from measurement.
alter table rounds add column collection_enabled boolean not null default false;
alter table ballots add column collection_enabled boolean not null default false;

create or replace view measured_rounds as
select r.id,r.owner_id,r.created_at,r.closes_at,r.status,c.audience_id
from rounds r join measured_accounts c on c.account_id=r.owner_id and r.created_at>=c.changed_at
where r.collection_enabled and r.status<>'DELETED';

create or replace view measured_ballots as
select b.id,b.voter_id,b.round_id,b.submitted_at,c.audience_id from ballots b
join measured_accounts c on c.account_id=b.voter_id and b.submitted_at>=c.changed_at
where b.collection_enabled;

alter table templates add column create_key text, add column create_fingerprint text,
    add unique(owner_id,create_key);
create index friendships_by_friend on friendships(friend_id);
create index blocks_by_blocked on blocks(blocked_id);
create index group_members_by_user on friend_group_members(user_id);
create index friend_links_by_creator on friend_links(creator_id);
create index friend_links_by_acceptor on friend_links(accepted_by) where accepted_by is not null;

-- One pending reconciliation per visitor. A concurrent change replaces the revision so an older
-- exporter cannot acknowledge it. Retired visitor IDs stay queued until the destination erases them.
create table product_export_pending (
    audience_id uuid primary key,
    revision uuid not null default gen_random_uuid(),
    queued_at timestamptz not null default clock_timestamp()
);
create index product_export_pending_order on product_export_pending(queued_at);
create function queue_product_export(visitor uuid) returns void language sql set search_path from current as $$
    insert into product_export_pending(audience_id) select visitor where visitor is not null
    on conflict(audience_id) do update set revision=excluded.revision;
$$;
create function queue_product_change() returns trigger language plpgsql set search_path from current as $$
declare
    actor uuid;
    visitor uuid;
begin
    if tg_table_name='product_consent' then
        if tg_op<>'INSERT' and old.enabled then perform queue_product_export(old.audience_id); end if;
        if tg_op<>'DELETE' and new.enabled then perform queue_product_export(new.audience_id); end if;
        return null;
    elsif tg_table_name='product_push_receipts' then
        perform queue_product_export(coalesce(new.audience_id,old.audience_id));
        return null;
    elsif tg_table_name='rounds' then
        if not coalesce(new.collection_enabled,old.collection_enabled) then return null; end if;
        actor := coalesce(new.owner_id,old.owner_id);
    elsif tg_table_name='ballots' then
        if not coalesce(new.collection_enabled,old.collection_enabled) then return null; end if;
        actor := coalesce(new.voter_id,old.voter_id);
    elsif tg_table_name='product_events' then
        actor := coalesce(new.account_id,old.account_id);
    else
        actor := coalesce(new.id,old.id);
    end if;
    select audience_id into visitor from product_consent where account_id=actor and enabled;
    perform queue_product_export(visitor);
    return null;
end $$;
create trigger product_consent_export after insert or update or delete on product_consent for each row execute function queue_product_change();
create trigger product_events_export after insert or update or delete on product_events for each row execute function queue_product_change();
create trigger product_receipts_export after insert or update or delete on product_push_receipts for each row execute function queue_product_change();
create trigger product_rounds_export after insert or update of status or delete on rounds for each row execute function queue_product_change();
create trigger product_ballots_export after insert or delete on ballots for each row execute function queue_product_change();
create trigger product_accounts_export after update of suspended_at,deleted_at on accounts for each row execute function queue_product_change();
