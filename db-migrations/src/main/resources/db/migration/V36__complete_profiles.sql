-- Accounts exist before onboarding. Only complete profiles can supply Person and Profile responses.
create view complete_profiles as
select id, username, display_name, avatar_id, accepted_terms_version, suspended_at
from accounts
where deleted_at is null
  and username collate "C" ~ '^[a-zA-Z0-9_]{3,24}$'
  and nullif(btrim(display_name), '') is not null;

-- A host retains submitted ballots when a voter is suspended. New interactions require active accounts.
create view active_profiles as
select id, username, display_name, avatar_id, accepted_terms_version
from complete_profiles where suspended_at is null;
