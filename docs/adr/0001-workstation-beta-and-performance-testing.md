# 0001 — Workstation beta hosting and performance testing

**Status** Accepted · **Date** 2026-11-21 · **Updated** 2026-11-24

## Context

Earlier local tests showed that stalled photo uploads can affect unrelated API requests when workers hold database connections. The background upload flow releases those connections before calling storage or moderation. We need repeatable tests for that behavior, vote contention, and the capacity of each part of the stack before expanding the beta.

## Decision

Run workstation testing in two successive phases on the home Linux workstation (Ryzen 9 5950X, 64 GB RAM, RTX 3090). Both phases run the load generator, fault injection, telemetry and JVM profiling there. Keep the MacBook for short development checks within its existing resource limits. Schedule heavy runs outside beta tester sessions.

### Phase 1 — Workstation Helm capacity and transaction testing

Use the workstation Helm environment with private ingress, two stateless Spring Boot instances, PgDog, a PostgreSQL primary and streaming standby, Kratos, S3-compatible storage, OpenModerate and telemetry. Follow the [fault procedure](../runbooks/workstation-benchmarks.md#start-the-stack-and-verify-recovery). Run Flyway against the direct primary. Keep authorization, live results and read-after-write requests on the primary. Exercise replica routing with reads that tolerate lag.

Start each independent run from an equivalent synthetic seed. Keep project-owned data volumes through restarts and fault injection, then export the evidence before discarding the volumes. Compare API-only traffic with mixed voting, Activity, result reads and signed photo uploads. Compare CPU moderation with a fast private fixture. Trial the RTX 3090 separately if CPU inference limits publication.

**Completion evidence.** Reproduce the two-instance baseline and record sustained throughput, p95 latency, errors, runner drops and the first observed bottleneck, or the highest tested rate if no limit was reached. Stall uploads, pause replica replay and interrupt the primary. Reconcile ballots and publications after retries, verify current authorization and measure recovery against ADR 0004. Carry the workload, resource budgets and results into Phase 2. [Workloads and fault tests](../runbooks/workstation-benchmarks.md#run-the-workloads) · [Public beta release gate](0004-closed-round-privacy-and-beta-capacity.md#public-beta-release-gate)

### Phase 2 — Kubernetes scaling and recovery under load

Start with two API pods in a disposable single-node K3s cluster behind a private Service and ingress. Reuse the Phase 1 database, identity, storage, moderation and telemetry services over private endpoints. Match the API image, per-instance limits, seed and offered load for the initial comparison. Run Flyway once against the direct primary before rollout. Use primary-backed readiness for routing and process liveness for restarts. [K3s architecture](https://docs.k3s.io/architecture) · [Kubernetes Deployments](https://kubernetes.io/docs/concepts/workloads/controllers/deployment/)

Compare one, two and four ready pods as workstation capacity permits. Count Hikari connections and photo workers across all pods, including temporary pods during a rollout. Under traffic, roll forward and back, remove a pod holding a photo lease and interrupt the primary. Trial autoscaling only if fixed replicas demonstrate a gain and an observed metric reliably signals demand. [Horizontal Pod Autoscaling](https://kubernetes.io/docs/concepts/workloads/autoscaling/horizontal-pod-autoscale/)

**Completion evidence.** Compare each replica count with the two-pod baseline. Record the highest tested count that meets the latency and error targets within the database and worker budgets. Verify ballot retries return the original receipt, each accepted upload publishes once, and ready pods resume serving within the recovery target. Record any failed gate and the limiting resource. Use the results in the later Hetzner rehearsal and production orchestration decision. [Kubernetes experiments](../runbooks/workstation-benchmarks.md#kubernetes-rollout-and-scaling-experiments)

### Umami Helm qualification

Run the prepared Umami release during Phase 2 on the Linux workstation. Its bundled PostgreSQL instance owns a dedicated persistent volume. Use synthetic data and keep the chart checks pending until the workstation session. Record the chart and image versions, confirm a synthetic event appears in the dashboard, restart the database pod and verify the count persists. When exercising the analytics integration under load, record Umami and PostgreSQL CPU and memory alongside the existing API latency measurements. [Pinned install and workstation values](../runbooks/workstation-benchmarks.md#umami-on-the-workstation)

## Invite-only beta hosting

The repository includes the Helm chart and launcher for the synthetic rehearsal. Use them to repeat the two-pod run on the Linux workstation before admitting testers. The chart generates fixture identities, storage and a private test CA. Keep the live identity store, database, media and certificates separate. Complete the USB Android check and the live HTTPS and restore checks in the release sequence. [Helm chart](../../config/benchmarks/workstation/chart/Chart.yaml) · [Rehearsal and release gates](../workstation-beta-review.md#physical-android-and-the-workstation)

Expose public HTTPS API and Kratos hostnames through a named Cloudflare Tunnel on the Free plan. Keep internal services private and use real moderation for tester uploads. Move to Hetzner before opening the public beta. Keep the API and auth hostnames stable across the move. [Cloudflare Tunnel](https://developers.cloudflare.com/tunnel/)

## Consequences

The load generator shares CPU, memory and disk with the services. A saturated runner makes the measured rate a lower bound. Record per-process or cgroup usage and repeat with reserved runner CPU if contention obscures the server limit. The workstation can validate multi-instance behavior and replica routing, and exercise pod replacement. Host loss, cross-host storage recovery and network failover require independent failure domains. Repeat a representative run with the intended Hetzner resource limits and verify its network, storage, and recovery behavior before public rollout.

The [workstation benchmark runbook](../runbooks/workstation-benchmarks.md) covers setup, workloads, diagnostics, and the evidence to keep.

[ADR 0003](0003-privacy-and-gdpr.md) records the telemetry configuration, local verification and public beta checks. Local fixtures exercised eight stalled photo workers, multi-instance scraping, request-to-trace correlation and alert delivery. The wired workstation and Hetzner runs still need to measure vote and Activity p95, correlate photo reservations with storage and worker attempts, and verify alert delivery and memory limits under the mixed workload.

## Push sender qualification

Run this on the Linux workstation with the fixture provider, an isolated database and the existing mixed vote, Activity and photo workloads. Enable API enqueueing, shared Redis and a local-profile fixture worker in the synthetic namespace. The two APIs publish to the benchmark Redis. The worker uses the local sender profile. Register synthetic tokens beginning with `local-fixture-` through the normal device API. Capture the build SHA, limits, pool sizes and offered load. [Architecture and graph](0005-push-notification-service.md) · [Benchmark runbook](../runbooks/workstation-benchmarks.md)

| Experiment | Procedure and evidence |
| --- | --- |
| Baseline and burst | Measure API-only with push disabled, then replay the same workload with one worker. Warm the JVM. Seed 100 recipients with two eligible installations each, issue distinct rounds concurrently and include first ballots. Run steady traffic and bursts until at least 1,000 full batches complete. Keep partial batches separate. |
| Sender budget | Collect worker debug batch records from the worker pods. Compare exact ranks with the **Push notification delivery** dashboard’s 500 ms bucket and show the full-batch sample count on the same interval. Sort full-batch `local_us` samples and select nearest rank `ceil(0.96 × n)`. Pass at ≤ 500,000 µs for batches of 25. Also report sample size, p50/p95/p99, provider wait, API enqueue time and queue age separately. Compare equivalent successful, skipped and retried counts. |
| Resource cost | Repeat with warm keys, evicted keys and Redis unavailable. Compare cache read/fill P96, call counts, primary fallbacks, poll claims and server evictions on the two linked dashboards. Record throughput, worker and Redis peak RSS, CPU seconds per 1,000 dispatches, database calls and time from pg_stat_statements, Hikari/PgDog waits and age of oldest due work. Confirm API latency still meets its existing gate during sender backlog. |
| Consistency and recovery | Disconnect Pub/Sub during a committed event, pause a worker through lease expiry and restart Redis with an empty cache. Change category preferences, rotate tokens, revoke a session, transfer an installation, block a sender and add a device after event creation. Verify the exact expected device set, that durable work drains and that changed access takes effect. Seed expired invites and votes and expect zero sends. |
| Slow provider and scaling | Start the benchmark sender with `NOTIFICATION_FIXTURE_DELAY_MS=750` and use the local fixture token prefixes in the runbook. Include accepted, unregistered, rejected and retry-once devices in the same batch. Kill a sender immediately after simulated acceptance in a separate run. Compare one and two worker processes with the same traffic by setting the workstation worker replica count to two. Record duplicate attempts by logical dispatch ID and verify partial successes stay acknowledged. Inspect primary transaction state during the delay and confirm provider time only moves the provider clock. |
| Decision | Repeat each condition at least three times, retain sample counts and raw redacted timings, and report the first saturated resource. Increase concurrency only when it improves sustained throughput and preserves primary and API budgets. Repeat representative tests after changing the queue, pool or batch size. |

During the two-replica run, point Prometheus at both individual sender addresses. Stop one replica and confirm its scrape alert fires while the other continues delivery. Stop all senders with pending work and verify the API reports increasing queue age. During a delayed send, correlate a signed API response’s trace ID through Loki to the worker trace and provider child. Repeat with telemetry enabled during resource measurements. [Dashboard and incident guide](0005-push-notification-service.md#operating-the-sender)

The integration suite uses disposable PostgreSQL and Redis for lost hints, late token rotation, stale claims and a cleanup failure after a mixed response. It exercises a logical dump and restore with pending intents and verifies the first new event on the restored database. The workstation run establishes the capacity result. Physical-device arrival, taps and APNs/FCM delivery require a separate signed release rehearsal.

### Mac development evidence, 23 November 2026

A signed local API client submitted 33 distinct friend requests for one account with 25 registered fixture installations. One packaged sender, Redis, PgDog and a disposable PostgreSQL primary drained all 825 dispatches. The first 25-device batch took 45.7 ms of sender processing. Nearest-rank P96 across the next 32 full batches was 27.7 ms. In a separate cold-start smoke test, two sender containers started with a pending 25-device batch. One claimed all 25 and recorded 579 ms of local processing. With Redis stopped, the signed API accepted three further friend requests in a fresh environment and the worker recovered all six expected fixture deliveries for two installations. These samples exercise the service boundary and distinguish a cold process with backlog from warm handling. The mixed-load workstation run above supplies the capacity result.

A separate packaged-worker crash drill held the acknowledgement delete after the fixture accepted all 25 messages, killed the sender and terminated its blocked database session. After forcing the lease due on the disposable primary, a replacement sent the same 25 dispatch IDs and drained the queue. The single cold recovery batch recorded 212.5 ms of local processing and 755.0 ms in the provider call with a configured 750 ms delay and fixture tracing enabled. This exercises the two timers and the replay window. The sustained P96 gate remains open.
