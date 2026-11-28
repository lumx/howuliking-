# PostgreSQL on the invited workstation

The persistent API and Kratos databases share one PostgreSQL 17 primary outside the application Helm release. On 28 November 2026 the pod requested 250m CPU and 256 MiB, with a 1 GiB memory limit. Its retained 16 GiB claim uses the Fedora NVMe. Application Helm upgrades do not configure this database. The synthetic Helm primary and standby each have 4 GiB, 1 GiB shared buffers, a 3 GiB cache estimate, and LZ4 WAL compression. Use their existing sizing for replication exercises.

## Running configuration

| Setting | Invited beta | Reason |
| --- | --- | --- |
| `shared_buffers` / `effective_cache_size` | 128 MiB / 512 MiB | The API and identity databases each occupied about 10 MiB. The planner now uses a cache estimate within the cgroup budget. |
| `work_mem` / `hash_mem_multiplier` | 4 MiB / 2 | Sorts and hashes can allocate memory per operation and worker. Neither database had spilled to disk at the baseline snapshot. |
| `maintenance_work_mem` / `autovacuum_work_mem` | 64 MiB / 32 MiB | Three autovacuum workers can use a combined 96 MiB for their vacuum memory, down from 192 MiB. Manual index builds retain their previous budget. |
| `wal_compression` / `track_wal_io_timing` | LZ4 / on | Compress full-page images and expose WAL write and sync times. Ordinary data-file I/O timing was already on. |
| `checkpoint_timeout` / completion target / `max_wal_size` | 5 min / 0.9 / 1 GiB | The live snapshot recorded 189 timed and two requested checkpoints. The existing interval preserves the recovery policy. WAL size is a soft limit. |
| `fsync` / `full_page_writes` / `synchronous_commit` | on / on / on | Acknowledged commits retain local durability. |
| Idle in transaction | 60 s, scoped to the API login in its database and the identity login in its database | Applies after a new upstream login. It releases abandoned locks and snapshots. Active SQL and idle connections outside a transaction retain their existing behavior. |
| Native JSON support | `jsonb`, JSON path | Both were exercised on the running primary. PostgreSQL 17 includes them in core. |

Keep statement logging disabled on the live service. Inspect aggregate counters without selecting statement text. `pg_stat_statements` is preloaded only on the synthetic primary and standby. The live primary had zero connected standbys and WAL archiving disabled at inspection. It depends on its separate backup and recovery process. Measure restore time and select a recovery point objective before configuring off-host archived WAL. [PostgreSQL WAL configuration](https://www.postgresql.org/docs/17/runtime-config-wal.html)

## Connection budget

One invited API pod has up to eight Hikari connections, minimum idle zero, a 3 s checkout timeout and an 8 s JDBC socket timeout. PgDog runs in transaction mode with a pool of eight upstream connections for the API runtime user, minimum one, a 3 s checkout timeout, primary preference and verified upstream TLS. Additional API pods share those eight upstream slots. Each additional PgDog process or configured database user can add another pool. The invited notification service has a separate subscriptions-only login, three Hikari connections and a PgDog upstream pool of three with minimum idle zero. [PgDog pool sizing](https://docs.pgdog.dev/user_guides/connection_pool/)

Kratos connects directly to the identity database. The beta allows eight open connections and can retain all eight idle after a burst, using the Ory PostgreSQL DSN parameters `max_conns=8` and `max_idle_conns=8`. This avoids repeated connection setup when sign-in traffic arrives in bursts. The synthetic pod passed 128 authenticated session lookups at 16 concurrent callers with these limits. PostgreSQL allows 100 connections overall. Keep headroom for the direct Flyway migration, Kratos migrations, monitoring, backup and operator access. Increasing Hikari's minimum idle preopens client connections. Increasing PgDog's pool cap allows more server processes to compete for database memory. [Ory database configuration](https://www.ory.com/docs/oss/deployment)

## Apply and verify

Run the profile against a dedicated 1 GiB cgroup-v2 PostgreSQL 17 primary. It writes four settings to `postgresql.auto.conf` on the database PVC, reloads them, and records scoped role defaults in the catalog. The app migration role stays separate. Before changing an existing installation, retain the four existing `pg_file_settings` values, their source files, and the two scoped role settings for rollback. If a Kubernetes startup argument owns one of the four settings, change that manifest through the owning deployment instead.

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
