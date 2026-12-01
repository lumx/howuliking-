-- Cover the repeated-report probe with ordinary reports that have a reporter.
create index reports_repeated_target
    on reports(target_type, target_id, created_at) include (reporter_id)
    where observation_key is null and reporter_id is not null;
drop index reports_target_reporter;

-- Keep the full unique arbiters while older API versions can still write.
create unique index reports_submission_nonnull
    on reports(reporter_id, submission_key)
    where reporter_id is not null and submission_key is not null;

create unique index reports_observation_nonnull
    on reports(observation_key)
    where observation_key is not null;
