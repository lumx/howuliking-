-- Run on a V26+ logical restore before starting writers or senders.
-- psql -X -d RESTORED_DATABASE -v schema=howuliking -f scripts/restore-push-audience.sql
\set ON_ERROR_STOP on
begin;
set local search_path to :"schema", pg_catalog;
lock table notification_intents, push_devices, push_deliveries in share row exclusive mode nowait;

select exists(select 1 from information_schema.columns where table_schema = :'schema'
              and table_name = 'push_devices' and column_name = 'expires_at') as has_expiry \gset
\if :has_expiry
    delete from push_devices where expires_at <= now();
\endif

-- Both XID operands below came from the backup. Resolve that comparison
-- before any registration or event can acquire a transaction ID on this cluster.
select exists(select 1 from information_schema.columns where table_schema = :'schema'
              and table_name = 'notification_intents' and column_name = 'origin_trace_id') as trace_links \gset
\if :trace_links
    \set trace_columns ', origin_trace_id, origin_span_id'
    \set trace_values ', i.origin_trace_id, i.origin_span_id'
\else
    \set trace_columns ''
    \set trace_values ''
\endif
select exists(select 1 from information_schema.columns where table_schema = :'schema'
              and table_name = 'push_devices' and column_name = 'supports_round_delivery') as has_round_delivery \gset
\if :has_round_delivery
    \set round_delivery 'd.supports_round_delivery'
\else
    \set round_delivery 'false'
\endif
select exists(select 1 from information_schema.columns where table_schema = :'schema'
              and table_name = 'push_devices' and column_name = 'supports_moderation') as has_moderation \gset
\if :has_moderation
    \set moderation 'd.supports_moderation'
\else
    \set moderation 'false'
\endif
insert into push_deliveries(activity_id, device_id :trace_columns)
select i.activity_id, d.id :trace_values from notification_intents i
join activity_items a on a.id = i.activity_id
join accounts u on u.id = a.user_id and u.deleted_at is null and u.suspended_at is null
join push_devices d on d.user_id = a.user_id
left join notification_preferences n on n.user_id = a.user_id
where (d.registered_xid is null or pg_visible_in_snapshot(d.registered_xid, i.registrations))
  -- Match the sender's PushPolicy. It rechecks current visibility and round deadlines at dispatch.
  and a.created_at + case a.kind
      when 'ROUND_INVITE' then interval '7 days'
      when 'ROUND_SENT' then interval '30 minutes'
      else interval '24 hours' end > now()
  and (a.kind not in ('ROUND_SENT', 'ROUND_REMINDER') or :round_delivery)
  and (a.kind not in ('MODERATION_DECISION','MODERATION_APPEAL_RESULT') or :moderation)
  and case
      when a.kind in ('FRIEND_REQUEST','FRIEND_ACCEPTED') then coalesce(n.friend_activity, true)
      when a.kind in ('ROUND_INVITE','ROUND_REMINDER') then coalesce(n.round_invites, true)
      when a.kind in ('FIRST_BALLOT','ALL_VOTES_IN','ROUND_CLOSED','ROUND_SENT','MODERATION_DECISION','MODERATION_APPEAL_RESULT') then coalesce(n.round_updates, true)
      else false end
on conflict do nothing;
delete from notification_intents;

-- Every surviving registration now predates the first event on the restored cluster.
update push_devices set registered_xid = null where registered_xid is not null;
commit;
