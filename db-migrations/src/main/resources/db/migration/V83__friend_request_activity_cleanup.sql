-- Activity has polymorphic targets. Cover block, erasure and older API writers
-- in the same transaction, including bulk deletion of a pair's history.
create function remove_friend_request_activity() returns trigger
language plpgsql set search_path from current as $$
begin
    delete from activity_items a using removed_requests r
    where a.entity_id = r.id and a.kind in ('FRIEND_REQUEST', 'FRIEND_ACCEPTED');
    return null;
end
$$;

create trigger friend_request_activity_cleanup after delete on friend_requests
    referencing old table as removed_requests
    for each statement execute function remove_friend_request_activity();

delete from activity_items a
where a.kind in ('FRIEND_REQUEST', 'FRIEND_ACCEPTED')
  and not exists (select from friend_requests r where r.id = a.entity_id);
