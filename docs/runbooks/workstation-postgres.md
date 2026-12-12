# PostgreSQL on the invited workstation

The persistent API and Kratos databases share one PostgreSQL 17 primary outside the application Helm release. The pod requests 250m CPU and 512 MiB, with a 2 GiB memory limit as of 4 December 2026. Its retained 16 GiB claim uses the Fedora NVMe. Application Helm upgrades do not configure this database. The synthetic Helm primary and standby each have 4 GiB, 1 GiB shared buffers, a 3 GiB cache estimate, and LZ4 WAL compression. Use their existing sizing for replication exercises.

## Running configuration

| Setting | Invited beta | Reason |
| --- | --- | --- |
| `shared_buffers` / `effective_cache_size` | 256 MiB / 1 GiB | The planner cache estimate and shared buffers scale with the 2 GiB container limit. |
| `work_mem` / `hash_mem_multiplier` | 4 MiB / 2 | Sorts and hashes can allocate memory per operation and worker. Neither database had spilled to disk at the baseline snapshot. |
| `maintenance_work_mem` / `autovacuum_work_mem` | 64 MiB / 32 MiB | Three autovacuum workers can use a combined 96 MiB for their vacuum memory, down from 192 MiB. Manual index builds retain their previous budget. |
| `wal_compression` / `track_wal_io_timing` | LZ4 / on | Compress full-page images and expose WAL write and sync times. Ordinary data-file I/O timing was already on. |
| `checkpoint_timeout` / completion target / `max_wal_size` | 5 min / 0.9 / 1 GiB | The live snapshot recorded 189 timed and two requested checkpoints. The existing interval preserves the recovery policy. WAL size is a soft limit. |
| `fsync` / `full_page_writes` / `synchronous_commit` | on / on / on | Acknowledged commits retain local durability. |
| Idle in transaction | 60 s, scoped to the API login in its database and the identity login in its database | Applies after a new upstream login. It releases abandoned locks and snapshots. Active SQL and idle connections outside a transaction retain their existing behavior. |
| Native JSON support | `jsonb`, JSON path | Both were exercised on the running primary. PostgreSQL 17 includes them in core. |

