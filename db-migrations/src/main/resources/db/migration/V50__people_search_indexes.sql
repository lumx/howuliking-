-- The database owner provisions pg_trgm on sites where Flyway owns only the application schema.
create extension if not exists pg_trgm;

create index accounts_active_username_trgm
    on accounts using gin (lower(username) gin_trgm_ops)
    where deleted_at is null and suspended_at is null;

create index accounts_active_display_name_trgm
    on accounts using gin (lower(display_name) gin_trgm_ops)
    where deleted_at is null and suspended_at is null;
