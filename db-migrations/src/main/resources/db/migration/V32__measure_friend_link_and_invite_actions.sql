-- Historical acceptances and invitations have no record of the collection setting.
alter table friend_links add column collection_enabled boolean not null default false;
alter table round_recipients add column collection_enabled boolean not null default false;

create view measured_friend_links as
select l.accepted_by, l.creator_id, l.accepted_at, l.token_hash
from friend_links l join measured_accounts c on c.account_id=l.accepted_by
where l.collection_enabled and l.accepted_at>=c.changed_at;