Keep statement logging disabled on the live service. Inspect aggregate counters without selecting statement text. `pg_stat_statements` is preloaded on the live primary and on the synthetic primary and standby. The live installation has the extension in both databases. It collects top-level statements and excludes utility commands. For reports, return only aggregate calls, timing and block counters without statement text. The live primary had zero connected standbys and WAL archiving disabled at inspection. It depends on its separate backup and recovery process. Measure restore time and select a recovery point objective before configuring off-host archived WAL. [PostgreSQL WAL configuration](https://www.postgresql.org/docs/17/runtime-config-wal.html)

## Connection budget

One invited API pod has up to 16 Hikari connections, minimum idle zero, a 3 s checkout timeout and an 8 s JDBC socket timeout. PgDog runs in transaction mode with a shared pool of 16 upstream connections for the API runtime user, minimum one, a 3 s checkout timeout, primary preference and verified upstream TLS. Additional API pods share those 16 upstream slots. Each additional PgDog process or configured database user can add another pool. The notification service has six Hikari connections. Its dedicated Firebase and subscriptions-only logins each have six upstream slots and minimum idle zero. [PgDog pool sizing](https://docs.pgdog.dev/user_guides/connection_pool/)

Kratos connects directly to the identity database. The beta allows eight open connections and can retain all eight idle after a burst, using the Ory PostgreSQL DSN parameters `max_conns=8` and `max_idle_conns=8`. This avoids repeated connection setup when sign-in traffic arrives in bursts. The synthetic pod passed 128 authenticated session lookups at 16 concurrent callers with these limits. The nominal budget is 36 connections across API, both sender logins and identity. The deployment uses one sender login at a time. PostgreSQL allows 100 connections overall, including three reserved for superusers. Keep headroom for the direct Flyway migration, Kratos migrations, monitoring, backup and operator access. Increasing Hikari's minimum idle preopens client connections. Increasing PgDog's pool cap allows more server processes to compete for database memory. [Ory database configuration](https://www.ory.com/docs/oss/deployment)

Helm revision 25 and OpenBao KV version 6 restored these limits on 4 December 2026. PgDog reported 16 for `runtime` and six each for `howuliking_subscriptions` and `howuliking_sender`. One API pod and one sender pod passed rollout checks. The upstream limits come from `app-pgdog` in OpenBao. The `api.pool` and `sender.pool` Helm values set the application-side limits.

## Batched round summaries and read replicas

The candidate V58 migration adds a durable work table. A new accepted ballot, its scores, and one refresh item commit together on the primary. A retry of the same ballot reads its original vote. A receipt can contain totals from the previous refresh. The API polls every 200 ms by default and claims up to 16 rounds per transaction. It recomputes from committed ballots, coalesces queued work for each claimed round, and commits the tally, milestone outbox and queue drain together. Workers skip rounds held by another writer. A failed transaction leaves its queued work for another poll.

Blocking and account deletion still remove affected votes and refresh their summaries in the access-change transaction. Private authorization, ballot receipts, and private results use the primary. The cached totals are durable, and the same committed summaries replay to the standbys. Start replica routing with reads that have a defined staleness budget and can use replica snapshots safely. Check replay progress before expanding the routed endpoints. Use one writable primary and give each read replica its own connection and query budgets. [PostgreSQL hot standby](https://www.postgresql.org/docs/17/hot-standby.html)

After applying V58, run these aggregate checks on the primary. Track both queue depth and oldest work age. Track replica replay lag separately because it adds to the time before a replicated summary is visible.

```sql
select count(*) as queued_refreshes,
       coalesce(clock_timestamp() - min(queued_at), interval '0') as oldest_refresh_age
from howuliking.round_summary_work;

select application_name, state, sync_state,
       pg_wal_lsn_diff(pg_current_wal_lsn(), replay_lsn) as replay_bytes_behind
from pg_stat_replication;
```

V59 adds `refresh_round_summaries(uuid[])` for background workers that have already locked and claimed a group of rounds. It batches the update while keeping score lookups on the question index. Existing single-round refresh and canonical recount functions remain available for synchronous lifecycle changes and audit. Apply V59 before rolling out an API that calls the function. [Matched benchmark and plans](../archive/workstation-performance.md#matched-8-comparison)

On a standby, use `pg_is_in_recovery()` and `pg_last_wal_replay_lsn()` to verify the server role and replay position. Use bounded `EXPLAIN (ANALYZE, BUFFERS)` on read queries in a production-like disposable database. Apply migrations through the direct primary and verify that the runtime role can read, insert and delete the new queue rows and execute the summary functions. During an API rollback to inline summaries, pause new ballot admissions and let V58 workers drain the queue first. The old writer assumes its starting tally already includes earlier ballots.

## Apply and verify

The archived 1 GiB profile below applies to a dedicated cgroup-v2 PostgreSQL 17 primary of that size. The current live 2 GiB values are set in its StatefulSet. The readiness check runs `gosu postgres pg_isready -q -U postgres -d postgres` under the database operating-system account. It writes four settings to `postgresql.auto.conf` on the database PVC, reloads them, and records scoped role defaults in the catalog. The app migration role stays separate. Before changing an existing installation, retain the four existing `pg_file_settings` values, their source files, and the two scoped role settings for rollback. If a Kubernetes startup argument owns one of the four settings, change that manifest through the owning deployment instead.

From the repository or an unpacked workstation release, with a shell connected to the persistent cluster:

```sh
kubectl -n howuliking-beta-data exec -i sts/postgres -- \
  gosu postgres psql -X -d postgres \
    -v api_role=runtime -v api_db=howuliking \
    -v identity_role=identities -v identity_db=kratos \
  < config/workstation/postgres-1g.sql
```

Use the actual role and database pairs on a separately provisioned primary. Connect a fresh administrative session and run:

```sql
SELECT name, current_setting(name), source, pending_restart
FROM pg_settings
WHERE name IN ('shared_buffers', 'effective_cache_size', 'autovacuum_work_mem',
               'wal_compression', 'track_wal_io_timing',
               'fsync', 'full_page_writes', 'synchronous_commit')
ORDER BY name;

SELECT d.datname, r.rolname, option
FROM pg_db_role_setting s
JOIN pg_database d ON d.oid = s.setdatabase
JOIN pg_roles r ON r.oid = s.setrole
CROSS JOIN unnest(s.setconfig) option
WHERE split_part(option, '=', 1) = 'idle_in_transaction_session_timeout';

SELECT pg_postmaster_start_time(), pg_is_in_recovery(),
       count(*) FILTER (WHERE error IS NOT NULL) AS config_errors
FROM pg_file_settings;
```

Observe `pg_stat_wal` write and sync times, `pg_stat_checkpointer` requested checkpoints, `pg_stat_database` deadlocks and temp bytes, cgroup memory events, and connection checkout waits under representative load before increasing any pool. [PostgreSQL resource limits](https://www.postgresql.org/docs/17/runtime-config-resource.html) · [Planner cache estimates](https://www.postgresql.org/docs/17/runtime-config-query.html) · [Session timeouts](https://www.postgresql.org/docs/17/runtime-config-client.html)

On the recorded installation these four settings had no prior `ALTER SYSTEM` overrides and the scoped logins had no prior idle-transaction defaults. Its rollback is:

```sql
ALTER SYSTEM RESET effective_cache_size;
ALTER SYSTEM RESET autovacuum_work_mem;
ALTER SYSTEM RESET wal_compression;
ALTER SYSTEM RESET track_wal_io_timing;
SELECT pg_reload_conf();
ALTER ROLE runtime IN DATABASE howuliking RESET idle_in_transaction_session_timeout;
ALTER ROLE identities IN DATABASE kratos RESET idle_in_transaction_session_timeout;
```

For other installations restore each recorded override instead of resetting it. Repeat the fresh-session checks afterward.

## Workstation evidence, 28 November 2026

The isolated comparison used the deployed PostgreSQL 17.12 image, a 1 GiB memory limit and a two-CPU quota, no exposed network, durable writes, and disposable data. Each trial cloned the same fresh scale-six pgbench database (600,000 accounts), warmed it with 4,000 indexed read transactions, issued a checkpoint, then ran 16,000 default write transactions with eight clients, four client threads and random seed 31. The six trials alternated in baseline, tuned, tuned, baseline, baseline, tuned order. WAL bytes are the difference in insert LSN immediately before and after each write phase.

| Median of three trials per configuration | Before | After |
| --- | ---: | ---: |
| WAL bytes per 16,000 write transactions | 85,407,704 | 22,560,544 |
| Transactions/second | 2,633 | 2,664 |
| Mean transaction latency per trial | 3.038 ms | 3.003 ms |
| Failed transactions across three trials | 0 / 48,000 | 0 / 48,000 |

The profile reduced WAL volume by 73.6% in this post-checkpoint update workload. Throughput ranges overlapped (2,611–2,682 vs. 2,627–2,688 transactions/s). Product traffic, pool waiting, and model latency need their own measurements. A synthetic identity connection left idle inside a transaction was disconnected at the configured timeout. Fresh API and identity logins showed one minute and an administrative login showed zero. After the live reload the primary uptime was unchanged, all four values were active, configuration errors were zero, and the API, Kratos and PgDog deployments each had one ready replica.

## PostgreSQL index rollout

V51 replaces `reports_target_reporter` with a partial index for the repeated-report probe. The lookup still counts resolved reports from other reporters within the retention window. V51 also adds partial unique indexes for non-null report keys. Older API versions still use the full unique indexes to resolve `ON CONFLICT` during rollout and rollback.

After every writer has the predicate-qualified `ON CONFLICT` statements and the old-version rollback window ends, ship this cleanup in a separate forward Flyway migration. The two partial unique indexes remain in place.

```sql
DROP INDEX reports_submission;
ALTER TABLE reports DROP CONSTRAINT reports_observation_key_key;
```

To restore compatibility with an old writer after that cleanup, restore its full arbiters before starting that version.

```sql
CREATE UNIQUE INDEX reports_submission ON reports (reporter_id, submission_key);
ALTER TABLE reports ADD CONSTRAINT reports_observation_key_key UNIQUE (observation_key);
```

### V49 to V52 rehearsal on 1 December 2026

A network-isolated PostgreSQL 17 primary with 50,000 synthetic accounts and 50,000 reports ran V50, V51 and V52 as the owning migration login. The old application login continuously updated an account while the indexes built. Wall-clock times including the local client call were 287 ms, 134 ms and 61 ms respectively. Across 100 writes, median latency was 1.1 ms, P95 was 1.3 ms and the slowest write took 199.4 ms. Allow for a write pause during V50 on larger tables. Check actual row counts and the migration role’s extension access before choosing a deployment window.

The old writer still deduplicated both submission and observation keys after V51. The application dump restored into a separate database through V52, preserved all 50,001 reports, and ran the push audience reconciliation with writers fenced.

### Activity unread index and bulk marking

V53 adds the partial index `activity_items_unread` on the recipient of each unread row. The Home bell marks the visible unread rows in one PostgreSQL statement. The normal inbox fetch continues to use `activity_items_feed`. A disposable V52-to-V53 upgrade preserved the table's physical identity, initialized existing rows as read, and left new rows unread.

On disposable PostgreSQL 17 with 100,000 previously read rows for one account, the read-all statement took about 1 ms with 25 unread rows and 0.15 ms on repeat with zero unread rows. With 10,000 unread rows, it took 133 ms. The execution plans used the partial index for the write and the visibility check. Another account's unread count stayed at 25. These are PostgreSQL execution times from synthetic data.

### Indexes evaluated for retention

The existing `push_deliveries_due` index handles due work and expired claims. In a disposable PostgreSQL 17 fixture with 200,000 rows, the three-column candidate reduced a 25-row claim from 1.77 ms to 0.45 ms when 5,000 deliveries shared a timestamp. With more widely spaced timestamps, the claim took 0.29 ms with the existing index and 0.33 ms with the candidate. The candidate grew from 1.3 MB to 11.8 MB and generated about 5% more WAL per measured claim. Keep the existing index and revisit the replacement if sustained queue measurements show that tied timestamps are a bottleneck.

The repository's only current use of `media_upload_buckets` is account erasure through its primary key. Before dropping `media_upload_buckets_expiry`, confirm external query ownership and check usage across a representative window on the deployed primary. Record the counters at both ends of the window and compare them only within the same statistics reset period.

```sql
SELECT s.schemaname, s.indexrelname, s.idx_scan, s.last_idx_scan,
       pg_relation_size(s.indexrelid) AS index_bytes, d.stats_reset
FROM pg_stat_user_indexes s
JOIN pg_stat_database d ON d.datname = current_database()
WHERE s.relname = 'media_upload_buckets' AND s.indexrelname = 'media_upload_buckets_expiry';
```
