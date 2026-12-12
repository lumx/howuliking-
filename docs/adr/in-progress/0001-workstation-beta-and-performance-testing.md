# 0001 — Workstation beta hosting and performance testing

Decision recorded 21 November 2026.

## Decision

Use the Linux workstation for [development](../../../README.md#run-locally) and for isolated capacity tests. Keep the synthetic cluster, accounts, credentials, telemetry and fixtures separate from the persistent invited site. Run an optional Mac comparison only when explicitly requested.

Measure one Linux API pod with a fixture sender, then two at the same offered rate. Hold the seed, worker limits, pool budgets and warm-up fixed. Profile the load generator alongside the services and compare real CPU moderation with the private fixture separately. Use the [benchmark procedure](../../runbooks/workstation-benchmarks.md) for setup, workload and recovery checks.

The Linux tests below passed at the target rate. Finding the saturation ceiling and repeating trials from identical restored snapshots are separate capacity experiments. See [measurements](../../archive/workstation-performance.md) and [device acceptance](../done/0013-workstation-acceptance-and-store-review.md).

## Public beta release gate

Use two API instances behind Nginx and PgDog, a PostgreSQL primary and standby, telemetry enabled, and eight stalled uploads. For 30 minutes sustain **80 fresh ballots/second**, **160 Activity reads/second**, and **2,000 visible closed-round viewers** revalidating once per 15 seconds with staggered starts. Target vote p95 ≤ 500 ms, Activity p95 ≤ 300 ms, unexpected failures < 0.1% and zero dropped load-generator iterations. During fault exercises, authorization must stay current with replica replay paused. Readiness must fail while the primary is unavailable. Within 60 seconds of restoring the primary, both instances must serve authorized reads and fresh votes. Confirm exact replay, counts, and a draining upload queue after recovery. [Benchmark and verification procedure](../../runbooks/workstation-benchmarks.md)

On the two-pod synthetic fault profile with four photo workers per pod and the loopback fault port-forward ready, run `scripts/workstation-bench faults --sustained`. This runs the existing replay-lag and primary-recovery checks, then exercises the full 30-minute traffic profile while the fixture holds eight uploaded rounds unpublished. The report records both outstanding jobs and active moderation calls as normal timeouts and retries cycle. It finishes by checking lease takeover, exact publication and queue drain. For a separately placed Linux load generator, add `--runner /absolute/path/to/runner`. The executable runs the standard capacity generator at the supplied rates, writes its JSON to stdout, returns its exit code and stops its workload on termination.

Record the revision, machine, limits, offered and achieved rates, latency percentiles, errors, database and pool waits, queue age, response sizes and mobile memory for each run. Repeat the representative target-host measurements when moving to Hetzner. [Load profile](../../../config/benchmarks/adr-0004.json)

## Linux workstation measurements, 29 November 2026

Both Linux placements passed the full five-minute target with photo uploads. The higher-load two-pod trials ran on an otherwise quiet host. The full table identifies which earlier samples overlapped other work. [Completed workstation measurements](../done/workstation-and-privacy-evidence.md#linux-workstation-measurements-29-november-2026)

### Thirty minutes with eight stalled uploads

Two pods committed all 144,000 ballots and served all 288,000 Activity and 240,000 closed-result reads. Vote and Activity p95 were 5.4 ms and 3.0 ms. Both APIs recovered from a primary restart within 2.5 seconds. The surviving API published all eight uploads once. [Load, transaction and recovery evidence](../done/workstation-and-privacy-evidence.md#thirty-minutes-with-eight-stalled-uploads)

### API version rollout and rollback

Six of 322 requests initially returned 502. After allowing connections to drain before API shutdown, all 532 requests passed across four version changes. The original ballot and both photo variants survived. This fix is in the next chart release. [Failure and matched retest](../done/workstation-and-privacy-evidence.md#api-version-rollout-and-rollback)

## Umami Helm qualification

The disposable Helm installation retained its website and event across a database restart, expired the 91-day fixture and restored its archive without raw events or sessions. The signed API and dashboard agreed on all 120 consented events. Withdrawing consent removed them from both stores. [Completed workload and timings](../done/workstation-and-privacy-evidence.md#adr-0006-workstation-analytics-29-november-2026) · [Live measurement gates](../todo/0006-beta-product-analytics.md)

## Invite-only beta hosting

The [persistent workstation](../../runbooks/README.md#existing-persistent-k3d-beta) serves the invited beta. Keep its databases, media, keys and certificates independent of all test installations. Check the installed release and sender mode before making changes. [Promotion decision](../todo/0014-promote-the-running-workstation.md)

Use Cloudflare DNS for the tester domain. Route its public HTTPS API and Kratos hostnames through a named Cloudflare Tunnel on the planned Free tier to the restricted Nginx origin. On the workstation the phone sends signed photo PUTs through the restricted Nginx route to private SeaweedFS and reads approved photos through Spring. A later Hetzner installation would use a private bucket directly. The synthetic measurements use private test names and local object storage. Keep internal services private and use real moderation for tester uploads. The subsequent [promotion decision](../todo/0014-promote-the-running-workstation.md) keeps the first store release and larger beta on the qualified workstation. Its live photos use SSD-backed SeaweedFS. Keep the API and auth names across any later host move. [Cloudflare Tunnel](https://developers.cloudflare.com/tunnel/) · [Storage decision](../done/0002-private-beta-photo-storage.md)

### Workstation bring-up and first Android check

Start with one Linux API pod on single-node K3s for a wiring check. Keep the benchmark Nginx, identity store and signing keys in the private synthetic installation. Exercise the public route with a separately admitted synthetic account, a separate database and signer, closed registration and the restricted beta Nginx template. A private mail sink lets the operator verify code delivery during this check. The named tunnel routes only the public API and identity hosts to HTTPS on port 8443, verifies the matching origin certificate for each host and ends with a 404 catch-all. The API reaches JWKS and identity deletion on private port 9443. [Origin settings](../../runbooks/application-chart.md#invite-only-https-origin)

Build the internal Android `dev` variant with the two public HTTPS origins and the rehearsal signer. Match the package and signing certificate in the API’s Android association file. Install the APK directly with ADB on the emulator and use normal DNS, system TLS and a bundled JavaScript release. Exercise email-code sign-in, an authenticated profile read and session relaunch. Check an anonymous API request, closed registration and public denial of the admin and management paths from outside the cluster. Record the APK digest and distinguish the Android rehearsal signer from the eventual distribution signer. [Android HTTPS build](../../../scripts/android-https-apk) · [Device and admission checks](../todo/0008-beta-user-testing-and-release-evidence.md#engineering-and-release-gates)

Before admitting testers, verify signed uploads, closed registration, email, device behavior, backup recovery and the capacity gate. Use [site-specific settings](../../runbooks/application-chart.md#production-site-inputs).

## Consequences

The load generator shares CPU, memory and disk with the services. A saturated runner makes the measured rate a lower bound. Record per-process or cgroup usage and repeat with reserved runner CPU if contention obscures the server limit. The workstation can validate multi-instance behavior and replica routing, and exercise pod replacement. Host loss, cross-host storage recovery and network failover require independent failure domains. Before a later move to Hetzner, repeat a representative run with its intended limits and verify network, storage and recovery there.

## Push sender qualification

All 24 one- and two-sender trials passed. Three repetitions per condition covered immediate delivery, slow mixed responses, cache eviction and a Redis outage. Across 25,409 full batches, the highest per-trial local P96 was 258.215 ms against a 500 ms target. Provider wait was measured separately. With Redis offline the sender delivered exactly the ten eligible dispatches. After recovery the next three were delivered once. A separate two-minute two-API run published all 24 photo rounds and recorded 2,400 ballots while the sender processed 1,056 full batches. During 29.798 seconds of sender activity, 596 independent ballots committed and six photos published. [Combined run](../../archive/workstation-performance.md#combined-sender-and-photo-workload-29-november-2026) · [Linux sender measurements](../../archive/workstation-performance.md#linux-sender-measurements-29-november-2026)

Run this on the Linux workstation with the fixture provider, an isolated database and the existing mixed vote, Activity and photo workloads. Enable API enqueueing, shared Redis and a local-profile fixture worker in the synthetic namespace. The two APIs publish to the benchmark Redis. The worker uses the local sender profile. Register synthetic tokens beginning with `local-fixture-` through the normal device API. Capture the build SHA, limits, pool sizes and offered load. [Architecture and graph](../done/0005-push-notification-service.md) · [Benchmark runbook](../../runbooks/workstation-benchmarks.md)

| Experiment | Procedure and evidence |
| --- | --- |
| Baseline and burst | Measure API-only with push disabled, then replay the same workload with one worker. Warm the JVM. Seed 100 recipients with two eligible installations each, issue distinct rounds concurrently and include first ballots. Run steady traffic and bursts until at least 1,000 full batches complete. Keep partial batches separate. |
| Sender budget | Collect worker debug batch records from the worker pods. Compare exact ranks with the **Push notification delivery** dashboard’s 500 ms bucket and show the full-batch sample count on the same interval. Sort full-batch `local_us` samples and select nearest rank `ceil(0.96 × n)`. Pass at ≤ 500,000 µs for batches of 25. Also report sample size, p50/p95/p99, provider wait, API enqueue time and queue age separately. Compare equivalent successful, skipped and retried counts. |
| Resource cost | Repeat with Redis available and unavailable. Compare hint and poll wake-ups, claims and primary load on the two linked dashboards. Record throughput, worker and Redis peak RSS, CPU seconds per 1,000 dispatches, database calls and time from pg_stat_statements, Hikari/PgDog waits and age of oldest due work. Confirm API latency still meets its existing gate during sender backlog. |
| Consistency and recovery | Disconnect Pub/Sub during a committed event, pause a worker through lease expiry and restart Redis and verify hint delivery resumes. Change category preferences, rotate tokens, revoke a session, transfer an installation, block a sender and add a device after event creation. Verify the exact expected device set, that durable work drains and that changed access takes effect. Seed expired invites and votes and expect zero sends. |
| Slow provider and scaling | Start the benchmark sender with `NOTIFICATION_FIXTURE_DELAY_MS=750` and use the local fixture token prefixes in the runbook. Include accepted, unregistered, rejected and retry-once devices in the same batch. Kill a sender immediately after simulated acceptance in a separate run. Compare one and two worker processes with the same traffic by setting the workstation worker replica count to two. Record duplicate attempts by logical dispatch ID and verify partial successes stay acknowledged. Inspect primary transaction state during the delay and confirm provider time only moves the provider clock. |
| Decision | Repeat each condition at least three times, retain sample counts and raw redacted timings, and report the first saturated resource. Increase concurrency only when it improves sustained throughput and preserves primary and API budgets. Repeat representative tests after changing the queue, pool or batch size. |

During the two-replica run, point Prometheus at both individual sender addresses. Stop one replica and confirm its scrape alert fires while the other continues delivery. Stop all senders with pending work and verify the API reports increasing queue age. During a delayed send, correlate a signed API response’s trace ID through Loki to the worker trace and provider child. Repeat with telemetry enabled during resource measurements. [Dashboard and incident guide](../done/0005-push-notification-service.md#operating-the-sender)

The integration suite uses disposable PostgreSQL and Redis for lost hints, late token rotation, stale claims and a cleanup failure after a mixed response. It exercises a logical dump and restore with pending intents and verifies the first new event on the restored database. The workstation run establishes the capacity result. Physical-device arrival, taps and APNs/FCM delivery require a separate signed release rehearsal.
