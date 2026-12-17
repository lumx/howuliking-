-- The synthetic runner resets statement statistics before each phase.
-- Never fetch SQL text. WAL includes row locks and other work beyond application writes.
select queryid, calls, rows, round(total_exec_time::numeric, 1) as total_ms,
       round(mean_exec_time::numeric, 3) as mean_ms, round(max_exec_time::numeric, 3) as max_ms,
       shared_blks_hit, shared_blks_read, shared_blks_dirtied,
       round(shared_blk_read_time::numeric, 1) as read_ms,
       temp_blks_read, temp_blks_written, wal_records, wal_bytes
from pg_stat_statements(false)
where dbid = (select oid from pg_database where datname = current_database())
order by total_exec_time desc, queryid
limit 15;
