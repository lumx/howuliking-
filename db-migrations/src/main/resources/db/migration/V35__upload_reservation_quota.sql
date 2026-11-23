alter table media_uploads add column reserved_at timestamptz;
-- V23 gave each reservation a fixed 15-minute transfer window.
update media_uploads set reserved_at=upload_until - interval '15 minutes';
alter table media_uploads alter column reserved_at set default clock_timestamp(),
    alter column reserved_at set not null;
create index media_uploads_owner_reserved on media_uploads(owner_id,reserved_at desc);

create function enforce_upload_reservation_limit() returns trigger language plpgsql set search_path from current as $$
declare
    next_available timestamptz;
    retry_seconds integer;
begin
    -- AFTER INSERT runs only for the winner of ON CONFLICT. Rollback undoes the reservation and its charge.
    perform pg_advisory_xact_lock(hashtextextended('upload-reservation:' || new.owner_id::text,0));
    select reserved_at + interval '1 minute' into next_available from media_uploads
        where owner_id=new.owner_id and id<>new.id order by reserved_at desc offset 9 limit 1;
    retry_seconds := ceil(extract(epoch from next_available - clock_timestamp()));
    if retry_seconds > 0 then
        raise check_violation using constraint='media_upload_minute_limit', message='Upload reservation limit reached',
            detail=retry_seconds::text;
    end if;
    return null;
end $$;
create trigger media_upload_reservation_limit after insert on media_uploads
    for each row execute function enforce_upload_reservation_limit();
