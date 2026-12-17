-- Apply as the schema owner to a separate disposable database with three pre-created roles.
-- The local privacy executors run with the API. No analytics export or old subscription worker.
begin;
set local search_path = howuliking_v2;
do $$
begin
    if current_schema() is distinct from 'howuliking_v2' or current_database()='howuliking_live'
        or to_regnamespace('howuliking') is not null or to_regclass('template_interactions') is null then
        raise exception 'Expected an isolated migrated rewrite database';
    end if;
end $$;
grant usage on schema howuliking_v2 to rewrite_api, rewrite_sender, rewrite_moderation;
revoke all on all tables in schema howuliking_v2 from rewrite_api, rewrite_sender, rewrite_moderation;
GRANT SELECT, INSERT, UPDATE ON TABLE
    account_action_budgets, account_deletions, accounts, activity_items, api_session_revocations,
    ballot_scores, ballots, blocks, creator_warnings, data_export_download_tokens, data_export_objects,
    data_exports, friend_group_members, friend_groups, friend_links, friend_requests, friendships,
    gdpr_support_cases, media_assets, media_upload_attempts, media_uploads, mobile_diagnostics_batches,
    mobile_diagnostics_consent, moderation_appeal_access, moderation_enforcement_decisions,
    moderation_reviews, moderation_text_rule_revisions, notification_preferences, photo_shadow_decisions,
    product_consent, product_events, product_export_pending, product_push_receipts, push_devices,
    report_review_access, reports, review_batches, review_events, round_invite_sends, round_questions,
    round_recipients, round_summaries, round_summary_work, rounds, template_interactions,
    template_shadow_decisions, template_stat_buckets, template_tag_memberships, template_use_contributions,
    templates
    TO rewrite_api;
GRANT SELECT, INSERT ON TABLE
    gdpr_case_amendments, notification_intents, template_copy_replays
    TO rewrite_api;
GRANT SELECT, UPDATE ON TABLE
    approved_photo_sweep, data_export_build_slot, template_ranking_refresh
    TO rewrite_api;
-- Include the cleanup performed by invoker-rights triggers and functions.
GRANT DELETE ON TABLE
    account_action_budgets, activity_items, api_session_revocations, ballots, blocks, creator_warnings,
    data_export_download_tokens, data_export_objects, data_exports, friend_group_members, friend_groups,
    friend_links, friend_requests, friendships, gdpr_support_cases, media_assets, media_upload_attempts,
    media_uploads, mobile_diagnostics_batches, mobile_diagnostics_consent, moderation_appeal_access,
    moderation_reviews, notification_preferences, product_consent, product_events, product_export_pending,
    product_push_receipts, push_deliveries, push_devices, reports, review_batches, round_recipients,
    round_summary_work, rounds, template_interactions, template_stat_buckets, template_tag_memberships,
    template_use_contributions, templates
    TO rewrite_api;

GRANT SELECT ON TABLE
    moderation_text_rule_starters, push_deliveries, template_questions,
    template_tags, active_profiles, complete_profiles, measured_accounts,
    measured_ballots, measured_friend_links, measured_rounds, moderation_flagged_targets, moderation_holds,
    moderation_reviewable_flags, moderation_visible_templates, template_stat_deltas, visible_activity
    TO rewrite_api;
-- Public template reads acquire row locks through the filtered view.
GRANT UPDATE (id) ON moderation_visible_templates TO rewrite_api;
GRANT SELECT, MAINTAIN ON template_rankings TO rewrite_api;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA howuliking_v2 FROM rewrite_api;
GRANT USAGE ON SEQUENCE round_summary_work_id_seq,
    gdpr_case_amendments_id_seq TO rewrite_api;

GRANT SELECT (id, deleted_at, suspended_at) ON accounts TO rewrite_sender;
GRANT SELECT (id, closes_at) ON rounds TO rewrite_sender;
GRANT SELECT ON notification_preferences, activity_items, visible_activity TO rewrite_sender;
GRANT SELECT, INSERT, UPDATE, DELETE ON push_deliveries TO rewrite_sender;
GRANT SELECT, INSERT, UPDATE ON push_firebase_cooldowns TO rewrite_sender;
GRANT SELECT, UPDATE (activity_id), DELETE ON notification_intents TO rewrite_sender;
GRANT SELECT, UPDATE (id), DELETE ON push_devices TO rewrite_sender;

GRANT SELECT ON moderation_reviews, moderation_text_rule_revisions, moderation_text_rule_starters,
    round_questions, template_questions TO rewrite_moderation;
GRANT SELECT, UPDATE (text_moderation_result, text_moderation_at) ON rounds, templates TO rewrite_moderation;
GRANT SELECT, UPDATE (moderation_result, moderation_due_at) ON media_assets TO rewrite_moderation;
GRANT INSERT (owner_id,surface,target_id,revision,rule_revision),
    UPDATE (state,lease,hold_for_review,attempts,due_at,reason,evidence,reviewed_text,decided_at,appeal_until)
    ON moderation_reviews TO rewrite_moderation;
GRANT INSERT (user_id,kind,entity_id) ON activity_items TO rewrite_moderation;
GRANT SELECT (id, deleted_at) ON accounts TO rewrite_moderation;
GRANT SELECT (user_id, friend_activity, round_invites, round_updates) ON notification_preferences TO rewrite_moderation;
GRANT SELECT (id, user_id) ON activity_items TO rewrite_moderation;
GRANT INSERT (activity_id, batch_id, origin_trace_id, origin_span_id) ON notification_intents TO rewrite_moderation;
GRANT SELECT ON moderation_holds TO rewrite_moderation;
commit;
