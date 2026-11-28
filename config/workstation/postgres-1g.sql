-- Run with psql -X on the dedicated PostgreSQL 17 primary. Supply api_role,
-- api_db, identity_role and identity_db with -v. Both databases share this pod.
\set ON_ERROR_STOP on
SELECT current_setting('server_version_num')::integer / 10000 = 17
   AND NOT pg_is_in_recovery()
   AND btrim(pg_read_file('/sys/fs/cgroup/memory.max', 0, 64), E' \t\n') = '1073741824'
   AND current_setting('fsync') = 'on'
   AND current_setting('full_page_writes') = 'on'
   AND current_setting('synchronous_commit') = 'on'
   AND NOT EXISTS (SELECT FROM pg_file_settings WHERE error IS NOT NULL)
   AND NOT EXISTS (SELECT FROM pg_settings WHERE source = 'command line'
                   AND name IN ('effective_cache_size', 'autovacuum_work_mem',
                                'wal_compression', 'track_wal_io_timing'))
   AND EXISTS (SELECT FROM pg_settings WHERE name = 'wal_compression' AND 'lz4' = ANY(enumvals))
   AND EXISTS (SELECT FROM pg_roles WHERE rolname = :'api_role' AND rolcanlogin AND NOT rolsuper)
   AND EXISTS (SELECT FROM pg_roles WHERE rolname = :'identity_role' AND rolcanlogin AND NOT rolsuper)
   AND EXISTS (SELECT FROM pg_database WHERE datname = :'api_db')
   AND EXISTS (SELECT FROM pg_database WHERE datname = :'identity_db')
   AND :'api_role' <> :'identity_role' AND :'api_db' <> :'identity_db' AS profile_matches \gset
\if :profile_matches
\else
  DO $$ BEGIN
    RAISE EXCEPTION 'Select the 1 GiB cgroup-v2 PostgreSQL 17 primary with its API and identity logins';
  END $$;
\endif

-- Leave headroom for private query memory, maintenance, and the OS file cache.
ALTER SYSTEM SET effective_cache_size = '512MB';
ALTER SYSTEM SET autovacuum_work_mem = '32MB';
ALTER SYSTEM SET wal_compression = 'lz4';
ALTER SYSTEM SET track_wal_io_timing = 'on';
SELECT pg_reload_conf();

-- These limits take effect on the next upstream login. Active queries,
-- including Kratos migrations, can run longer than the idle timeout.
BEGIN;
ALTER ROLE :"api_role" IN DATABASE :"api_db" SET idle_in_transaction_session_timeout = '60s';
ALTER ROLE :"identity_role" IN DATABASE :"identity_db" SET idle_in_transaction_session_timeout = '60s';
COMMIT;
