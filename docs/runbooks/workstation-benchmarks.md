# Workstation benchmarks

Use a disposable Linux environment with private networking, synthetic data and fixture delivery. Keep the persistent beta and device tests separate. [Capacity targets](../adr/in-progress/0001-workstation-beta-and-performance-testing.md#public-beta-release-gate) · [Resource limits](workstation-resource-budget.md) · [Past results](../archive/workstation-performance.md)

For a quick Compose check, run `scripts/workstation-capacity smoke`. Use the [Compose profiles](../../config/benchmarks/compose-capacity/README.md) for pool, replica or moderation comparisons. Use the same checkout and JDK 25 for the drills below.

## Isolated rewrite

The primary backend uses V91. The isolated rewrite profile is for fresh synthetic fixtures with separate credentials, storage, Redis and signing keys. Disable external delivery. Do not attach this profile to a persistent release or restore beta data into it.

1. For a database-only comparison, run `./scripts/dev fast backend RewriteDatabaseTest RewriteFootprintTest RewriteApiTest RewriteLifecycleTest TemplateStorageRewriteTest RewriteTemplateBenchmarkTest RewriteVotingBenchmarkTest`. Testcontainers supplies PostgreSQL. Compare the benchmark lines in the matching Surefire XML reports. The tests check answer parity independently of timing.
2. For a standalone disposable project, use the packaged migration runner with the argument `rewrite` and explicit `RATING_REWRITE_JDBC_URL`, `RATING_REWRITE_USER` and `RATING_REWRITE_PASSWORD`. It replays the common migration chain and the [rewrite migrations](../../db-migrations/src/main/resources/db/rewrite) in version order with its own history in `howuliking_v2`. It refuses the named live database and a database containing the V1 schema. The normal runner excludes the rewrite directory. V89 adds a nullable lease on the existing photo sweep row in both histories. Apply migrations before starting the new media job.
3. For restricted roles, pre-create dedicated `rewrite_api`, `rewrite_sender` and `rewrite_moderation` roles in the isolated cluster. As schema owner apply [the explicit grants](../../db-migrations/src/main/resources/grants/rewrite.sql). Use the API role for local privacy executors. The sender has no legacy subscription reconciler. Follow the [local settings](../configuration.md#isolated-rewrite-settings) for API and mobile. Use the existing authenticated paged Activity and reviewer lists, partial preferences, and the new group, visibility and interaction operations.
4. For the disposable two-API capacity run, build the matching jars and fixture images per the [Compose prerequisites](../../config/benchmarks/compose-capacity/README.md). Preview with `CAPACITY_REWRITE=true scripts/workstation-capacity --validate config/benchmarks/compose-capacity/profiles/beta-sustained.conf`. After approval for a temporary stack, omit `--validate` to run. The overlay selects the isolated migrator, API and sender. The harness uses the disposable owner role and fixture delivery. It excludes the separate moderation model. Check the recorded schema, phase results, queue depth, WAL, table activity, summary parity and cleanup log. Verify the recorded project has no remaining containers, networks or volumes.
5. Stop the isolated project after rehearsal. Never point older writers at either converted schema. Follow the [V91 cutover procedure](workstation-postgres.md#template-interaction-reads) for persistent sites.

### Rewrite measurements

Synthetic PostgreSQL comparisons on 17 December 2026 used the working tree based on `1b7dc19`. These measurements exclude HTTP, authentication and external delivery. They do not establish end-to-end capacity.

| Comparison | Observation | Decision |
| --- | --- | --- |
| 1,001 accounts, 1,000 templates, five prompts each and one save, favourite and rating per template | V1 and V2 returned identical ordered prompts and interactions. Row writes fell from 18,002 to 4,001, relation growth from 3,768,320 to 1,187,840 bytes and WAL from 7,860,200 to 1,987,328 bytes. | Use the combined V2 representation. These bulk fixture costs include triggers and indexes. They do not predict whole-database savings. |
| Template counters, eight writers on one edition | Two striped runs reached 27,666–28,633 updates/s. Direct updates reached 4,207–4,219/s. | Keep 32 stripes. Direct writes also risk upgrading shared parent locks. |
| Top 21 of 5,000 editions, 50 changes | Matching results took 4.721 ms median live and 0.215 ms materialized. Concurrent refresh took 73.398 ms. | Keep the materialized ordering and live visibility checks. |
| 100 ballots, four writers, 80% on one round, three measured trials | Queued vote p95 was 8.89–9.04 ms, synchronous 19.29–21.32 ms and on-demand 9.67–10.05 ms. On-demand read p95 was 0.69–0.80 ms versus 0.09–0.12 ms queued. | Keep batched summaries and durable milestones. The queued design wrote roughly 305–309 kB of WAL per trial versus 270–275 kB on demand. |

The five retention schedules share one implementation and keep their original deadlines. Each batch commits separately and skips locked rows. Template compaction backs off from one to eight seconds when idle. Approved photo listing uses a one-minute lease and a revision check before advancing the cursor. Keep local workspace cleanup on every host.

## Check sustained load and recovery

Run these checks sequentially on the workstation. Use the [Compose prerequisites](../../config/benchmarks/compose-capacity/README.md) and keep external delivery disabled.

```sh
./scripts/dev backend:verify
scripts/analytics/test-recovery
scripts/workstation-capacity config/benchmarks/compose-capacity/profiles/beta-sustained.conf
```

The backend suite exercises the following failures in disposable containers.

- `PushQueueTest` pauses Redis and simulates a provider cooldown with 1,200 recipients. After 120 opt out, the replacement sender must deliver once to each remaining account and leave no pending work.
- `DataExportFlowTest` checks a lost upload response, partial storage deletion, identity failures and recovery on another worker. It also restores a logical backup, rebuilds the push audience and replays a later account deletion twice. Verify access revocation before cleanup and preservation of the unaffected account. `PushMigrationTest` checks registration cutoffs and suppressed deliveries across schema versions.
- The separate analytics drill checks excluded data and revocations. These checks cover application recovery. [Independent backup retrieval](workstation-security-handover.md) still requires a separate rehearsal.

For a separate recovery trial, prefix the capacity command with `CAPACITY_API_BALLOT_WAIT_MS=150 CAPACITY_REPLAY_BUSY_BALLOTS=true`. This bounds the wait for a ballot slot before taking a database connection. Check first attempts separately from retries. Require every offered ballot to reconcile after replay.

Evaluate the entire 30-minute phase, including the first minute. Compare offered and completed work, latency, failures, drops, verified ballots, summary mismatches, expected and accepted notifications, and final queue depth. Use `sql.txt` for aggregate statement costs and `resources.log` for pool waits and queue age. This single-primary profile cannot establish standby or failover behavior. Use the Kubernetes procedure below for the wider release gate.

## Prepare a fresh cluster

Check that the local K3s node and `BENCH_CONTEXT` identify the same disposable cluster. Image import targets the local node directly. Use a fresh private state directory and a storage class supporting ReadWriteOnce. Check [disk and memory requirements](application-chart.md#workstation-sizing) first.

```sh
export BENCH_CONTEXT=your-disposable-k3s-context
export BENCH_STATE_DIR=.data/workstation-bench
scripts/workstation-bench init
BENCH_MODEL=true scripts/workstation-bench build
scripts/workstation-bench archive
sudo k3s ctr images import "$BENCH_STATE_DIR/candidate-images.tar"
scripts/workstation-bench lint
ws=config/benchmarks/workstation/chart/values-workstation.yaml
scripts/workstation-bench install -f "$ws" --set moderation=fixture,api.b=0
```

The [launcher](../../scripts/workstation-bench) uses the `howuliking-bench` namespace and generated image tags. Keep the same state and overlay for upgrades. Fresh clusters use separate PostgreSQL databases for Kratos and the app. Older SQLite installations require `--set identityStore=sqlite` on upgrade.

## Compare one and two API pods

Resolve `api`, `a`, `b`, `auth`, `objects` and `photos.objects` under `bench.test` to the private ingress Service IP on the runner. For loopback smoke or fault checks, run `scripts/workstation-bench forward` in another terminal with the same context. Reopen it if ingress restarts. For loopback smoke, resolve those names to 127.0.0.1.

```sh
scripts/workstation-bench smoke
scripts/workstation-bench measure --load-percent=25 --seconds=300 > "$BENCH_STATE_DIR/one-api-25.json"
```

1. Increase load to 50%, 75% and 100%, saving each result separately. Confirm the highest passing step for 30 minutes. Plain `measure` runs the [full workload](../../config/benchmarks/adr-0004.json). A nonzero exit indicates a failed run.
2. Repeat after `scripts/workstation-bench install -f "$ws" --set moderation=fixture,api.b=1`. Restore an equivalent seed first. A new run ID leaves existing data intact. Keep images, warm-up, per-pod limits, shared PgDog budget and offered traffic fixed.
3. For photo traffic add `--uploads-per-minute=12`. Compare with `moderation=model` separately. Record revision, rates, p95, failures, retries and dropped iterations. Use [telemetry](workstation-observability.md) to identify generator, CPU, pool, storage or queue saturation.

## Measure sustained uploads

Use the [Compose prerequisites](../../config/benchmarks/compose-capacity/README.md) and the dedicated [media profile](../../config/benchmarks/compose-capacity/profiles/media-sustained.conf). Run `scripts/workstation-capacity --validate media-sustained` to validate the phases offline. On the isolated Linux workstation, run `scripts/workstation-capacity media-sustained` for signed uploads, publication, authorized reads and CPU OpenModerate at the reference mixed load. No GPU is required for this profile.

| Uploads/min | Duration | Scheduled photos | Cumulative reviews expected |
| ---: | ---: | ---: | ---: |
| 72 | 10 min | 720 | 720 |
| 120 | 10 min | 1,200 | 1,920 |
| 180 | 10 min | 1,800 | 3,720 |

Inspect each phase's `result.json` for publication p95, failure stages and ten-second windows. Check `photo_due` in `resources.log` for the due count and oldest delay in milliseconds. Each phase's `moderation.txt` records cumulative completions when the runner returns and after up to 30 one-second waits. Any remaining shortfall fails the run. A growing queue during the phase still warrants investigation. The signed flow repeats a single fixture. Use varied images for inference comparisons.

## Compare OCR and SingGuard

The [inference benchmark](../../backend/src/test/java/app/howuliking/media/MediaInferenceBenchmark.java) calls isolated loopback listeners with the production prompt and verdict parser. It does not publish photos. Use a disposable Linux environment, a new trial key and dedicated resources. Keep all input images, keys and transcripts outside the checkout and reports.

1. Export `INFERENCE_FIXTURES` as an absolute directory containing a private `api-key`, distinct synthetic prepared JPEGs and `labels.json` in the format below. Include at least two images, at least one with text. Keep the same varied set and order across trials. Use the exact expected OCR text with an empty string for no text.
2. Export `INFERENCE_HOLDOUT` as the absolute path to the frozen study's `inputs` directory. The [manifest](../../backend/src/test/resources/moderation-primary.csv) contains only filenames, digests, labels and archived decisions. Missing or changed inputs fail qualification.
3. Start a separate copy of the [pinned SingGuard runtime](application-chart.md#invited-workstation-media) with the trial key, `--host 127.0.0.1 --port 19443` and the [baseline flags](../../config/workstation/howuliking-visual-shadow.service). Map the candidate PP-OCRv5 CPU image's port 8090 to loopback 18090. For two independent OCR engines map a second copy to loopback 18091. Keep the aggregate CPU budget fixed.

```json
[
  {"file":"plain.jpg","verdict":"allow","text":""},
  {"file":"caption.jpg","verdict":"allow","text":"sample"}
]
```

```sh
backend/mvnw -B -ntp -pl backend -am test -Dsurefire.failIfNoSpecifiedTests=false \
  -Dtest=MediaInferenceBenchmark -Dinference.ocrSlots=1 -Dinference.tokens=48
```

Each candidate must match every synthetic verdict and every synthetic transcription on each OCR engine. SingGuard then replays all 235 primary full-size cases. Require zero incomplete responses, all 91 positives flagged, at most 9 false flags among 144 permitted images and the correct reason on all 31 sexual-activity cases and at least 58 of 60 injury cases. The visual dataset has no OCR ground truth.

The manifest uses revision `3d6a930a3177f7632196e9161021f1110ad711e8`, joining `moderation-holdout-sources.csv` to `moderation-holdout-results.csv` on primary image ID and full JPEG digest. It excludes the warm-up companion and eight ambiguous cases. The [offline regression test](../../backend/src/test/java/app/howuliking/media/ModerationHoldoutTest.java) checks both archived models. Replaying archived decisions tests the gate only.

After qualification the runner sends up to four concurrent OCR and SingGuard pairs at 72, 120 and 180 pairs/min for ten minutes each. Dropped, incomplete or incorrect responses fail the run. Use `-Dinference.rate=72` or `-Dinference.seconds=60` for diagnosis. Require the complete matrix before promotion. Reports include p50, p95, cache hits among known samples and tokens per second of reported prompt or generation time. A negative value means unavailable. Repeated inputs can inflate cache reuse. With two OCR engines the runner rotates fixture assignments each cycle so both engines see every image. Each arrival exercises one JPEG. A store-beta round also needs a separately checked thumbnail, OpenModerate, scanning and publication, so this rate alone cannot establish round capacity.

Change one setting per trial. Start with `OCR_INTRA_OP_THREADS=2` and compare 1 and 3. Compare two single-threaded containers with `-Dinference.ocrSlots=2`. For SingGuard verify Flash Attention selection, then compare `-fa on`, `-ctk q8_0 -ctv q8_0`, `-c 8192 -np 2` to retain the per-slot context, `--image-max-tokens 768` and `-Dinference.tokens=32` separately. Record the model and runtime revisions, flags, resource budget and aggregate results. The benchmark never changes deployed settings.

For store-beta uploads, use the photo backlog in `rating.beta.kpi` and the [upload timing panels](workstation-observability.md#photo-upload-timing). Compare `rating.photo.upload.dispatch.delay` by prior status with `rating.operation` for `photo.attempt` and `photo.pre_publish`. Dispatch delay measures the time from the scheduled attempt to the successful claim. It excludes intentional backoff. An `UPLOADING` claim can still be waiting for a client transfer. The pre-publication timer covers the parallel content checks for both variants together, excluding malware scans and object storage. Provider durations overlap, so adding them overstates elapsed time.

For observation and asynchronous review only, take the maximum of `rating.visual.inference.queued` across replicas per path. It counts due photos or avatars in the shared database, excluding active leases and future retries. Sum `rating.visual.inference.active` by provider for in-flight OCR and SingGuard calls. These measure application work. Compare them with dispatch delays, `rating.visual.shadow.tokens` and `rating.visual.shadow.inference`. For `rating.visual.shadow.cache`, a hit means at least one reused token. Divide hits by hits plus misses and report unknown timing coverage separately.

### RTX 3090 diagnostic run, 18 December 2026

The workstation ran a separate SingGuard 8B process with llama.cpp `b15ca93` and the [service flags](../../config/workstation/howuliking-visual-shadow.service) on CUDA0. Model and projector SHA-256 prefixes were `ad2843baa7ca9aef` and `ff5da3a40453be26`. The trials used one 4,096-token slot, a 48-token answer limit and the checkout's PP-OCR server on a local CPU image (`cdf1eeefb97c`, three ONNX threads, three CPUs, 3 GiB). The live service remained running. Use these results to select candidates for longer trials.

The [replay](../../backend/src/test/java/app/howuliking/media/MediaInferenceBenchmark.java) used 24 distinct synthetic JPEGs with known text and 15 seconds per rate. All three image caps detected 91 of 91 positives on the 235-image holdout, returned every verdict and assigned the correct reason on 31 of 31 sexual-activity cases and 58 of 60 injury cases. False flags are out of 144 allowed images.

| Image token cap | False flags | SingGuard p50 / p95 at 72 per minute | Completed at 120 per minute | Completed at 180 per minute |
| --- | ---: | ---: | ---: | ---: |
| 1,024 | 9 | 680 / 730 ms | 27/30 | 28/45 |
| 768 | 9 | 516 / 572 ms | 30/30 | 33/45 |
| 512 | 7 | 376 / 393 ms | 30/30 | 45/45 |

A second 512-token replay reproduced the holdout totals. At 180 arrivals per minute for 120 seconds, the runner dropped 18 of 360 pairs. All 342 admitted pairs matched. SingGuard p50 / p95 reached 1,227 / 1,389 ms and OCR reached 207 / 292 ms. The 15-second run hid this overload. No candidate qualified for promotion.

A separate timing test sent a main JPEG and a 160 px blank crop concurrently to both providers. At one round in flight, the median time to finish all four calls was 811, 619 and 484 ms respectively. The same 1,024-token test with two OCR threads took 803 ms. Keep OCR quality checks separate. Earlier stylized captions produced transcription errors across thread counts. These repeated synthetic crops do not measure text recognition on real thumbnails or end-to-end publication.

### Store-beta upload timing, 18 December 2026

A separate local test at `10f00de` with the upload changes reserved a private round through Spring MVC, transferred a 1,440 × 1,080 synthetic JPEG by signed PUT, polled status every 50 ms, then fetched the main image and generated thumbnail as the recipient. Each success also had to deny an unrelated account, keep the upload status private to the sender and return the same round on replay. The test used one API worker, test JWTs, PostgreSQL, S3Mock, OpenModerate 1.1.6, PP-OCRv5 with two threads and a separate SingGuard process. In a disposable checkout the provider addresses pointed to loopback. A protocol simulator checked the scanner stream and returned a clean response. These times exclude real malware analysis, the public network, mobile rendering and client polling delays.

Each row covers 16 sequential uploads with staggered starts after warm-up. Times run from the PUT acknowledgement to the first successful status response. With 16 samples the nearest-rank p95 is the slowest sample. Each configuration also included a separate delayed transfer.

| Image tokens | Worker poll | Scanner socket | Median | p95 | Median content checks |
| ---: | ---: | --- | ---: | ---: | ---: |
| 1,024 | 1,000 ms | Default | 1,402 ms | 1,889 ms | 802 ms |
| 512 | 1,000 ms | Default | 1,073 ms | 1,540 ms | 493 ms |
| 512 | 250 ms | Default | 748 ms | 863 ms | 509 ms |
| 512 | 250 ms | TCP_NODELAY | 698 ms | 810 ms | 512 ms |

Across five runs including a preliminary run without staggered starts, all 90 allowed uploads completed. Three more uploads contained a synthetic prohibited phrase. All three failed with no published asset, round, recipient or completion count. The scanner exchange fell from 42 ms to about 2 ms with `TCP_NODELAY`. Recheck that cost with a real scanner. Waiting 1.2 seconds to start the PUT still left 1.8–3.4 seconds after acknowledgement because an early worker claim can schedule a retry. The 250 ms poll costs up to four times as many idle claims per worker. Neither that interval nor the 512-token cap was promoted.

### Upload worker wake-ups, 18 December 2026

A separate dispatch test used one worker, Spring MVC, PostgreSQL, S3Mock, a synthetic 720 × 720 JPEG and stubbed moderation. Status was sampled every 50 ms. The two runs at `10f00de` compared the previous one-second sweep with local wake-ups and a five-second recovery sweep. The table excludes one warm-up per run and measures PUT acknowledgement to successful status. These timings exclude model inference and real malware scanning.

| Delay before PUT | Samples per run | Previous median | Wake-up median | Previous maximum | Wake-up maximum |
| --- | ---: | ---: | ---: | ---: | ---: |
| None | 12 | 453 ms | 217 ms | 945 ms | 270 ms |
| 1.2 seconds | 5 | 2,392 ms | 213 ms | 2,700 ms | 215 ms |

The default idle sweep rate falls from 60 to 12 per minute per instance. Staging GETs rose from 23 to 33 per 18 uploads including warm-up. Compare the `waiting_for_transfer` outcome on `rating.photo.jobs` with provider retries. Watch storage traffic alongside claim delay, queue age and completion time. With recovery set to 60 seconds, all 18 transfers delayed by zero to 1.6 seconds completed within 437 ms of PUT acknowledgement with zero provider retries.

An isolated SeaweedFS 4.55 webhook trial delivered all 12 staging PUTs with bearer authentication. One deliberate 503 produced a retry about 845 ms later. A write outside staging and a delete produced no callbacks. Some notifications preceded PUT acknowledgement. The application does not depend on a webhook. Any future receiver should authenticate the sender, treat duplicate notifications as wake-ups and retain leased object verification and recovery.

### Private webhook and Redis Streams, 18 December 2026

A disposable test checkout at `10f00de` with the worker changes used the pinned SeaweedFS 4.55 binary, signed S3 PUTs, Spring MVC with synthetic JWTs, PostgreSQL 17 and one worker. A generated 720 × 720 JPEG went through the authenticated reservation, staging, checksum verification, thumbnail generation and round publication paths. The test stubbed OpenModerate and excluded GPU inference, external malware scanning, ingress and the mobile network. Other builds ran on the host. Treat these small samples as dispatch comparisons, not capacity estimates.

Each row covers 32 successful rounds after two warm-ups. Sequential transfers waited 0, 200, 400 or 600 ms after reservation in rotation. Bursts used four groups of eight concurrent PUTs after 220 ms. Times run from PUT acknowledgement to the first successful status sampled every 50 ms. Differences below that sampling interval cannot establish a speed advantage.

| Workload and delivery | Median | p95 | Upload SQL calls | Claim calls | Upload rows updated | Total SQL execution | WAL bytes |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Sequential adaptive polling | 417.5 ms | 429 ms | 658 | 134 | 194 | 151.12 ms | 263,848 |
| Sequential direct webhook | 55 ms | 57 ms | 387 | 66 | 128 | 126.56 ms | 231,688 |
| Sequential webhook via Redis | 55 ms | 58 ms | 387 | 66 | 128 | 131.52 ms | 232,619 |
| Burst adaptive polling | 425 ms | 579 ms | 651 | 74 | 192 | 157.96 ms | 269,504 |
| Burst direct webhook | 160.5 ms | 333 ms | 446 | 36 | 156 | 138.02 ms | 254,409 |
| Burst webhook via Redis | 160.5 ms | 271 ms | 439 | 36 | 156 | 130.80 ms | 249,084 |

For a repeat, preload `pg_stat_statements` on a disposable primary and reset it only there after warm-up. Filter to the test database. Sum calls on statements referencing `media_uploads`, including status requests. Count claim statements with `SKIP LOCKED` and sum affected rows for statements containing `UPDATE media_uploads`. Total execution time and WAL cover the whole test database, including background jobs. Execution time is cumulative SQL time, not CPU utilization. Sequential staging GETs including warm-ups fell from 67 to 34 and burst GETs from 70 to 34.

The Redis 8.10.1 test adapter appended the upload ID with `XADD`, dispatched from one blocking `XREADGROUP` consumer and acknowledged after the same database operation. All 34 events per run were acknowledged with none pending. The first implementation marked every reservation due before claiming it, changing 160 rows in either sequential webhook run. Claiming immediately when a slot is free saved one update per upload. Busy workers still queue the reservation. Direct delivery kept the same median and write count as Redis in both final workloads, so the [shipping path](application-chart.md#internal-upload-webhook) uses direct delivery. The Redis adapter was confined to the experiment.

Run `./scripts/dev fast backend UploadWebhookTest UploadWebhookFlowTest PrePublishFlowTest MediaUploadJobTest` for the repeatable receiver, recovery, authorization and lease checks. The flow test uses S3Mock and supplies the callback explicitly. Run `python3 scripts/test-workstation-upload-webhook.py` with Helm on PATH for the private service, secret references and network policy.

## Verify recovery

**The fault test interrupts the primary and an API.** Recheck the disposable context and loopback forward. Keep sustained workload DNS pointed at ingress.

```sh
scripts/workstation-bench install -f "$ws" --set moderation=fault,api.b=1,api.photoWorkers=4
scripts/workstation-bench faults --sustained
```

The [fault runner](../../scripts/benchmark-faults.mjs) checks access denial during replica lag, readiness and recovery during primary loss, and lease takeover without duplicate publication. Omit `--sustained` for the shorter drill. The [release gate](../adr/in-progress/0001-workstation-beta-and-performance-testing.md#public-beta-release-gate) requires the sustained run.

The sustained phase checks eight unpublished uploads, active moderation calls and the standby receiver about every 15 seconds. The receiver must be streaming with replay enabled in every sample. Allowing for command latency, require at least 60 samples over 30 minutes. Active calls can fall to zero between retries, but a run with no observed active calls fails. Rerun older reports that lack `streamingSamples`.

The primary recovery step restarts the original primary. A promotion drill also needs a disposable primary and standby with separate data volumes. While traffic continues, record replay lag, fence the former writer, confirm both APIs are live but unready, promote the standby and direct PgDog to the new writer. Keep the old writer fenced. Check both APIs for readiness, authorized reads, revoked access, new votes and cross-instance replay. Before retrying uncertain writes, compare every acknowledged ballot and its submission timestamp with the promoted database. Report outage responses separately from steady traffic. Release the eight uploads and check for duplicate publications, invitations and outstanding work. Rebuild a standby from the new timeline before another failover drill.

For a separate upgrade drill, roll one compatible API image at a time. Wait for readiness before replacing its peer. Verify ballot replays and upload counts. Roll back in reverse order and reconcile the chosen image in Helm.

## Exercise the push sender

Use `moderation=fixture` and `sender.enqueue=true`. Vary `sender.replicas` between 1 and 2 and `sender.delayMs` between 0 and 750. Scrape each sender independently. Follow the [sender qualification matrix](../adr/in-progress/0001-workstation-beta-and-performance-testing.md#push-sender-qualification) for timing, Redis loss and recovery.

Register a unique synthetic token per installation through the device API. Check a mixed batch against the [fixture implementation](../../notification-service/src/main/java/app/howuliking/notifications/FixturePushGateway.java).

| Token prefix | Expected result |
| --- | --- |
| `local-fixture-<uuid>` | Accepted |
| `local-fixture-unregistered-` | Remove the affected binding |
| `local-fixture-reject-` | Permanent rejection |
| `local-fixture-retry-once-` | Retry once, then accept |

[Detailed acknowledgement interruption drill](https://github.com/lumx/howuliking-/blob/3d6a930a3177f7632196e9161021f1110ad711e8/docs/runbooks/workstation-benchmarks.md#exercise-the-push-sender) · [Signed device checks](android-push-release-check.md#device-rehearsal)
