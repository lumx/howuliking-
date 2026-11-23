# 0001 — Workstation beta hosting and performance testing

**Status** Accepted · **Date** 2026-11-21

## Context

Earlier local tests showed that stalled photo uploads can affect unrelated API requests when workers hold database connections. The background upload flow releases those connections before calling storage or moderation. We need repeatable tests for that behavior, vote contention, and the capacity of each part of the stack before expanding the beta.

## Decision

- Run the backend and its dependencies in Docker on the Ryzen 9 5950X workstation with 64 GB RAM and an RTX 3090. Run Nginx in front of two Spring Boot instances. Put PgDog between Spring and PostgreSQL, with one primary and one streaming read replica. Run Kratos, S3-compatible storage, and OpenModerate alongside them. Run Flyway against the primary directly. Keep authorization, live results, and read-after-write requests on the primary. Exercise replica routing with reads that can tolerate lag.
- Use the MacBook for signed smoke tests, load generation over wired LAN, and profile analysis. Record JVM profiles on the workstation. Keep performance tests in a separate Docker project with synthetic accounts and dedicated volumes and credentials. Beta and benchmark activity share the workstation's resources, so schedule heavy runs outside tester sessions.
- Run the same mixed workload with real CPU OpenModerate and with a fast private moderation fixture that accepts synthetic JPEGs. Both runs exercise signed uploads, storage, the worker queue, and publication. Run a separate API-only control to measure voting and reads without upload work. If CPU inference limits throughput, measure GPU-backed moderation as a separate variant.
- For the invite-only beta, expose public HTTPS API and Kratos hostnames through a named Cloudflare Tunnel on the Free plan. Keep internal services private and use real moderation for tester uploads. Move to Hetzner before opening the public beta. Keep the API and auth hostnames stable across the move. [Cloudflare Tunnel](https://developers.cloudflare.com/tunnel/)

## Consequences

Running the client on a separate machine keeps load generation out of the server's CPU and memory budget. The workstation can validate multi-instance behavior and replica routing, and both PostgreSQL nodes still share a failure domain. Repeat a representative run with the intended Hetzner resource limits and verify its network, storage, and recovery behavior before public rollout.

The [workstation benchmark runbook](../runbooks/workstation-benchmarks.md) covers setup, workloads, diagnostics, and the evidence to keep.

[ADR 0003](0003-privacy-and-gdpr.md) records the telemetry configuration, local verification and public beta checks. Local fixtures exercised eight stalled photo workers, multi-instance scraping, request-to-trace correlation and alert delivery. The wired workstation and Hetzner runs still need to measure vote and Activity p95, correlate photo reservations with storage and worker attempts, and verify alert delivery and memory limits under the mixed workload.

## Push sender qualification

Run this on the Linux workstation with the fixture provider, an isolated database and the existing mixed vote, Activity and photo workloads. Configure both benchmark APIs with `RATING_PUSH_ENABLED=true`. Add the Redis and local notification-service definitions from the repository Compose file to the isolated benchmark project and build the sender JAR before starting it. The two APIs publish to the benchmark Redis. The worker uses the local sender profile. Register synthetic tokens beginning with `local-fixture-` through the normal device API. Capture the build SHA, limits, pool sizes and offered load. [Architecture and graph](0005-push-notification-service.md) · [Benchmark runbook](../runbooks/workstation-benchmarks.md)

| Experiment | Procedure and evidence |
| --- | --- |
| Baseline and burst | Measure API-only with push disabled, then replay the same workload with one worker. Warm the JVM. Seed 100 recipients with two eligible installations each, issue distinct rounds concurrently and include first ballots. Run steady traffic and bursts until at least 1,000 full batches complete. Keep partial batches separate. |
| Sender budget | Collect worker debug batch records from Compose. Compare exact ranks with the **Push notification delivery** dashboard’s 500 ms bucket and show the full-batch sample count on the same interval. Sort full-batch `local_us` samples and select nearest rank `ceil(0.96 × n)`. Pass at ≤ 500,000 µs for batches of 25. Also report sample size, p50/p95/p99, provider wait, API enqueue time and queue age separately. Compare equivalent successful, skipped and retried counts. |
| Resource cost | Repeat with warm keys, evicted keys and Redis unavailable. Compare cache read/fill P96, call counts, primary fallbacks, poll claims and server evictions on the two linked dashboards. Record throughput, worker and Redis peak RSS, CPU seconds per 1,000 dispatches, database calls and time from pg_stat_statements, Hikari/PgDog waits and age of oldest due work. Confirm API latency still meets its existing gate during sender backlog. |
| Consistency and recovery | Disconnect Pub/Sub during a committed event, pause a worker through lease expiry and restart Redis with an empty cache. Change category preferences, rotate tokens, revoke a session, transfer an installation, block a sender and add a device after event creation. Verify the exact expected device set, that durable work drains and that changed access takes effect. Seed expired invites and votes and expect zero sends. |
| Slow provider and scaling | Start the benchmark sender with `NOTIFICATION_FIXTURE_DELAY_MS=750` and use the local fixture token prefixes in the runbook. Include accepted, unregistered, rejected and retry-once devices in the same batch. Kill a sender immediately after simulated acceptance in a separate run. Compare one and two worker processes with the same traffic using Compose `--scale notification-service=2`. Record duplicate attempts by logical dispatch ID and verify partial successes stay acknowledged. Inspect primary transaction state during the delay and confirm provider time only moves the provider clock. |
| Decision | Repeat each condition at least three times, retain sample counts and raw redacted timings, and report the first saturated resource. Increase concurrency only when it improves sustained throughput and preserves primary and API budgets. Repeat representative tests after changing the queue, pool or batch size. |

During the two-replica run, point Prometheus at both individual sender addresses. Stop one replica and confirm its scrape alert fires while the other continues delivery. Stop all senders with pending work and verify the API reports increasing queue age. During a delayed send, correlate a signed API response’s trace ID through Loki to the worker trace and provider child. Repeat with telemetry enabled during resource measurements. [Dashboard and incident guide](0005-push-notification-service.md#operating-the-sender)

The integration suite uses disposable PostgreSQL and Redis for lost hints, late token rotation, stale claims and a cleanup failure after a mixed response. It exercises a logical dump and restore with pending intents and verifies the first new event on the restored database. The workstation run establishes the capacity result. Physical-device arrival, taps and APNs/FCM delivery require a separate signed release rehearsal.

### Mac development evidence, 23 November 2026

A signed local API client submitted 33 distinct friend requests for one account with 25 registered fixture installations. One packaged sender, Redis, PgDog and a disposable PostgreSQL primary drained all 825 dispatches. The first 25-device batch took 45.7 ms of sender processing. Nearest-rank P96 across the next 32 full batches was 27.7 ms. In a separate cold-start smoke test, two sender containers started with a pending 25-device batch. One claimed all 25 and recorded 579 ms of local processing. With Redis stopped, the signed API accepted three further friend requests in a fresh environment and the worker recovered all six expected fixture deliveries for two installations. These samples exercise the service boundary and distinguish a cold process with backlog from warm handling. The mixed-load workstation run above supplies the capacity result.

A separate packaged-worker crash drill held the acknowledgement delete after the fixture accepted all 25 messages, killed the sender and terminated its blocked database session. After forcing the lease due on the disposable primary, a replacement sent the same 25 dispatch IDs and drained the queue. The single cold recovery batch recorded 212.5 ms of local processing and 755.0 ms in the provider call with a configured 750 ms delay and fixture tracing enabled. This exercises the two timers and the replay window. The sustained P96 gate remains open.
