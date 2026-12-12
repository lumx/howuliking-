\set ON_ERROR_STOP on
-- Run with psql on the migrated application primary. Set the login password privately.
BEGIN;
SELECT pg_advisory_xact_lock(6432, 13074);
DO $role$
BEGIN
    IF pg_is_in_recovery() OR to_regclass('howuliking.moderation_reviews') IS NULL THEN
        RAISE EXCEPTION 'Select the migrated application primary';
    END IF;
    IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'howuliking_moderation') THEN
        CREATE ROLE howuliking_moderation LOGIN;
        COMMENT ON ROLE howuliking_moderation IS 'howuliking moderation worker';
    ELSIF (SELECT shobj_description(oid, 'pg_authid') FROM pg_roles WHERE rolname = 'howuliking_moderation')
        IS DISTINCT FROM 'howuliking moderation worker' THEN
        RAISE EXCEPTION 'Existing login belongs to a different deployment';
    END IF;
END $role$;
GRANT CONNECT ON DATABASE :"DBNAME" TO howuliking_moderation;
GRANT USAGE ON SCHEMA howuliking TO howuliking_moderation;
SET LOCAL search_path = howuliking;
GRANT SELECT ON moderation_reviews, moderation_text_rule_revisions, moderation_text_rule_starters,
    round_questions, template_questions TO howuliking_moderation;
GRANT SELECT, UPDATE (text_moderation_result, text_moderation_at) ON rounds, templates TO howuliking_moderation;
GRANT SELECT, UPDATE (moderation_result, moderation_due_at) ON media_assets TO howuliking_moderation;
GRANT INSERT (owner_id,surface,target_id,revision,rule_revision),
    UPDATE (state,lease,hold_for_review,attempts,due_at,reason,evidence,reviewed_text,decided_at,appeal_until)
    ON moderation_reviews TO howuliking_moderation;
GRANT INSERT (user_id,kind,entity_id) ON activity_items TO howuliking_moderation;
GRANT SELECT (id, deleted_at) ON accounts TO howuliking_moderation;
GRANT SELECT (user_id, friend_activity, round_invites, round_updates) ON notification_preferences TO howuliking_moderation;
GRANT SELECT (id, user_id) ON activity_items TO howuliking_moderation;
GRANT INSERT (activity_id, batch_id, origin_trace_id, origin_span_id) ON notification_intents TO howuliking_moderation;
GRANT SELECT ON moderation_holds TO howuliking_moderation;
ALTER ROLE howuliking_moderation IN DATABASE :"DBNAME" SET idle_in_transaction_session_timeout = '60s';
COMMIT;
