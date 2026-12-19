# PostgreSQL on the invited workstation

The persistent API and Kratos databases share one PostgreSQL 17 primary outside the application Helm release. The pod requests 250m CPU and 512 MiB, with a 2 GiB memory limit as of 4 December 2026. Its retained 16 GiB claim uses the Fedora NVMe. Application Helm upgrades do not configure this database. The synthetic Helm primary and standby each have 4 GiB, 1 GiB shared buffers, a 3 GiB cache estimate, and LZ4 WAL compression. Use their existing sizing for replication exercises. The 4 GiB sizing requires `values-workstation.yaml`. The base synthetic chart alone uses 1 GiB with 256 MiB shared buffers and a 640 MiB cache estimate. Both synthetic Helm instances and the Compose capacity runner now cap vacuum memory at 32 MiB per autovacuum worker, time WAL I/O and exclude utility statements from statement statistics. These changes do not modify the independently managed beta primary.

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

V58 added the durable round summary queue. A new accepted ballot, its scores, and one refresh item commit together on the primary. A retry of the same ballot reads its original vote. A receipt can contain totals from the previous refresh. Each API checks every 200 ms while busy and claims up to 24 rounds per transaction by default. Empty polls double the interval up to eight ticks (1.6 seconds). A local ballot commit wakes the next tick. The periodic check also picks up work from another replica after a restart. It recomputes from committed ballots, coalesces queued work for each claimed round, and commits the tally, milestone outbox and queue drain together. Workers skip rounds held by another writer. A failed transaction leaves its queued work for another poll.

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

