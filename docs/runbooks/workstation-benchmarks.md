# Workstation beta and performance testing

Follow this runbook to prepare the workstation and collect the measurements described in [ADR 0001](../adr/0001-workstation-beta-and-performance-testing.md).

## Prepare the two environments

1. On the Linux Ryzen 9 5950X workstation (64 GB RAM, RTX 3090), install Docker Engine with Compose and prepare a Linux runner with the repository’s Node version, psql and JDK 25 profiling tools. Record the revision, image versions, disk/filesystem and available CPU and memory before each comparison. Schedule heavy runs outside tester sessions.
2. Use the checked-in project `howuliking-bench`. It has two Spring instances behind Nginx, PgDog, a PostgreSQL primary and streaming standby, Kratos/Mailpit, SeaweedFS object storage and a private moderation service. The workload runner joins its private network. PostgreSQL, objects, identity and telemetry use project-owned volumes. Keep run evidence outside those volumes. [Compose topology](../../compose.benchmark.yaml) · [Launcher](../../scripts/workstation-bench)
3. Use `SPRING_PROFILES_ACTIVE=dev` for production-like runs. Use private HTTPS origins trusted by the Linux runner and participating containers. Set `RATING_JDBC_URL` to PgDog and `RATING_MIGRATION_JDBC_URL` to the direct primary. Use the same signing, auth, and storage rules in both moderation runs. The signed storage hostname, including the bucket hostname for virtual-host addressing, must resolve from the Linux runner and backend containers. Pass the signed PUT URL and headers through without rewriting them. Use Mailpit and synthetic identities for benchmarks. Keep external push off in both environments. [Hosted profile settings](../../README.md#environment-profiles)
4. Bind benchmark Nginx and the signed-upload ingress to the private network. Allow the Linux runner to reach them and keep direct app ports, PgDog, PostgreSQL, the Kratos admin listener, and the moderation service private. Run migrations before application traffic starts. Check both app instances through Nginx and verify that `pg_is_in_recovery()` returns `false` on the primary and `true` on the standby. Exercise an explicit replica read through PgDog. With replay delayed, verify immediate read-after-write behavior and session revocation through both app instances. [PgDog routing](https://docs.pgdog.dev/features/load-balancer/manual-routing/)
5. Create a distinct beta project for real testers. Configure its own Kratos signing keys and SMTP, persistent S3-compatible storage with signed PUT enforcement and staging lifecycle cleanup, and encrypted off-host backups. Use a named Cloudflare Tunnel for public API and auth, with a phone-reachable HTTPS origin for staged uploads. Before inviting testers, verify a restore and run a low-volume smoke test from a phone on cellular through sign-in, background upload, publication, and voting. [Hosted configuration](../../README.md#environment-profiles) · [Backup retention](../../README.md#backup-retention)
6. Start the [observability Compose services](../../compose.observability.yaml) with the benchmark database and its own credentials. Set `APP_METRICS_TARGETS` to the comma-separated private addresses of both Spring instances. Mount a shared log directory read-only in Alloy and give each Spring instance its own `RATING_LOG_FILE` in that directory. Set `RATING_LOG_FILE_FORMAT=logstash`, `RATING_TRACING_EXPORT=true`, and the private `RATING_OTLP_TRACES_URL` for each instance. Sample the benchmark project once per minute using Docker stats filtered to its running container IDs. Capture runner CPU, memory and dropped iterations separately. Keep Alertmanager on Mailpit for synthetic tests. Start GlitchTip when testing mobile crash ingestion. [Telemetry settings and verification](../adr/0003-privacy-and-gdpr.md)

## Start the stack and verify recovery

From the repository root, use Docker Compose v2.24.4 or newer with a local engine, Bash, Python 3, Node 22.13 or newer, curl, OpenSSL 3 and JDK 25 on the host. The images supply psql and the JDK profiling tools inside the benchmark project.

```sh
scripts/workstation-bench init
scripts/workstation-bench build
scripts/workstation-bench up-fault
mkdir -p .data/benchmark-results
scripts/workstation-bench faults > ".data/benchmark-results/fault-$(date +%s).json"
scripts/workstation-bench down
```

`init` generates a project-specific CA, a TLS certificate valid for one year, a synthetic signing key and service credentials under the ignored, owner-only `.data/workstation-bench` directory. Repeated initialization preserves them. Build the API image again after changing the backend. Both instances run that image with the `dev` profile. Nginx exposes one loopback HTTPS port, 18443. The host probe resolves the private names itself and the containerized runner uses Compose DNS. The probe trusts only the project CA. To inspect the cluster, use `scripts/workstation-bench compose ps`.

`up-fault` starts a controllable moderation fixture and a private proxy for staged object reads. Signed uploads go to the real benchmark bucket. This mode exposes Spring metrics and skips the telemetry collectors. The fault command uses a fresh synthetic audience, eight uploads and four workers on each API. Keep the default worker count for this exercise. It checks the following in order.

1. Prove an explicit PgDog read reaches the standby. Obtain a valid results ETag and visible Activity on both APIs. Pause WAL replay, block the viewer through the API, confirm the standby still lacks the block, then require both APIs to deny the conditional read and omit the private Activity.
2. Stop only the benchmark primary and require HTTP 503 from both readiness probes. Restore it. From the return of the start command, time each instance through readiness, an authorized read and a fresh ballot. Fail if either takes over 60 seconds. Replay each ballot on the peer and reconcile the stored count. The JSON records outage detection and the start-command duration separately.
3. Stall eight staged JPEG reads, then eight moderation calls. In each case observe the occupied workers, zero checked-out connections on both Hikari pools, no idle database transaction, and a successful fresh vote and Activity read. Kill one API while it holds upload claims. Replay the same Sends on its peer, release the stall and allow the real two-minute leases to expire. Require eight completed jobs, one round, invitation and Activity item per Send, stable receipts, and readable approved photos before restoring the first API.

A failed assertion returns a nonzero exit status. The probe releases its gates and restores interrupted services on normal exits and handled interrupts. After an abrupt host or process loss, bring the project down, verify that the probe has stopped, remove the stale `.data/workstation-bench/faults.lock` directory if present and restart the fault stack. `down` retains its volumes. To discard a finished disposable dataset, first export the results, then use `scripts/workstation-bench compose --profile '*' down --volumes`. Recreate credentials together with fresh volumes if the certificate expires.

On the Linux workstation, `scripts/workstation-bench up` selects real CPU moderation and starts the telemetry stack. `up-fixture` selects fast moderation with the same telemetry and direct storage path. Bring the project down between modes. Prometheus, Grafana and Alertmanager listen on loopback ports 19091, 19300 and 19094. Both API log files are available to Alloy. The alerts in this project go to Mailpit. The readiness and fault commands do not start the sustained workload.

## Exercise the push sender

Build the benchmark images and start the fixture stack with `BENCH_PUSH_ENABLED=true ./scripts/workstation-bench up-fixture`. To add a 750 ms provider wait per batch, run the command below. Repeat with `BENCH_PUSH_PROVIDER_DELAY_MS=0` for the baseline. The fixture runs entirely inside the sender.

```sh
BENCH_PUSH_PROVIDER_DELAY_MS=750 ./scripts/workstation-bench compose --profile notifications up -d redis notification-service
```

For the two-replica measurement, scale the worker, then recreate Prometheus with both replica addresses. In the default benchmark project these are `howuliking-bench-notification-service-1:8081,howuliking-bench-notification-service-2:8081`. Set `BENCH_PUSH_ENABLED=true` and `NOTIFICATION_METRICS_TARGETS` to that list when running `./scripts/workstation-bench compose --profile metrics up -d --no-deps prometheus`. Confirm two healthy series in **Push notification delivery** before recording the run.

The push-enabled fixture enables the private Redis scrape. Check **Redis health and capacity** for one healthy exporter and Redis server. Record server CPU, peak RSS, command rate, expirations and evictions over the same window as sender cache read/fill P96, calls, failures and account lookup outcomes. On the disposable stack, stop Redis with a pending event. Verify that the exporter stays reachable, the Redis health warning fires after two minutes, and poll-driven claims drain while the sender stays ready. Restart Redis, allow a 30-second scrape and alert evaluation, then confirm recovery of the subscriber and cache fills. [Redis and sender signals](../adr/0005-push-notification-service.md#operating-the-sender)

Register a distinct synthetic token per installation through the device API. Use `local-fixture-<uuid>` for success, `local-fixture-unregistered-<uuid>` for confirmed unregistration, `local-fixture-reject-<uuid>` for permanent rejection, and `local-fixture-retry-once-<uuid>` for a transient failure followed by acceptance. In a mixed batch, verify the first group drains, only the unregistered phones lose their binding, and only transient failures become due again. Compare full-batch `local_us` and `provider_us` with equal workload, warm-up and worker count. Record cold batches separately. [Sender P96 and resource gates](../adr/0001-workstation-beta-and-performance-testing.md#push-sender-qualification)

To reproduce a crash between acceptance and acknowledgement, start a single delayed fixture worker with `BENCH_PUSH_FIXTURE_LOG_LEVEL=TRACE` and send one all-success batch. This local logger records each synthetic dispatch ID and outcome as the fixture returns. Keep it off for timing runs. During the delay, hold a row lock on one of its already-claimed deliveries in a separate primary transaction. Wait until PostgreSQL reports the worker’s acknowledgement delete waiting for that lock. Record the blocked acknowledgement’s database session ID. Kill the sender and terminate that specific blocked database session on the disposable primary before releasing the lock. A statement already received by PostgreSQL can otherwise finish after its client exits. Confirm all claimed rows remain, start a replacement and let the two-minute lease expire. Verify the same logical dispatches are attempted again and the queue drains. The integration test exercises the same boundary by interrupting acknowledgement and expiring the lease on its disposable database.

## Prepare the Linux runner

Run the seed and traffic generator on the workstation. The MacBook is for local development and short correctness checks. Keep those measurements separate from workstation results.

The launcher supplies the private API origin, synthetic issuer, signing key and CA to the runner. Seed a freshly migrated disposable database with a new run ID. Keep credentials and signed URLs out of results. Start the following separate measurement only during the scheduled Linux session. [Capacity runner](../../scripts/beta-capacity.mjs) · [Fixture SQL](../../scripts/fixtures/beta-capacity.sql) · [Smoke and full workloads](../../config/benchmarks/adr-0004.json)

```sh
set -o pipefail
mkdir -p .data/benchmark-results
bench_run="beta-$(date +%s)"
node scripts/beta-capacity.mjs seed "$bench_run" | scripts/workstation-bench compose exec -T postgres \
    env PGOPTIONS="-c search_path=howuliking" psql -Xq -U postgres -d howuliking
scripts/workstation-bench compose run --rm -T runner run "$bench_run" > ".data/benchmark-results/$bench_run.json"
```

For a 30-second wiring check, append `--smoke` after `"$bench_run"` on both the seed and runner commands. Use a new run ID for every measurement. The full seed prepares 144,000 eligible voter/round pairs, with each successive 100 ballots converging on one round, and 2,000 viewers who have already voted on closed rounds. The three independent streams measure fresh votes, visible notifications and conditional closed-result reads including response transfer. Before timing, the runner authenticates as the fixture host and checks the expected audience and zero recorded votes on every open round. After timing it reconciles each round’s recorded count with successful submissions. Each closed viewer must receive an ETag on its initial read and a 304 on unchanged conditional reads. Each stream records statuses, invalid responses, transport failures, drops, bytes and p50/p95/p99 in milliseconds. The exit status checks the traffic and latency targets in [ADR 0004](../adr/0004-closed-round-privacy-and-beta-capacity.md).

Run the mixed workload with the eight delayed uploads and telemetry described below. Seed approved photo objects for the upload and device scenarios. During a separate fault window, pause standby replay after an authorized viewer receives an ETag. Block that viewer through the API. Confirm the standby still lacks the block and both instances deny the old conditional request and omit private rows from Activity. Then interrupt and restore the disposable primary. Timestamp loss and return of readiness at both instances, and the first successful fresh vote and authorized read after restoration. Enforce the 60-second recovery gate separately from steady-state latency and error measurements. Check stored ballot counts against successful fresh votes and verify each upload publishes once.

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

1. Start from the same seeded snapshot or an equivalent fresh seed for each run. Warm the JVM, database, and model when present. Hold traffic at a steady rate long enough to see queue growth or recovery. Start with eight concurrent round uploads to reproduce the earlier regression, then step up the offered request and upload rates. Use a constant arrival rate for capacity runs and record dropped iterations and runner CPU use so load-generator saturation is visible.
2. Compare A and B with the same two app instances, dataset, rates, PgDog settings, and `RATING_PHOTO_WORKERS` (default four per instance). Compare four and eight Hikari connections per app instance using `RATING_DB_POOL_SIZE`. Keep the PgDog upstream budget fixed during that comparison and record it. Then vary one setting per run, such as one versus two app instances or worker concurrency. Model GPU mode and Hetzner-sized resource limits are separate runs.
3. During fault isolation, confirm that workers reach the delayed call. Verify that those workers hold zero checked-out database connections or open transactions during the delay and that vote and Activity requests still complete. Correlate Hikari, PostgreSQL, and worker timing to identify connections owned by upload work. Allow delayed work to recover and verify that each accepted Send produces at most one round and that the queue drains. In a separate smoke test, make moderation return an error and confirm the round stays unpublished until it can be screened successfully. [Upload worker](../../backend/src/main/java/app/howuliking/media/MediaUploadJob.java)

4. During a separate recovery run, interrupt one API instance after it claims a photo job and direct the retry to its peer. Let the lease expire, then reconcile the published round, invitations and Activity against the original Send. Repeat a ballot submission through the other instance and verify the original receipt and one counted ballot. Capture the transaction or lease state before and after recovery.

## Measure and profile

| Area | Record |
| --- | --- |
| Linux load generator | Offered and achieved throughput, p50/p95/p99 by operation, dropped iterations, and status counts. Count `429` separately from timeouts and `5xx`. |
| Uploads | Reservation latency, signed PUT latency and bytes, time from final PUT to publication, total Send-to-publication time, nonterminal jobs and age, completed jobs per second, retries, and failures. A `202` records a reservation. Count publication when the job returns `SUCCEEDED`. |
| Spring and PgDog | Per-instance CPU and heap, GC pauses, Hikari active and pending connections, checkout latency and timeouts, PgDog waiters, and checked-out upstream connections. Scrape Spring's private Prometheus endpoint with its configured bearer token. Keep the request, trace and mobile attempt IDs for representative slow and failed operations. |
| PostgreSQL | Connections, transaction ages, lock waits and blockers, query time and calls, WAL replay lag, and disk latency. Enable `pg_stat_statements` on the benchmark server and compare per-run counter deltas. Inspect slow plans against the disposable seed data. [PostgreSQL monitoring](https://www.postgresql.org/docs/17/monitoring-stats.html) · [Query statistics](https://www.postgresql.org/docs/17/pgstatstatements.html) |
| Storage and workstation | Storage request latency, errors, and throughput. Record host CPU, memory, disk, and NIC use and per-container stats. Record GPU use and memory only for the GPU variant. |

Capture JFR on the workstation during a repeatable steady-load window and export the recordings to the run directory. For attach-based profiling, use the Java 25 **JDK** as the runtime image for the benchmark container, with the same app jar, JVM flags, and container limits. The shipped runtime Dockerfile uses a JRE. Run the following on the workstation after setting `BENCH_APP_CONTAINER` to the Compose container ID of the app instance you want to measure. Use the Java process ID if an init wrapper takes PID `1`. Repeat for the second instance with a distinct output file.

```sh
docker exec "$BENCH_APP_CONTAINER" jcmd 1 JFR.start \
  name=benchmark settings=profile duration=120s filename=/tmp/benchmark.jfr
# After the recording ends, copy the result out of the container.
docker cp "${BENCH_APP_CONTAINER}:/tmp/benchmark.jfr" ./app-a.jfr
```

Use `jfr summary app-a.jfr` or JDK Mission Control on Linux. Compare JVM CPU, allocations, pauses, and blocking with the load, storage, and database metrics for that window. Keep profiled runs labeled so headline throughput comes from runs with the same diagnostics enabled. [JFR configuration](https://docs.oracle.com/en/java/javase/25/jfapi/flight-recorder-configurations.html) · [jcmd](https://docs.oracle.com/en/java/javase/25/docs/specs/man/jcmd.html)

## Compare PostgreSQL settings

Start with durable commits and disk-backed volumes. Size the planner’s cache estimate against the **database container** budget. Hold connection pools and worker counts fixed across trials. Enable `pg_stat_statements` (including the extension in the benchmark database) and `track_io_timing` for diagnostic runs. Collect aggregate counters by query ID and omit bind values.

Test WAL compression off versus LZ4 with five-minute checkpoints. Separately compare five- and fifteen-minute checkpoints at the same compression setting and WAL size. Run across multiple checkpoint cycles from equivalent seeds. Compare WAL bytes per successful vote, timed/requested checkpoints, disk writes, CPU, p95/p99 and crash recovery time. With concurrent votes and stalled uploads, capture transaction age, lock waits and pool checkout delays from both API instances. Use the fault and recovery gates above.

## Kubernetes rollout and scaling experiments

1. Record the two-API Compose baseline, including the first saturated resource. Switch API traffic to two K3s pods using the same image, fresh equivalent seed, PgDog upstream budget, moderation mode, telemetry and offered load. Run one API topology at a time. Verify signed access, upload publication, per-pod scraping and primary-backed readiness through the benchmark ingress before collecting timings.
2. Compare one, two and four ready pods where workstation headroom permits. Start with API-only traffic, then repeat with uploads. Record per-pod CPU and memory, total Hikari capacity, active photo workers, PgDog checkout waits, PostgreSQL lock waits, publication backlog and the load generator’s dropped iterations. A growing DB lock wait or moderation queue identifies where to investigate before adding pods.
3. Roll a compatible API version under traffic, then roll back. Separately delete a pod holding a photo lease and retry a ballot through its peer. Verify traffic reaches ready pods, each replay returns the original ballot receipt and each accepted upload publishes once. Interrupt the primary and check that readiness removes affected pods from routing while their restart counts stay stable. Use the [ADR 0004 latency, correctness and recovery gates](../adr/0004-closed-round-privacy-and-beta-capacity.md#public-beta-release-gate).
4. If fixed replicas demonstrate a gain, trial a bounded HorizontalPodAutoscaler with the observed safe replica ceiling and room for rollout surge. For a CPU-based trial, set pod CPU requests and verify resource metrics are available. Step load up and down and record time to readiness, p95, errors, queue recovery and scale-down behavior. Decide on production adoption from the measured benefit, rollout reliability and operating cost.

### Umami on the workstation

During ADR 0001 Phase 2, use the disposable K3s context and its default storage class. From the repository root, install the pinned community chart in a dedicated namespace and forward the UI to a loopback port. [Workstation values](../../config/benchmarks/workstation/umami-values.yaml) · [HelmForge chart](https://helmforge.dev/docs/charts/umami/)

```sh
helm install umami oci://ghcr.io/helmforgedev/helm/umami \
  --version 2.4.7 --namespace umami-bench --create-namespace \
  --values config/benchmarks/workstation/umami-values.yaml --wait
umami_deployment=$(kubectl -n umami-bench get deployment -l app.kubernetes.io/instance=umami -o name)
kubectl -n umami-bench port-forward "$umami_deployment" 3300:3000
```

Use the [benchmarking ADR](../adr/0001-workstation-beta-and-performance-testing.md#umami-helm-qualification) for the checks and evidence.

## Record the capacity limit

Write down the revision, image versions, workload mix, dataset size, resource limits, moderation mode, pool sizes, worker count, measured rates and durations. Set latency and error targets before comparing runs. Report the highest sustained rate that meets those targets and keeps the publication queue stable, followed by the first rate that misses them. If every tested rate passes, report the highest measured rate as a lower bound. Note the first saturated resource or repeated wait and the evidence that identifies it.

If the real-moderation queue grows while run B stays stable, compare the model's throughput and CPU use with publication throughput. If both queues grow, inspect worker limits, storage latency, and publication transactions. If votes slow only when they converge on one round, check the round lock and summary refresh before increasing pool sizes. Repeat the representative workload after moving to Hetzner to check capacity under its actual limits.

After each independent run, export the workload JSON, configuration and limits (with secrets removed), counter deltas and JFR recordings outside Compose volumes. Verify the evidence is readable, then remove only the benchmark project and its volumes. Recreate, migrate and reseed before the next comparison. Keep the same volumes when restarting services within a fault test.
