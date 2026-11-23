-- Older installations bind their existing registration on the next authenticated refresh.
alter table push_devices add column session_id uuid;
