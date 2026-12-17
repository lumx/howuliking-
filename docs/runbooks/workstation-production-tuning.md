# Workstation production tuning

The invited beta runs on a Ryzen 9 5950X. Check the current API replica count with the [cluster check](README.md#existing-persistent-k3d-beta). The live database profile uses a **2 GiB cgroup** as of 4 December 2026. The synthetic cluster has a 4 GiB primary and a streaming standby. Both clusters, the tunnel and the SingGuard service share the same 14 physical cores. Fedora has two reserved physical cores, including their SMT siblings. Use the [per-container CPU and memory inventory](workstation-resource-budget.md) when changing replicas or budgets.

## Testing smaller Java limits

Use the [isolated Hikari comparison](../../config/benchmarks/compose-capacity/README.md#compare-java-limits) before reducing pool or heap limits. Compare one change per run with the same warm-up, two APIs and one fixture sender. Check database waiters, GC pauses, memory peaks, latency, refusals and queue recovery together. The fixture shares a database login, while the site uses separate users. Confirm the result under the intended PgDog topology before rollout.

## Runtime settings

| Workload | Invited beta configuration | Reason and operating check |
| --- | --- | --- |
| PostgreSQL 17.12 | 256 MiB shared buffers, 1 GiB estimated effective cache, 32 MiB of vacuum memory per autovacuum worker, LZ4 compression of WAL full-page images, WAL I/O timing on. API and Kratos logins have a 60-second idle-in-transaction timeout. | Keep durability enabled. Check checkpoint and WAL rates, vacuum progress and idle transactions. The effective cache setting is a planner estimate. See the [tested SQL, role limits and rollback](workstation-postgres.md). |
| PgDog and Spring API | Transaction pooling with 16 shared upstream connections for the app user, minimum one. Hikari can open 16 per API pod with a three-second checkout. The sender uses six client and six upstream connections. One photo worker, 768 MiB API memory limit, 55% JVM heap target, two active processors. | Count pooled sessions per role and check both layers for waits at the offered load. Count pool users and API replicas separately before scaling. |
| Redis 8.10.1 | 48 MiB allkeys-LRU in 96 MiB, 128 clients, aggregate client eviction threshold of 10% of maxmemory. Each Pub/Sub subscriber has a 4 MiB hard output limit and 1 MiB soft limit for 15 seconds. RDB and AOF disabled. | PostgreSQL owns durable deliveries. Check evictions, rejected connections and wake-up recovery. Cache and buffered-client thresholds do not cap total process RSS. [Redis client limits](https://redis.io/docs/latest/develop/reference/clients/) |
| SeaweedFS 4.55 | 768 MiB container, 16 concurrent S3 uploads, 48 MiB in-flight declared-size watermark, five-second wait for capacity. Readiness uses S3 `/readyz`. | One request can cross the byte watermark. Unknown lengths are covered by the count limit. Track `503 SlowDown`, retry success and RSS before raising either limit. Photo data stays on the SSD-backed volume. [SeaweedFS admission implementation](https://github.com/seaweedfs/seaweedfs/blob/4.55/weed/s3api/s3api_circuit_breaker.go#L167-L208) |
| Kratos | Eight direct PostgreSQL connections per replica, up to eight idle. OpenBao supplies the TLS-verified DSN. `identityGoMemoryLimit: 200MiB` inside the 256 MiB container leaves 56 MiB for memory outside Go's accounting. | Check `go_gc_gomemlimit_bytes`, process RSS and sign-in under concurrency. The Go setting is a soft runtime target. Adjust it with the pod memory budget. [Go GC guide](https://go.dev/doc/gc-guide) · [Ory database configuration](https://www.ory.com/docs/oss/deployment) |
| NGINX | Two workers, 4,096 connections per worker, 64 upstream keepalive slots for API traffic, two-second upstream connect timeout. TLS session IDs share a 1 MiB cache with a ten-minute timeout. | Ticketless TLS 1.2 clients can resume sessions across workers. The tunnel can already reuse connections. This measurement does not predict public API latency. [NGINX session cache](https://nginx.org/en/docs/http/ngx_http_ssl_module.html#ssl_session_cache) |
| Prometheus, Loki and Tempo | Prometheus allows four concurrent queries, two million samples per query. Loki flushes during WAL replay at 128 MB. Loki uses two flush workers, two deletion workers and two concurrent querier jobs on the HDD. Tempo serves four concurrent querier jobs, up to eight frontend jobs per query and eight backend reader workers. | Preserve headroom for ingestion and recovery during queries. Refer to the [observability settings and fixtures](workstation-observability.md#monitoring-limits-on-the-invited-workstation). |
| Grafana, Alloy, Alertmanager and exporters | Grafana uses SQLite WAL. Alloy bounds collector memory and tail sampling. Alertmanager uses a retained volume with gossip off. PostgreSQL exporter tracks database totals, WAL size, checkpoints and vacuum progress. Redis exporter avoids key scans. Blackbox probes have bounded timeouts. | Grafana dashboards and alert queries determine the required series. The nine monitoring pods together requested 944 MiB with 2,992 MiB total limits. Disk retention and CPU/memory knobs are itemized in the [observability runbook](workstation-observability.md). |
| OpenModerate, PP-OCRv5, SingGuard 8B | Four CPU inference threads and a 6 GiB ceiling for OpenModerate. The invited-site OCR pod requests two CPUs and can burst to three, with a 2 GiB memory ceiling. The 8B shadow uses one GPU slot, four host inference threads and a 12 GiB host RAM ceiling. | Keep the tested model configuration and measure the inference queues separately from publication. |
| OpenBao, External Secrets | Single TLS-protected Raft member with 1 GiB memory limit and HDD audit storage. ESO reconciles every five minutes, with separate 192/256/192 MiB limits for controller, certificate controller and webhook. | Check Raft availability, SecretStore readiness and ExternalSecret freshness. OpenBao log and storage placement are covered in the [secrets runbook](production-secrets.md). |
| K3s, CoreDNS, metrics-server, local-path provisioner and cloudflared | Single-node K3s with embedded SQLite. The kube-system services use the distribution's release settings. Metrics-server samples every 15 seconds. The tunnel and both cluster nodes use CPUs 2–15 and 18–31. | Check node pressure, DNS availability, metrics freshness and reconnects. A single physical host remains a shared failure domain. |
| Sender, Umami and Mailpit | Check the [installed delivery mode](README.md#existing-persistent-k3d-beta) and [standalone Umami database](umami.md#live-beta-export). Mailpit serves disposable tests. | Measure provider latency, analytics throughput and SMTP separately. |

## Image budgets and database traffic

The [render checks](../../scripts/test-workstation-pod-hardening.py) cover application containers and init jobs in the invited, store and synthetic profiles. Every chart-owned container requests CPU and memory and has a memory ceiling. CPU requests allow bursts unless a limit is also set. OpenBao and External Secrets own their own charts. Inspect private site overrides before comparing a running replica with these defaults.

| Additional workload | Budget and bottleneck |
| --- | --- |
| Sender | 512 MiB, 55% heap target, two JVM processors and six database connections in the production overlay. Keep provider waits outside the claim transaction. Check claim age and provider latency together. |
| Moderation and privacy | Each worker has 384 MiB, a 50% heap target, one JVM processor and two database connections. The moderation worker has one CPU, maintenance has 250m and archives have 500m. Watch archive staging space and queue age. |
| Migrations and initialization | Flyway runs separately with 512 MiB and a direct database connection. Identity migration, private DNS and metrics roles use the 256 MiB init budget. Worker CA setup has 128 MiB. Include startup in rollout sizing. |
| Scanning and reporting | ClamAV has 3 GiB, FreshClam has 1536 MiB and GlitchTip has 2560 MiB and two CPUs. Check peak memory during signature reload and event ingestion. |
| Synthetic services | Mailpit has 128 MiB and the moderation fixture has 192 MiB. Their response times cannot qualify real delivery or model inference. |

The API uses Java 25 with virtual threads. A blocked request can still own a database connection. Admission lanes classify HTTP methods, while PostgreSQL routing depends on transaction semantics. PgDog uses transaction pooling. Avoid session-level changes and keep revocation-sensitive queries on the primary.

| Path | Read and write behavior |
| --- | --- |
| Profile and directory reads | A complete profile needs one application query after authorization. First contact can initialize an account. Directory reads use cursors. Conditional Activity, round list and result requests still authorize and build the response before an ETag match saves transfer bytes. |
| Rounds and results | Multiple related reads use a transaction-scoped repeatable-read snapshot on the primary. They do not update application rows. A read-only transaction can route to a stale standby. |
| Submit a ballot | Lock the active profile and round, then recheck visibility and the deadline with a fresh statement. Fetch ordered question IDs in the same statement. Commit the ballot, scores and summary job together. A replay reads existing scores. |
| Delete or hide a round | A conditional owner update locks and deletes the round logically. Activity cleanup shares the transaction. Repeating the current hidden setting leaves the timestamp unchanged. |
| Diagnostics | Hold the account and consent locks before checking the daily quota. A single statement accepts an existing batch or inserts an eligible new one. Retries preserve retention time. |
| Analytics and exports | Analytics staging uses one primary snapshot and a separate destination. Check the [pool timers](umami.md#live-beta-export). Privacy archives require a consistent primary view and a separate worker budget. |

Use the [capacity reports](../../config/benchmarks/compose-capacity/README.md#reports) to compare shared buffer reads, logical row changes, temporary blocks and WAL. Change a single resource budget at a time.

## API burst admission

The API admits authenticated requests before the first database-backed authorization check. Each replica defaults to 32 simultaneous requests, including at most 20 reads and eight ballot submissions. Other writes can use the remaining or unused slots. Ordinary writes have a 12-request cap per replica. Set `RATING_API_MAX_IN_FLIGHT`, `RATING_API_MAX_READS`, `RATING_API_MAX_BALLOTS` and `RATING_API_MAX_WRITES` to tune these limits. The effective ordinary-write cap also leaves at least one overall slot available for other traffic. The read and ballot limits together must leave at least one slot for other writes. A full read or ballot lane can queue up to four times its active limit (80 reads and 32 ballots by default), capped at 96 queued requests per lane. For ten seconds after the first authenticated read or ballot, the API uses the longer of the startup and steady waits. Set `RATING_API_STARTUP_WAIT_MS` to adjust the startup wait (default 1500 ms, maximum 2000 ms) or zero to disable the allowance. Existing active limits and the overall limit still apply. The window runs once per process.

After startup, waiting defaults to zero. To test bounded waiting before database-backed authorization, set `RATING_API_READ_WAIT_MS` and `RATING_API_BALLOT_WAIT_MS` independently from 0 to 1000 ms. Leave waiting disabled until the target deployment passes the sustained load check. Queued requests hold neither a global permit nor a database connection. Ordinary writes keep immediate admission. Rejected requests return a JSON `API_BUSY` problem with HTTP 503 and `Retry-After: 1`.

Monitor `rating_api_admission_inflight`, `rating_api_admission_queued`, `rating_api_admission_wait_seconds`, `rating_api_admission_rejected_total`, Hikari pending callers, JVM memory, and PgDog waits when changing admission or replica counts. Use the configured limits with the per-process Hikari and shared PgDog budgets. The mobile ballot form keeps the exact pending ratings and enables manual resubmission after the retry delay. Notification-read retries also respect that delay.

For the persistent beta, follow the [existing site procedure](README.md#existing-persistent-k3d-beta). Compare the installed schema with the verified candidate, check the backup and confirm rollback compatibility. Apply pending migrations directly on the primary and refresh runtime grants before rolling out the API.

After rollout and the next Prometheus scrape, check the four admission gauges on every ready API pod. The checker reads Kubernetes pod readiness and queries the private Prometheus instance for healthy scrape targets. It skips terminating pods and reports the pod name if any expected gauge is missing.

```sh
scripts/workstation-check api-admission --context k3d-howuliking-beta --namespace howuliking-beta
```

In the signed device smoke test, confirm that an existing session opens a round, submits a ballot, and uploads a photo. Verify the `API_BUSY` response and ballot retry on an isolated workload before opening the beta to more traffic. Keep deliberate saturation tests on disposable data.

For planned load, bring replicas online ahead of the event and increase traffic in steps while tracking in-flight work, Hikari waiters and admission refusals. The workstation's warmed control passed its 8× phase with the same connection budgets as the direct jump. Use the repeat on the target topology to choose the ramp. [Pre-warmed surge comparison](../archive/workstation-performance.md#pre-warmed-surge-comparison)

## Measurements on 28 November 2026

The isolated 1 GiB PostgreSQL trial reduced WAL by 73.6% with overlapping throughput ranges. The paired synthetic workload completed 32 photo publications and 480 votes in each run. Recheck capacity against the [current resource budget](workstation-resource-budget.md) and [load profile](workstation-benchmarks.md). [Original trials and revision 11 checks](https://github.com/lumx/howuliking-/blob/3d6a930a3177f7632196e9161021f1110ad711e8/docs/runbooks/workstation-production-tuning.md#measurements-on-28-november-2026)

## Rollback

The Helm release, SQL profile and identity credential bundle have independent lifecycles. Roll back each setting at its owner.

1. For chart flags, use the previous known-good Helm revision with `helm rollback app <revision> -n howuliking-beta --wait` in the persistent beta context. Verify deployments and run `scripts/workstation-grafana` after recovery.
2. For PostgreSQL use the recorded previous values and [SQL rollback](workstation-postgres.md). Confirm fresh role logins and durable WAL settings after reloading.
3. For the identity pool, update only the two pool query parameters in the current `app-identity` DSN using the OpenBao KV version for compare-and-set. Preserve subsequent secret changes. Sync the private recovery copy, refresh the ExternalSecret, then roll Kratos and verify readiness and login. Credential delivery alone does not change an existing pod's environment.
