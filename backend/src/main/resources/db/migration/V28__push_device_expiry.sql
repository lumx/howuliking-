-- Give existing bindings one provider session lifetime to reconcile after upgrade.
alter table push_devices add column expires_at timestamptz not null default (now() + interval '30 days');
create index push_devices_expiry on push_devices(expires_at);

create or replace function push_device_rebound() returns trigger language plpgsql as $$
begin
    if new.user_id <> old.user_id or new.session_id is distinct from old.session_id
            or (old.expires_at <= now() and new.expires_at > now()) then
        new.registered_xid := pg_current_xact_id();
        delete from push_deliveries where device_id = old.id;
    end if;
    return new;
end $$;
