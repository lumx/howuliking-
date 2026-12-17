-- Run with psql -X -q -v ON_ERROR_STOP=1 on the application primary.
-- Only catalog metadata and cumulative counters leave the database.
begin read only;
set local search_path = pg_catalog;
set local statement_timeout = '5s';
set local lock_timeout = '500ms';
set local timezone = 'UTC';
set local stats_fetch_consistency = 'snapshot';
copy (
    select statement_timestamp() as captured_at, md5(system_identifier::text) as cluster_id,
           pg_postmaster_start_time() as started_at, d.datname, d.datid, d.stats_reset,
           (select max(version::integer) from howuliking.flyway_schema_history
            where success and version ~ '^[0-9]+$') as migration,
           s.relname as table_name, s.indexrelname as index_name, s.indexrelid,
           pg_relation_filenode(s.indexrelid) as filenode, i.indisunique, i.indisvalid,
           pg_relation_size(s.indexrelid) as size_bytes, s.idx_scan, s.last_idx_scan,
           t.n_dead_tup, t.last_autovacuum, t.last_autoanalyze
    from pg_stat_user_indexes s
    join pg_index i on i.indexrelid = s.indexrelid
    join pg_stat_user_tables t on t.relid = s.relid
    cross join pg_control_system()
    cross join pg_stat_database d
    where d.datname = current_database() and s.schemaname = 'howuliking'
      and not pg_is_in_recovery()
    order by s.relname, s.indexrelname
) to stdout with (format csv, header);
rollback;
