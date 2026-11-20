-- Previous sends have no recorded count and their keys still prevent duplicate sends.
alter table round_invite_sends add column added_count integer check (added_count >= 0);
