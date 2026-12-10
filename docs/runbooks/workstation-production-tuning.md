# Workstation production tuning

The invited beta runs on a Ryzen 9 5950X. Check the current API replica count with the [cluster check](README.md#existing-persistent-k3d-beta). The live database profile uses a **2 GiB cgroup** as of 4 December 2026. The synthetic cluster has a 4 GiB primary and a streaming standby. Both clusters, the tunnel and the SingGuard service share the same 14 physical cores. Fedora has two reserved physical cores, including their SMT siblings. Use the [per-container CPU and memory inventory](workstation-resource-budget.md) when changing replicas or budgets.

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
| Grafana, Alloy, Alertmanager and exporters | Grafana uses SQLite WAL. Alloy bounds collector memory and tail sampling. Alertmanager uses a retained volume with gossip off. PostgreSQL exporter runs only the database and database-statistics collectors. Redis exporter avoids key scans. Blackbox probes have bounded timeouts. | Grafana dashboards and alert queries determine the required series. The nine monitoring pods together requested 944 MiB with 2,992 MiB total limits. Disk retention and CPU/memory knobs are itemized in the [observability runbook](workstation-observability.md). |
| OpenModerate, PP-OCRv5, SingGuard 8B | Four CPU inference threads and a 6 GiB ceiling for OpenModerate. The invited-site OCR pod requests two CPUs and can burst to three, with a 2 GiB memory ceiling. The 8B shadow uses one GPU slot, four host inference threads and a 12 GiB host RAM ceiling. | Keep the tested model configuration and measure the inference queues separately from publication. |
| OpenBao, External Secrets | Single TLS-protected Raft member with 1 GiB memory limit and HDD audit storage. ESO reconciles every five minutes, with separate 192/256/192 MiB limits for controller, certificate controller and webhook. | Check Raft availability, SecretStore readiness and ExternalSecret freshness. OpenBao log and storage placement are covered in the [secrets runbook](production-secrets.md). |
| K3s, CoreDNS, metrics-server, local-path provisioner and cloudflared | Single-node K3s with embedded SQLite. The kube-system services use the distribution's release settings. Metrics-server samples every 15 seconds. The tunnel and both cluster nodes use CPUs 2–15 and 18–31. | Check node pressure, DNS availability, metrics freshness and reconnects. A single physical host remains a shared failure domain. |
| Sender, Umami and Mailpit | At the revision 13 measurement, one subscriptions-only replica had a three-connection pool and a 512 MiB RAM limit. Use the [operator flows](README.md) to check the running sender and delivery mode. The beta now uses [standalone Umami](umami.md#live-beta-export) with a separate PostgreSQL database. Mailpit is the local mail sink. | Provider delivery and analytics throughput require separate workloads. Real SMTP delivery is a separate check. |

## API burst admission

The candidate admits authenticated API requests before the first database-backed authorization check. Each replica defaults to 32 simultaneous requests, including at most 20 reads and eight ballot submissions. Other writes can use the remaining or unused slots. Ordinary writes have a 12-request cap per replica. Set `RATING_API_MAX_IN_FLIGHT`, `RATING_API_MAX_READS`, `RATING_API_MAX_BALLOTS` and `RATING_API_MAX_WRITES` to tune these limits. The effective ordinary-write cap also leaves at least one overall slot available for other traffic. The read and ballot limits together must leave at least one slot for other writes. Waiting defaults to zero. For a qualified candidate, use `RATING_API_READ_WAIT_MS` or `RATING_API_BALLOT_WAIT_MS` to allow a short wait before database-backed authorization. A lane can queue at most half its active limit, with a minimum of one when enabled. Queued requests hold neither a global permit nor a database connection. Ordinary writes keep immediate admission. Rejected requests return a JSON `API_BUSY` problem with HTTP 503 and `Retry-After: 1`.

Monitor `rating_api_admission_inflight`, `rating_api_admission_queued`, `rating_api_admission_wait_seconds`, `rating_api_admission_rejected_total`, Hikari pending callers, JVM memory, and PgDog waits when changing admission or replica counts. Use the configured limits with the per-process Hikari and shared PgDog budgets. The mobile ballot form keeps the exact pending ratings and enables manual resubmission after the retry delay. Notification-read retries also respect that delay.

For the persistent beta, use the checksummed API and migration artifacts from the [release qualification](workstation-benchmarks.md#7-december-2026-release-qualification). Verify the current release and protected database backup. Apply V58 and V59 on the direct primary first, then refresh table and sequence grants for the API role. Retain the previous API image and confirm its compatibility with the upgraded schema before rollout. The disposable rehearsal verified a rollback to the V57 API while the schema stayed at V59. [Existing beta rollout](README.md#existing-persistent-k3d-beta) · [Tally migration](workstation-postgres.md)

After rollout and the next Prometheus scrape, check the four admission gauges on every ready API pod. The checker reads Kubernetes pod readiness and queries the private Prometheus instance for healthy scrape targets. It skips terminating pods and reports the pod name if any expected gauge is missing.

```sh
scripts/workstation-check api-admission --context k3d-howuliking-beta --namespace howuliking-beta
```

In the signed device smoke test, confirm that an existing session opens a round, submits a ballot, and uploads a photo. Verify the `API_BUSY` response and ballot retry on an isolated workload before opening the beta to more traffic. Keep deliberate saturation tests on disposable data.

For planned load, bring replicas online ahead of the event and increase traffic in steps while tracking in-flight work, Hikari waiters and admission refusals. The workstation's warmed control passed its 8× phase with the same connection budgets as the direct jump. Use the repeat on the target topology to choose the ramp. [Pre-warmed surge comparison](workstation-benchmarks.md#pre-warmed-surge-comparison)

## Measurements on 28 November 2026

The isolated 1 GiB PostgreSQL comparison alternated three trials per configuration. Across 96,000 committed transactions, none failed. Median WAL fell from 85.4 MB to 22.6 MB per 16,000 transactions. Median throughput rose from 2,633 to 2,664 transactions/s, within the observed trial-to-trial variation. These results describe the post-checkpoint update workload. [Method and raw medians](workstation-postgres.md#workstation-evidence-28-november-2026)

The synthetic cluster ran the same two-minute workload before and after chart rollout. Each run completed 32 signed photo publications, 480 votes, 960 Activity reads and 800 closed-round reads. The synthetic primary kept its own database profile.

| p95 | Before | After |
| --- | ---: | ---: |
| Photo publication | 1,510 ms | 1,007 ms |
| Vote | 12.4 ms | 9.1 ms |
| Activity read | 7.0 ms | 5.0 ms |
| Closed-round read | 7.1 ms | 5.4 ms |

These are single paired runs on a shared host. They establish successful processing at the offered rate. Repeat at steady state and higher arrival rates to establish a capacity or latency change.

- Redis absorbed 20,000 synthetic 8 KiB writes, evicted 13,597 keys and used 78 MiB at the cgroup afterward. A 129th connection was rejected, and Pub/Sub delivery resumed after disconnecting a stalled subscriber. All 13 notification queue integration tests passed.
- SeaweedFS round-tripped 16 signed 512 KiB objects at eight concurrent clients. Each overload test returned `503 SlowDown` after five seconds. A fresh write and read then passed on the same instance.
- Kratos completed a synthetic email-code login, 128 signed session lookups at concurrency 16, the ordinary-user denial on the moderator API, and logout. On the NGINX origin, the TLS 1.2 probe opened one new session and made five reconnections with tickets disabled.
- All 41 distinct Grafana PromQL expressions passed at one-hour and 14-day ranges. Their peak of 28,344 samples is below the two-million-sample ceiling. Isolated fixtures verified Prometheus rejection above the cap, Loki WAL recovery after abrupt termination, and Tempo ingestion and lookup. The two retained PostgreSQL exporter collectors produced the same 15 allowlisted series as the original 15 collectors.

## Deployed verification

Workstation beta release `app` revision 11 runs chart 0.14.1. After the rollout all 26 running pods were ready, with zero container restarts reported by those pods. The direct primary reported all four new settings, the three durability settings enabled and zero pending restarts. The Kratos process reported the 200 MiB soft limit. The live origin resumed all five ticketless TLS 1.2 reconnections, compared with zero of five before rollout.

The Grafana checker passed 49 panel queries across six dashboards and 23 additional metric and endpoint checks. A controlled unauthorized API request appeared in Loki and Tempo through Grafana. All ten ExternalSecrets were ready. The mount check confirmed the photo claim on the SSD and observability claims on the HDD. Alertmanager had zero external delivery integrations. The live database has one primary with WAL archiving disabled; the streaming standby exercised by the synthetic cluster belongs to that cluster.

## Rollback

The Helm release, SQL profile and identity credential bundle have independent lifecycles. Roll back each setting at its owner.

1. For chart flags, use the previous known-good Helm revision with `helm rollback app <revision> -n howuliking-beta --wait` in the persistent beta context. Verify deployments and run `scripts/workstation-grafana` after recovery.
2. For PostgreSQL use the recorded previous values and [SQL rollback](workstation-postgres.md). Confirm fresh role logins and durable WAL settings after reloading.
3. For the identity pool, update only the two pool query parameters in the current `app-identity` DSN using the OpenBao KV version for compare-and-set. Preserve subsequent secret changes. Sync the private recovery copy, refresh the ExternalSecret, then roll Kratos and verify readiness and login. Credential delivery alone does not change an existing pod's environment.
