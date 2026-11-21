# Workstation beta and performance testing

Follow this runbook to prepare the workstation and collect the measurements described in [ADR 0001](../adr/0001-workstation-beta-and-performance-testing.md).

## Prepare the two environments

1. Put the workstation and MacBook on wired LAN. Install Docker with Compose on the workstation and k6 and Java 25 on the Mac. Pin the app revision and container versions for all comparisons.
2. Prepare a separate benchmark Compose project named `howuliking-bench`. Use the [backend Dockerfile](../../backend/Dockerfile), the [local Compose file](../../compose.yaml), the [hosted PgDog example](../../config/pgdog/hosted.example.toml), the [Kratos fixture stack](../../compose.auth.yaml), and the [CPU moderation image](../../compose.moderation.yaml) as starting points. The default Compose file currently runs one primary, PgDog and S3Mock. Add Nginx, two backend containers, and a streaming standby for this run. Keep databases, volumes, buckets, credentials, and ports separate from beta.
3. Use `SPRING_PROFILES_ACTIVE=dev` for production-like runs. Use private HTTPS origins for the LAN benchmark and give the Mac and relevant containers trust for their certificates. Set `RATING_JDBC_URL` to PgDog and `RATING_MIGRATION_JDBC_URL` to the direct primary. Use the same signing, auth, and storage rules in both moderation runs. The signed storage hostname, including the bucket hostname for virtual-host addressing, must resolve from the Mac and backend containers. Pass the signed PUT URL and headers through without rewriting them. Use Mailpit and synthetic identities for benchmarks. Keep external push off in both environments. [Hosted profile settings](../../README.md#environment-profiles)
4. Bind benchmark Nginx and the signed-upload ingress to the private network. Allow the Mac to reach them and keep direct app ports, PgDog, PostgreSQL, the Kratos admin listener, and the moderation service private. Run migrations before application traffic starts. Check both app instances through Nginx and verify that `pg_is_in_recovery()` returns `false` on the primary and `true` on the standby. Exercise an explicit replica read through PgDog. With replay delayed, verify immediate read-after-write behavior and session revocation through both app instances. [PgDog routing](https://docs.pgdog.dev/features/load-balancer/manual-routing/)
5. Create a distinct beta project for real testers. Configure its own Kratos signing keys and SMTP, persistent S3-compatible storage with signed PUT enforcement and staging lifecycle cleanup, and encrypted off-host backups. Use a named Cloudflare Tunnel for public API and auth, with a phone-reachable HTTPS origin for staged uploads. Before inviting testers, verify a restore and run a low-volume smoke test from a phone on cellular through sign-in, background upload, publication, and voting. [Hosted configuration](../../README.md#environment-profiles) · [Backup retention](../../README.md#backup-retention)
6. Start the [observability Compose services](../../compose.observability.yaml) with the benchmark database and its own credentials. Set `APP_METRICS_TARGETS` to the comma-separated private addresses of both Spring instances. Mount a shared log directory read-only in Alloy and give each Spring instance its own `RATING_LOG_FILE` in that directory. Set `RATING_LOG_FILE_FORMAT=logstash`, `RATING_TRACING_EXPORT=true`, and the private `RATING_OTLP_TRACES_URL` for each instance. Collect container stats once per minute with `./scripts/dev observability:sample`. Keep Alertmanager on Mailpit for synthetic tests. Start GlitchTip when testing mobile crash ingestion. [Telemetry settings and verification](../adr/0003-privacy-and-gdpr.md)

## Prepare the Mac runner

Run the existing correctness checks on the Mac before collecting measurements. Start the local services as described in the README before running the signed smoke test.

```sh
./scripts/dev check
node scripts/test-local-auth.mjs
```

The existing smoke script targets loopback. For the workstation runs, prepare a parameterized k6 runner that accepts the LAN API origin and drives the [OpenAPI contract](../../backend/openapi/openapi.yaml) with signed test sessions. Use the [signed smoke test](../../scripts/test-local-auth.mjs) as the starting point for a fixture seeder that runs inside the workstation's benchmark network, where it can reach Mailpit privately. Seed profiles that have accepted the terms, friendships, open rounds, eligible voters, approved photos, and Activity data. Use valid JWTs throughout the measurement window. Seed or refresh them outside the timed workload. Keep test credentials, tokens, and signed URLs out of logs and results.

Give each new ballot a fresh voter and round pair. Exact replays return the recorded receipt and skip the new-ballot work. Use enough upload owners to stay below the app limit of ten new reservations per account per minute in capacity runs. Verify the `429` and `Retry-After` behavior separately. In mixed runs, submit both signed JPEG variants, poll the job at a fixed cadence, and verify the resulting round, invitations, Activity, and media access. Keep a stable mix of JPEG sizes and audience sizes across runs.

## Run the workloads

| Run | Traffic | What it measures |
| --- | --- | --- |
| API control | Feed and Activity reads, authenticated thumbnails, result polling, and fresh votes across rounds. | API, database, and media-read capacity without background upload work. |
| A · Real moderation | Same API traffic plus round uploads with the current OpenModerate CPU image. | End-to-end capacity including model inference on the workstation. |
| B · No model inference | Repeat A with the private fast fixture described below. | Capacity of the same app, PgDog, PostgreSQL, and storage path with inference removed. |
| Fault isolation | Eight in-flight uploads with storage delayed first and moderation delayed in a separate pass. Keep voting and Activity traffic running. | Connection and lock behavior while workers wait on external calls. |
| Vote contention | Submit fresh votes to one round, then distribute the same write rate across multiple rounds. | Round-lock wait and summary refresh cost. |

For run B, configure `RATING_MODERATION_URL` to a private benchmark-only fixture and set `RATING_MODERATION_API_KEY` to its test key. The fixture must accept an authenticated multipart `POST /v1/moderate` with the `file` part, consume the request body, and return HTTP `200` with `{"is_safe":true}`. Verify it receives both JPEG variants and that the normal publish and cleanup paths run. This preserves moderation HTTP overhead and removes inference. The existing blank-URL bypass is available only in the `local` profile for on-machine smoke tests. Keep the fixture address and key out of beta configuration. [Moderation client contract](../../backend/src/main/java/app/howuliking/media/OpenModerateClient.java)

1. Start from the same seeded snapshot or an equivalent fresh seed for each run. Warm the JVM, database, and model when present. Hold traffic at a steady rate long enough to see queue growth or recovery. Start with eight concurrent round uploads to reproduce the earlier regression, then step up the offered request and upload rates. Use a constant arrival rate for capacity runs and record dropped iterations and Mac CPU use so load-generator saturation is visible. [k6 arrival-rate executor](https://grafana.com/docs/k6/latest/using-k6/scenarios/executors/constant-arrival-rate/)
2. Compare A and B with the same two app instances, dataset, rates, PgDog settings, and `RATING_PHOTO_WORKERS` (default four per instance). Compare four and eight Hikari connections per app instance using `RATING_DB_POOL_SIZE`. Keep the PgDog upstream budget fixed during that comparison and record it. Then vary one setting per run, such as one versus two app instances or worker concurrency. Model GPU mode and Hetzner-sized resource limits are separate runs.
3. During fault isolation, confirm that workers reach the delayed call. Verify that those workers hold zero checked-out database connections or open transactions during the delay and that vote and Activity requests still complete. Correlate Hikari, PostgreSQL, and worker timing rather than treating unrelated active sessions as upload holds. Allow delayed work to recover and verify that each accepted Send produces at most one round and that the queue drains. In a separate smoke test, make moderation return an error and confirm the round stays unpublished until it can be screened successfully. [Upload worker](../../backend/src/main/java/app/howuliking/media/MediaUploadJob.java)

## Measure and profile

| Area | Record |
| --- | --- |
| Mac runner | Offered and achieved throughput, p50/p95/p99 by operation, dropped iterations, and status counts. Count `429` separately from timeouts and `5xx`. |
| Uploads | Reservation latency, signed PUT latency and bytes, time from final PUT to publication, total Send-to-publication time, nonterminal jobs and age, completed jobs per second, retries, and failures. A `202` records a reservation. Count publication when the job returns `SUCCEEDED`. |
| Spring and PgDog | Per-instance CPU and heap, GC pauses, Hikari active and pending connections, checkout latency and timeouts, PgDog waiters, and checked-out upstream connections. Scrape Spring's private Prometheus endpoint with its configured bearer token. Keep the request, trace and mobile attempt IDs for representative slow and failed operations. |
| PostgreSQL | Connections, transaction ages, lock waits and blockers, query time and calls, WAL replay lag, and disk latency. Enable `pg_stat_statements` on the benchmark server and compare per-run counter deltas. Inspect slow plans against the disposable seed data. [PostgreSQL monitoring](https://www.postgresql.org/docs/17/monitoring-stats.html) · [Query statistics](https://www.postgresql.org/docs/17/pgstatstatements.html) |
| Storage and workstation | Storage request latency, errors, and throughput. Record host CPU, memory, disk, and NIC use and per-container stats. Record GPU use and memory only for the GPU variant. |

Capture JFR on the workstation during a repeatable steady-load window and copy the recordings to the Mac. For attach-based profiling, use the Java 25 **JDK** as the runtime image for the benchmark container, with the same app jar, JVM flags, and container limits. The shipped runtime Dockerfile uses a JRE. Run the following on the workstation after setting `BENCH_APP_CONTAINER` to the Compose container ID of the app instance you want to measure. Use the Java process ID if an init wrapper takes PID `1`. Repeat for the second instance with a distinct output file.

```sh
docker exec "$BENCH_APP_CONTAINER" jcmd 1 JFR.start \
  name=benchmark settings=profile duration=120s filename=/tmp/benchmark.jfr
# After the recording ends, copy the result out of the container.
docker cp "${BENCH_APP_CONTAINER}:/tmp/benchmark.jfr" ./app-a.jfr
```

Use `jfr summary app-a.jfr` or JDK Mission Control on the Mac. Compare JVM CPU, allocations, pauses, and blocking with the load, storage, and database metrics for that window. Keep profiled runs labeled so headline throughput comes from runs with the same diagnostics enabled. [JFR configuration](https://docs.oracle.com/en/java/javase/25/jfapi/flight-recorder-configurations.html) · [jcmd](https://docs.oracle.com/en/java/javase/25/docs/specs/man/jcmd.html)

## Record the capacity limit

Write down the revision, image versions, workload mix, dataset size, resource limits, moderation mode, pool sizes, worker count, measured rates and durations. Set latency and error targets before comparing runs. Report the highest sustained rate that meets those targets and keeps the publication queue stable, followed by the first rate that misses them. If every tested rate passes, report the highest measured rate as a lower bound. Note the first saturated resource or repeated wait and the evidence that identifies it.

If the real-moderation queue grows while run B stays stable, compare the model's throughput and CPU use with publication throughput. If both queues grow, inspect worker limits, storage latency, and publication transactions. If votes slow only when they converge on one round, check the round lock and summary refresh before increasing pool sizes. Repeat the representative workload after moving to Hetzner to check capacity under its actual limits.
