-- An event captures the registrations visible to the producer, without enumerating devices.
alter table push_devices add column registered_xid xid8;
alter table push_devices alter column registered_xid set default pg_current_xact_id();

create function push_device_rebound() returns trigger language plpgsql as $$
begin
    if new.user_id <> old.user_id or new.session_id is distinct from old.session_id then
        new.registered_xid := pg_current_xact_id();
        delete from push_deliveries where device_id = old.id;
    end if;
    return new;
end $$;
create trigger push_device_rebound before update on push_devices
    for each row execute function push_device_rebound();

create table notification_intents (
    activity_id uuid primary key references activity_items(id) on delete cascade,
    batch_id uuid not null,
    created_at timestamptz not null default clock_timestamp(),
    registrations pg_snapshot not null default pg_current_snapshot()
);
create index notification_intents_due on notification_intents(created_at, activity_id);
create index notification_intents_batch on notification_intents(batch_id);

-- A revision is compared on every cache read. Dirty rows also refresh Redis after a missed invalidation.
create table push_subscription_versions (
    user_id uuid primary key references accounts(id) on delete cascade,
    revision uuid not null default gen_random_uuid(),
    dirty boolean not null default true
);
insert into push_subscription_versions(user_id, dirty) select id, false from accounts;
create index push_subscription_dirty on push_subscription_versions(user_id) where dirty;

create function push_settings_changed() returns trigger language plpgsql as $$
declare
    prior_owner uuid;
    current_owner uuid;
begin
    if tg_op = 'UPDATE' and old is not distinct from new then return null; end if;
    if tg_op <> 'INSERT' then prior_owner := (to_jsonb(old)->>tg_argv[0])::uuid; end if;
    if tg_op <> 'DELETE' then current_owner := (to_jsonb(new)->>tg_argv[0])::uuid; end if;
    insert into push_subscription_versions(user_id)
        select id from accounts where id in (prior_owner, current_owner) order by id
        on conflict (user_id) do update set revision = excluded.revision, dirty = true;
    return null;
end $$;
create trigger account_push_settings after insert or update on accounts
    for each row execute function push_settings_changed('id');
create trigger device_push_settings after insert or update or delete on push_devices
    for each row execute function push_settings_changed('user_id');
create trigger preferences_push_settings after insert or update or delete on notification_preferences
    for each row execute function push_settings_changed('user_id');
create trigger diagnostics_push_settings after insert or update or delete on mobile_diagnostics_consent
    for each row execute function push_settings_changed('account_id');
