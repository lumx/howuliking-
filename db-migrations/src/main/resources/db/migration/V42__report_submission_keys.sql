alter table reports add column submission_key uuid;
create unique index reports_submission on reports (reporter_id, submission_key);
