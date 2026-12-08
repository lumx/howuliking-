alter table reports add column category text check (
    category in ('SAFETY_THREAT', 'PHOTO_WITHOUT_PERMISSION', 'BULLYING_OR_APPEARANCE', 'OTHER')
);

create index reports_open_user_target on reports(target_type, target_id, created_at, id)
    where observation_key is null and resolved_at is null;
