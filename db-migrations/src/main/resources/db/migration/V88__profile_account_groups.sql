-- Append the internal scope to both projections so directory joins can compare it
-- without running two more account lookups per candidate. Keep V36 eligibility.
-- Accounts exist before onboarding. Only complete profiles can supply Person and Profile responses.
create or replace view complete_profiles as
select id, username, display_name, avatar_id, accepted_terms_version, suspended_at, store_review_group
from accounts
where deleted_at is null
  and username collate "C" ~ '^[a-zA-Z0-9_]{3,24}$'
  and nullif(btrim(display_name), '') is not null;

-- A host retains submitted ballots when a voter is suspended. New interactions require active accounts.
create or replace view active_profiles as
select id, username, display_name, avatar_id, accepted_terms_version, store_review_group
from complete_profiles where suspended_at is null;
