-- The rewrite starts empty. Never reinterpret an existing installation as a fresh database.
do $$
begin
    if current_schema() is distinct from 'howuliking_v2'
        or exists (select from accounts) or exists (select from rounds)
        or exists (select from templates where owner_id is not null) or exists (select from media_upload_buckets) then
        raise exception 'Refusing to retire legacy writers on a populated schema';
    end if;
end $$;

drop trigger account_push_settings on accounts;
drop trigger device_push_settings on push_devices;
drop trigger preferences_push_settings on notification_preferences;
drop trigger diagnostics_push_settings on mobile_diagnostics_consent;
drop function push_settings_changed();
drop table push_subscription_versions;
drop table media_upload_buckets;

alter table accounts drop column avatar_url;
alter table rounds drop column photo_key;
drop trigger fill_score_round on ballot_scores;
drop function fill_score_round();

-- V51's partial unique indexes remain the arbiters for all current writers.
drop index reports_submission;
alter table reports drop constraint reports_observation_key_key;
