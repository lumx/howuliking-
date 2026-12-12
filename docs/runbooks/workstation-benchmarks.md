# Workstation benchmarks

Run load tests only on a disposable Linux installation with synthetic identities, storage and delivery fixtures. Keep the persistent beta isolated. [Capacity targets](../adr/in-progress/0001-workstation-beta-and-performance-testing.md#public-beta-release-gate) · [Resource limits](workstation-resource-budget.md) · [Previous measurements](../archive/workstation-performance.md)

## Repeat the Compose capacity tests

For a quick check run `scripts/workstation-capacity smoke`. Use `pool-compare`, `replicas` or `mixed-moderation` to vary one part of the workload. Check free ports and host resources first. [Compose profiles](../../config/benchmarks/compose-capacity/README.md)

## Start the stack and verify recovery

Use a fresh benchmark context and state directory. Confirm the selected host, image set and namespace before importing anything. The example uses single-node K3s with a local storage class. Keep credentials, PgDog, the primary, standby, Kratos admin and monitoring private. Apply migrations directly on the primary.

```sh
export BENCH_CONTEXT=your-disposable-k3s-context
scripts/workstation-bench init
BENCH_MODEL=true scripts/workstation-bench build
scripts/workstation-bench archive
sudo k3s ctr images import .data/workstation-bench/candidate-images.tar
scripts/workstation-bench lint
```

Fresh installations use a dedicated `kratos` PostgreSQL database and login on the core primary. The app and sender share `howuliking` behind PgDog. Optional Umami uses its own PostgreSQL. A release with an existing Kratos SQLite claim must keep `--set identityStore=sqlite` for in-place upgrades. Use a fresh disposable cluster and state directory to qualify the PostgreSQL configuration. Keep a matching database and identity backup for any live cutover.

## Prepare the Linux runner

For sustained traffic, resolve `api.bench.test`, `a.bench.test`, `b.bench.test`, `auth.bench.test`, `objects.bench.test` and `photos.objects.bench.test` to the ingress Service IP after installation. Use the loopback forward for smoke and fault tests. The launcher seeds the workload and configures the test CA. [Runner](../../scripts/beta-capacity.mjs)

### Repeat with application pods on Linux

Install the chart with the single-pod defaults. If switching from a native comparison, stop its processes first. The same seed, rates and metrics now measure the all-Linux placement.

```sh
ws=config/benchmarks/workstation/chart/values-workstation.yaml
bench_settings=nativeHost=,moderation=fixture,monitoring.enabled=true,tracing.enabled=true
scripts/workstation-bench install -f "$ws" --set "$bench_settings" --set api.a=1,api.b=0
# In a separate workstation terminal using the same BENCH_CONTEXT
scripts/workstation-bench forward
# Run smoke using the forward. For measure, resolve the names to the ingress Service IP.
scripts/workstation-bench smoke
scripts/workstation-bench measure > .data/workstation-bench/one-api.json
```

`smoke` checks the wiring in 30 seconds. `measure` seeds fresh identities and runs the 30-minute ballot, Activity and closed-result workload. It exits nonzero on a missed target. Record that outcome and inspect saturation even if the single pod misses the release target. Use the optional upload stream for mixed traffic and the fault fixture for controlled stalls. For the replica comparison, keep the same images, limits per pod, upstream pool, moderation, telemetry, offered load and warm-up. Start from an equivalent database snapshot or clean, migrated volumes for each measured topology. Preserve the first result outside the test volumes.

```sh
# Same context, images and bench_settings as the single-pod run
scripts/workstation-bench install -f "$ws" --set "$bench_settings" --set api.a=1,api.b=1
# Reopen the private port-forward if the cluster or ingress was recreated.
scripts/workstation-bench smoke
scripts/workstation-bench measure > .data/workstation-bench/two-api.json
# After collecting steady-state results, enable the delay fixture for the separate drill.
scripts/workstation-bench install -f "$ws" --set "$bench_settings" --set api.b=1,moderation=fault
scripts/workstation-bench faults
```

The default storage class must support a single Linux node with ReadWriteOnce volumes. Import the candidate archive on every node used for this workload. Build produces content-tagged image references in the private state directory. Keep those references with the run record. Compare the image IDs and chart version before collecting timings. Set the per-pod Kubernetes requests and limits with `api.resources` and `sender.resources`. The fault profile uses a one-second API termination grace period to interrupt a lease holder. Other profiles allow thirty seconds for a normal rollout. When upgrading a running rehearsal from the earlier JDBC session-isolation implementation, replace both APIs and recycle PgDog before starting the workload. This discards previously pooled sessions with a changed isolation level. Reopen the port-forward when an upgrade replaces the ingress pod. The fault runner creates a fresh audience, pauses standby replay, interrupts the primary and removes one API holding photo leases. It restores the test resources on exit. Switch to `--set moderation=model` for the real-model comparison. Set `sender.enqueue=true` and `sender.replicas=2` for the two-sender fixture. The node resource metrics service provides `kubectl top pods`. GlitchTip and synthetic Umami have independent release procedures. Exercise each API pod through private ingress using signed synthetic identities. Use a controllable moderator and staged-object read proxy for the fault run, with four photo workers per API and a fresh synthetic audience.

1. Prove an explicit PgDog read reaches the standby. Obtain a valid results ETag and visible Activity on both APIs. Pause WAL replay, block the viewer through the API, confirm the standby still lacks the block, then require both APIs to deny the conditional read and omit the private Activity.
2. Stop only the benchmark primary and require HTTP 503 from both readiness probes while both liveness probes still return HTTP 200. Restore it. From the return of the start command, time each instance through readiness, an authorized read and a fresh ballot. Fail if either takes over 60 seconds. Replay each ballot on the peer and reconcile the stored count. The JSON records outage detection and the start-command duration separately.
3. Stall eight staged JPEG reads, then eight moderation calls. In each case observe the occupied workers, zero checked-out connections on both Hikari pools, no idle database transaction, and a successful fresh vote and Activity read. Kill one API while it holds upload claims. Replay the same Sends on its peer, release the stall and allow the real two-minute leases to expire. Require eight completed jobs, one round, invitation and Activity item per Send, stable receipts, and readable approved photos before restoring the first API.

Collect the build revision, limits, timings and results before disposing of the namespace. Repeat with real CPU moderation and the same offered load.

## Run the workloads

### Find the capacity of each placement

Use the same migrated seed, CPU and memory budgets, pool limits, sender count, upload rate and warm-up for each run. A new run ID alone does not reset the database. Start at 25% and repeat at 50%, 75% and 100%.

```sh
scripts/workstation-bench smoke
scripts/workstation-bench measure --load-percent=25 --seconds=300 > .data/workstation-bench/a-25.json
```

Compare achieved rates, ballot and Activity p95, dropped iterations, queue age and failures with the [release gate](../adr/in-progress/0001-workstation-beta-and-performance-testing.md#public-beta-release-gate). Confirm the highest passing step for 30 minutes. Record the first failing step and bottleneck. A saturated generator gives a lower bound.

Use `--uploads-per-minute=12` to add signed uploads. Check both authenticated variants and reconciliation. Compare real CPU moderation and the private fixture at the same rate. Run deliberate stalls separately. Never expose the accepting fixture to testers.

## Exercise the push sender

Enable API enqueueing, Redis and a local-profile fixture worker in the synthetic namespace. Compare zero provider delay with 750 ms per batch. Scrape each native sender or pod independently and confirm both appear in Grafana when testing two senders.

Compare the Redis exporter and sender wake-ups in Grafana. Interrupt Redis only on a disposable fixture. Verify that polling drains committed work, wake-ups resume after recovery and device eligibility comes from PostgreSQL.

Register a distinct synthetic token per installation through the device API. Use `local-fixture-<uuid>` for success, `local-fixture-unregistered-<uuid>` for confirmed unregistration, `local-fixture-reject-<uuid>` for permanent rejection, and `local-fixture-retry-once-<uuid>` for a transient failure followed by acceptance. In a mixed batch, verify the first group drains, only the unregistered phones lose their binding, and only transient failures become due again. Compare full-batch `local_us` and `provider_us` with equal workload, warm-up and worker count. Record cold batches separately. [Sender P96 and resource gates](../adr/in-progress/0001-workstation-beta-and-performance-testing.md#push-sender-qualification)

To reproduce a crash between acceptance and acknowledgement, start a single delayed fixture worker with `LOGGING_LEVEL_APP_HOWULIKING_NOTIFICATIONS_FIXTURE=TRACE` and send one all-success batch. This local logger records each synthetic dispatch ID and outcome as the fixture returns. Keep it off for timing runs. During the delay, hold a row lock on one of its already-claimed deliveries in a separate primary transaction. Wait until PostgreSQL reports the worker’s acknowledgement delete waiting for that lock. Record the blocked acknowledgement’s database session ID. Kill the sender and terminate that specific blocked database session on the disposable primary before releasing the lock. A statement already received by PostgreSQL can otherwise finish after its client exits. Confirm all claimed rows remain, start a replacement and let the two-minute lease expire. Verify the same logical dispatches are attempted again and the queue drains. The integration test exercises the same boundary by interrupting acknowledgement and expiring the lease on its disposable database.

## Measure and profile

Record the revision, topology, replica counts, seed, offered and achieved load, errors and recovery times. Correlate API admission, Hikari, PgDog, PostgreSQL locks, storage latency, moderation and sender backlogs in [workstation telemetry](workstation-observability.md). Profile a repeatable window with Java Flight Recorder on the measured JVM. Keep raw captures private.

## Kubernetes rollout and scaling experiments

1. Establish the baseline on one K3s API pod using the same image, fresh equivalent seed, PgDog upstream budget, moderation mode, telemetry and offered load. Run one API topology at a time. Verify signed access, upload publication, per-pod scraping and primary-backed readiness through the benchmark ingress before collecting timings.
2. Repeat with two ready pods. Two is the maximum for this rehearsal. Start with API-only traffic, then repeat with uploads. Record per-pod CPU and memory, total Hikari capacity, active photo workers, PgDog checkout waits, PostgreSQL lock waits, publication backlog and the load generator’s dropped iterations. A growing DB lock wait or moderation queue identifies where to investigate before adding pods.
3. Roll a compatible API image under traffic one Deployment at a time. Use `kubectl --context "$BENCH_CONTEXT" -n howuliking-bench set image deploy/api-a api="$CANDIDATE_IMAGE"`, wait for its rollout and verify its named readiness before updating B. Reverse the sequence using the previous image for rollback. Reconcile the selected image in Helm afterwards. Each singleton Deployment uses Recreate, so its old pod terminates before the replacement starts during an upgrade. Separately delete a pod holding a photo lease and retry a ballot through its peer. Verify traffic reaches ready pods, each replay returns the original ballot receipt and each accepted upload publishes once. Interrupt the primary and check that readiness removes affected pods from routing while their restart counts stay stable. Use the [ADR 0004 latency, correctness and recovery gates](../adr/in-progress/0001-workstation-beta-and-performance-testing.md#public-beta-release-gate).
4. Keep replica counts fixed throughout each measurement. Compare the highest repeatable passing throughput and per-operation latency at identical offered load. If a second API leaves throughput flat while PgDog, PostgreSQL, storage or moderation queues grow, report that dependency as the next investigation. Profile before considering more replicas.

## Other scenarios

- [Optional Mac comparison and signed-device experiment](../archive/split-host-rehearsal.md) require an explicit request. Linux remains the normal backend.
- [Invited workstation media](application-chart.md#invited-workstation-media) uses private SeaweedFS behind Nginx. Use the [operator guide](README.md) for admission, backups and recovery.
- [Umami](umami.md) keeps synthetic and live measurement separate.