V59 introduced batch refresh. [V92](../../db-migrations/src/main/resources/db/migration/V92__one_round_summary_calculation.sql) uses the same indexed batch calculation for individual reads, synchronous writes and background refreshes. The original function signatures remain available, including the scalar function used by fixture loaders. [Historical V59 benchmark and plans](../archive/workstation-performance.md#matched-8-comparison)

Apply V92 with the normal migration runner on the primary after V91. It replaces functions without rewriting rows or draining the queue. Verify Flyway history and run the checks above. Check that the API and privacy roles can execute the new invoker-rights function `compute_round_summaries(uuid[])` and that the oldest queued work clears. For a rehearsal use `./scripts/dev fast backend WorkstationRecoveryTest RoundBallotApiTest`. A V91 application can run against V92. To reverse a scoring change, restore the previous function bodies in a new forward migration.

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

## PostgreSQL index rollout

V51 replaces `reports_target_reporter` with a partial index for the repeated-report probe. The lookup still counts resolved reports from other reporters within the retention window. V51 also adds partial unique indexes for non-null report keys. Older API versions still use the full unique indexes to resolve `ON CONFLICT` during rollout and rollback.

Rehearse the two independent retirement decisions with `./scripts/dev fast backend IndexRetirementTest`. It uses disposable PostgreSQL to retry reports and open moderation flags through the current API, exercise older SQL before restoring compatibility, and verify account erasure without the upload bucket expiry index. The test does not schedule a migration.

The current [submission writer](../../backend/src/main/java/app/howuliking/ReportIntake.java) and [flag writer](../../backend/src/main/java/app/howuliking/ReportQueue.java) include the predicates introduced in revision `47a5bd5`. Check the actual running writers and supported rollback images, including any external jobs. An older writer that omits its predicate fails with SQLSTATE `42P10` after removal, even when inserting a new key. Index scan counts alone cannot establish compatibility.

Before retirement confirm that `reports_submission_nonnull` and `reports_observation_nonnull` are both valid unique indexes with the [V51 predicates](../../db-migrations/src/main/resources/db/migration/V51__partial_report_indexes.sql). Compare plans for report retries and flag lookups on representative history. Once every writer uses the predicates and the old-version rollback window has ended, ship the following statements together in a forward Flyway migration. Allow for an exclusive table lock when dropping the constraint. Retain both partial indexes.

```sql
DROP INDEX reports_submission;
ALTER TABLE reports DROP CONSTRAINT reports_observation_key_key;
```

If rollback to an older writer later becomes necessary, restore both full indexes in another forward migration before starting that writer. Account for the write pause while PostgreSQL rebuilds the indexes.

```sql
CREATE UNIQUE INDEX reports_submission ON reports (reporter_id, submission_key);
ALTER TABLE reports ADD CONSTRAINT reports_observation_key_key UNIQUE (observation_key);
```

### V49 to V52 rehearsal on 1 December 2026

The V49–V52 upgrade preserved old-writer deduplication and restored 50,001 reports. Allow for a write pause during V50. Check actual row counts and the migration role’s extension access before picking a window. [Original timings](https://github.com/lumx/howuliking-/blob/3d6a930a3177f7632196e9161021f1110ad711e8/docs/runbooks/workstation-postgres.md#v49-to-v52-rehearsal-on-1-december-2026)

### Template interaction reads

V91 moves the existing application schema to the V2 layout in a single transaction. Use the normal migration runner. The separate `rewrite` command is only for synthetic databases. Never baseline an installed database or edit its Flyway history.

1. Verify the installed Helm revision, chart checksum, image digests, direct primary and current backup. Rehearse a populated upgrade with `./scripts/dev fast backend WorkstationRecoveryTest`. V91 requires zero-based consecutive questions, one to ten valid prompts per edition, empty legacy upload buckets and no remaining legacy media references. Reconcile any exceptions before proceeding.
2. Pause the API and privacy executors and drain older writers before running the migration. Keep the sender on a build that no longer reads subscription versions. Capture counts and compare ordered questions, saves, favourites, ratings and live export tokens across the cutover. The migration copies receipts before attaching the new counter trigger, so existing totals stay intact.
3. Refresh the [API grants](../../scripts/workstation-db), [moderation grants](../../config/workstation/moderation-worker.sql) and applicable sender grants for the actual site roles. The API needs read, insert, update and delete on `template_interactions`, read on `template_questions` and read plus row locking on `moderation_visible_templates`. Verify the sender can still read Activity. Start matching images only after the history shows V91.
4. Verify the V2 routes, denial of anonymous edits, [retained V1 operations](application-chart.md#v2-api-cutover), worker readiness and fresh admission metrics. If the migration transaction fails, confirm V90 remains intact before resuming the previous writers. After commit, use a V91-compatible build or roll forward. A Helm rollback alone cannot restore the old tables. For database recovery, keep writers fenced and follow the [recovery procedure](production-secrets.md#verify-an-off-host-recovery-set) including consent, revocation and erasure replay.

The [isolated rehearsal](workstation-benchmarks.md#isolated-rewrite) reaches the same storage through V88.1–V90.1. V91 skips the already converted schema. Its restricted roles use [separate grants](../../db-migrations/src/main/resources/grants/rewrite.sql).

### Relationship cleanup and reviewer indexes

Apply V83–V88 on the primary before updating the API and privacy worker. V88 appends the internal review group to both profile views. The new directory queries require those columns. Existing API responses keep their original fields. V83 removes orphaned friendship notifications and installs a statement trigger that also handles older writers. Account erasure relies on that trigger. Keep the migration in place during an application rollback.

Before rollout, check the number of unrecognized request states. Investigate any nonzero count before V85 validates the constraint. Avoid inferring a decision from an unknown state.

```sql
SELECT count(*) FROM howuliking.friend_requests
WHERE status NOT IN ('PENDING','ACCEPTED','DECLINED','BLOCKED','CANCELLED');
```

Allow for write locks during index creation and the initial activity cleanup. V84 and V87 index reviewer lookups during erasure. V86 supports the two [link retention windows](../configuration.md#background-work-cleanup-and-retention). Check that expired links drain after maintenance resumes. Use `./scripts/dev fast backend DatabaseUpgradeTest` to compare synthetic V82 and current plans before changing the indexes.

Run `./scripts/dev fast backend PeopleDirectoryPlanTest` to compare directory plans and ordered results on synthetic data. Both prepared plan modes must enforce the same group boundaries. Use `StoreReviewApiTest` and `PeopleDirectoryApiTest` to verify access after suspension and across review groups.

### Activity unread index and bulk marking

V53 adds the partial index `activity_items_unread` on the recipient of each unread row. The Home bell marks the visible unread rows in one PostgreSQL statement. The normal inbox fetch continues to use `activity_items_feed`. Unfiltered notification pages check up to twice the page size plus two candidates against `visible_activity` and fall back to the full visible query when needed. Both paths use the same cursor and statement snapshot. Compare template discovery and notification plans with `./scripts/dev fast backend DiscoveryAndFeedPlanTest`. Check the hidden-row fallback and access revocation with `ActivityAndPushApiTest`. A disposable V52-to-V53 upgrade preserved the table's physical identity, initialized existing rows as read, and left new rows unread.

### Indexes evaluated for retention

Keep `push_deliveries_due` for due work and expired claims. Revisit the larger index only if tied timestamps become a measured bottleneck. [Synthetic query plans and costs](https://github.com/lumx/howuliking-/blob/3d6a930a3177f7632196e9161021f1110ad711e8/docs/runbooks/workstation-postgres.md#indexes-evaluated-for-retention)

The upload limiter that wrote `media_upload_buckets` was removed in revision `bb93977`. [Account erasure](../../privacy-jobs/src/main/java/app/howuliking/AccountDatabaseErasure.java) still deletes by primary key and the [database grants](../../scripts/workstation-db) still reference the table. Preserve the table and primary key. Check external jobs and rollback images for expiry scans before considering the secondary index separately.

Collect the [read-only index snapshot](../../config/workstation/postgres-index-snapshot.sql) at both ends of a representative workload window. Include upload bursts and scheduled cleanup. These tools are available only in the repository checkout and are excluded from the release bundle. Run the capture from the repository root against the primary as PostgreSQL user `postgres` for access to `pg_control_system()`. Choose unused output paths outside version control.

```sh
window=$(mktemp -d)
psql -X -q -v ON_ERROR_STOP=1 -d howuliking < config/workstation/postgres-index-snapshot.sql > "$window/before.csv"
# Repeat after the workload window.
psql -X -q -v ON_ERROR_STOP=1 -d howuliking < config/workstation/postgres-index-snapshot.sql > "$window/after.csv"
scripts/compare-postgres-indexes "$window/before.csv" "$window/after.csv"
```

The [comparison](../../scripts/compare-postgres-indexes) reports per-index scan deltas and never drops indexes. Compare only the same primary, server start, database, migration version and statistics reset period. Start a new window after index replacement or removal. A single zero count cannot prove inactivity. The following query isolates the bucket index in the application schema.

```sql
SELECT s.schemaname, s.indexrelname, s.idx_scan, s.last_idx_scan,
       pg_relation_size(s.indexrelid) AS index_bytes, d.stats_reset
FROM pg_stat_user_indexes s
JOIN pg_stat_database d ON d.datname = current_database()
WHERE s.schemaname = 'howuliking' AND s.relname = 'media_upload_buckets'
  AND s.indexrelname = 'media_upload_buckets_expiry';
```

Only after confirming no consumers and no scans across that window, retire `media_upload_buckets_expiry` with `DROP INDEX media_upload_buckets_expiry` in its own forward migration. A later forward migration can restore it with `CREATE INDEX media_upload_buckets_expiry ON media_upload_buckets(expires_at)`.
