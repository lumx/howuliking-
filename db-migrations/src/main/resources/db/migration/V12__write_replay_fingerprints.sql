alter table rounds add column publish_fingerprint char(64);

alter table friend_groups add column create_key varchar(100);
alter table friend_groups add column create_fingerprint char(64);
alter table friend_groups add constraint friend_groups_owner_create_key unique (owner_id, create_key);
