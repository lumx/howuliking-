\set ON_ERROR_STOP on
-- Run with psql on the migrated application primary. Set the login password privately.
BEGIN;
SELECT pg_advisory_xact_lock(6432, 13015);
DO $role$
BEGIN
    IF pg_is_in_recovery() OR to_regclass('howuliking.push_subscription_versions') IS NOT NULL OR
       to_regclass('howuliking.template_interactions') IS NULL THEN
        RAISE EXCEPTION 'Select the V91 or later application primary';
    END IF;
    IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'howuliking_subscriptions') THEN
        CREATE ROLE howuliking_subscriptions LOGIN;
        COMMENT ON ROLE howuliking_subscriptions IS 'howuliking subscription cache worker';
    ELSIF (SELECT shobj_description(oid, 'pg_authid') FROM pg_roles WHERE rolname = 'howuliking_subscriptions')
        IS DISTINCT FROM 'howuliking subscription cache worker' THEN
        RAISE EXCEPTION 'Existing login belongs to a different deployment';
    END IF;
END $role$;
GRANT CONNECT ON DATABASE :"DBNAME" TO howuliking_subscriptions;
GRANT USAGE ON SCHEMA howuliking TO howuliking_subscriptions;
SET LOCAL search_path = howuliking;
-- Remove the old cache reader grants when upgrading an existing login.
REVOKE SELECT (id, deleted_at, suspended_at) ON accounts FROM howuliking_subscriptions;
REVOKE SELECT (user_id, friend_activity, round_invites, round_updates) ON notification_preferences FROM howuliking_subscriptions;
REVOKE SELECT (id, user_id) ON push_devices FROM howuliking_subscriptions;
GRANT SELECT (expires_at) ON push_devices TO howuliking_subscriptions;
-- The common readiness probe resolves these columns on the writable primary.
GRANT SELECT (origin_trace_id, origin_span_id) ON push_deliveries, notification_intents TO howuliking_subscriptions;
ALTER ROLE howuliking_subscriptions IN DATABASE :"DBNAME" SET idle_in_transaction_session_timeout = '60s';
COMMIT;
