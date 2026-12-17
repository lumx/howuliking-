# Workstation Compose capacity tests

Run from the repository with Linux, a local Docker Engine, Docker Compose 2.24.4 or newer, Node.js 22.13 or newer, Python 3, OpenSSL, and the repository's built JARs. Build the JARs using JDK 25. Prepare the local images if they are missing.

```sh
backend/mvnw -B -ntp -f pom.xml -DskipTests package
docker compose build migrate api postgres redis s3mock auth-ingress
docker compose pull pgdog

scripts/workstation-capacity smoke
scripts/workstation-capacity pool-compare
scripts/workstation-capacity replicas
```

To reproduce the three-replica reference run, use `scripts/workstation-capacity mixed-moderation`. This starts three API replicas, one fixture sender, a moderation worker and CPU OpenModerate in the disposable project. Build the image with `docker compose --profile moderation build openmoderate` or set `CAPACITY_MODEL_IMAGE` to an existing local CPU image. After a warm-up, the profile runs 30 seconds at the baseline load with six photo uploads. Check the per-phase response codes and latency, notification counts, ballot reconciliation and final `moderation.txt`. A successful short run does not establish sustained capacity.

For [sustained media tests](../../../docs/runbooks/workstation-benchmarks.md#measure-sustained-uploads), check the schedule with `scripts/workstation-capacity --validate media-sustained`. Run `scripts/workstation-capacity media-sustained` on the same isolated topology for ten minutes each at 72, 120 and 180 signed uploads per minute. Check the per-phase review totals and backlog alongside publication latency.

Compare separate API builds with the same profile by passing each saved JAR in turn.

```sh
CAPACITY_API_JAR=/path/to/baseline.jar scripts/workstation-capacity config/benchmarks/compose-capacity/profiles/ballot-locks.conf
CAPACITY_API_JAR=/path/to/candidate.jar scripts/workstation-capacity config/benchmarks/compose-capacity/profiles/ballot-locks.conf
```

The [ballot-lock profile](profiles/ballot-locks.conf) warms four APIs and two senders, then runs 4×, 6×, and 8× concentrated voting with a 16-slot shared PgDog pool. Make each mounted JAR readable by its nonroot container user, including the migration runner and notification worker. The [summary-batching profile](profiles/summary-batching.conf) uses a full minute at 8× and adds a spread-vote phase to check freshness across many active rounds.

The runner creates a new Compose project, starts a synthetic PostgreSQL database and fixture sender, and removes its containers and volumes when it exits. It uses loopback for the load runner, separate local signing keys, and a local S3 mock. The run exercises signed uploads and fixture push queue delivery. Firebase, Cloudflare and the live database receive no traffic from this test.

## Compare Java limits

On the isolated Linux workstation, run the same warm-up and measurement with two APIs, one fixture sender and a shared PgDog pool of 16. Repeat each case and compare p95/p99 latency, checkout waits, errors, memory peaks and queue drain before changing the deployed limits.

```sh
for pool in 16 12 8; do
  HIKARI_TEST_POOL=$pool scripts/workstation-capacity hikari-compare
done
CAPACITY_API_HEAP_PERCENT=45 scripts/workstation-capacity hikari-compare
```

The heap trial uses the baseline 16 connections and changes only the maximum heap percentage from 55 to 45. Keep the CPU assignment and container memory limit fixed.

## Change a profile

Copy and edit a profile, then pass its path to the script. Profiles are trusted Bash files. [Smoke](profiles/smoke.conf) · [Pool comparison](profiles/pool-compare.conf) · [Replica ladder](profiles/replicas.conf)

```sh
cp config/benchmarks/compose-capacity/profiles/pool-compare.conf /tmp/capacity.conf
scripts/workstation-capacity /tmp/capacity.conf
```

Each row sets the phase name, API replicas, sender replicas, shared PgDog pool, load percentage, duration in seconds, photos per minute and ballot order. Use durations that are multiples of 15 seconds and choose a photo rate that schedules a whole number of photos. A 100% phase offers 80 ballots/s, 160 Activity requests/s and 2,000 closed-round viewers polling every 15 seconds. Concentrated votes fill one round at a time. Interleaved votes rotate among open rounds.

Use phase rows for warm-up and measurement. The same processes and database persist between phases in a run. Each phase seeds a fresh cohort and refreshes PostgreSQL planner statistics on the seeded tables before measurement. The shipped comparison holds replica counts and Java pools fixed while changing PgDog from 16 to 32. The fixture API and senders use one shared upstream login. The live deployment budgets separate PgDog logins.

Set `CAPACITY_CPUSET=none CAPACITY_RUNNER_CPUSET=none` on a machine without the workstation's CPU numbering, or edit the CPU lists in your profile. Set `CAPACITY_API_POOL`, `CAPACITY_SENDER_POOL` or `CAPACITY_FIXTURE_DEVICES` in the profile to change Java checkout limits and synthetic device counts. Set `CAPACITY_PHOTO_WORKERS`, `CAPACITY_PHOTO_POLL_MS`, `CAPACITY_POSTGRES_MEMORY`, `CAPACITY_SHARED_BUFFERS` or `CAPACITY_CACHE_SIZE` there to vary the corresponding service settings.

## Abrupt API bursts

The [abrupt profile](profiles/abrupt.conf) goes directly from 1× to 8× with four API replicas and two senders, then returns to 1× to check recovery. The [sustained burst profile](profiles/abrupt-sustained.conf) holds 8× for three minutes with interleaved votes to measure tally queue age. The [photo burst profile](profiles/photo-burst.conf) schedules 60 signed dual-variant photos per minute alongside 4× mixed traffic. Use the same profile to compare saved API JARs. The default per-replica caps are 32 total requests, 20 reads, and eight ballot submissions. Set `CAPACITY_API_MAX_IN_FLIGHT`, `CAPACITY_API_MAX_READS`, `CAPACITY_API_MAX_BALLOTS` or `CAPACITY_API_MAX_WRITES` to test another allocation. The ordinary-write cap defaults to 12.

To test bounded waiting before JDBC, set `CAPACITY_API_READ_WAIT_MS` and `CAPACITY_API_BALLOT_WAIT_MS`. Both default to zero. To reproduce the [12 December 2026 two-replica trial](https://github.com/lumx/howuliking-/actions/runs/48961296118/attempts/2), set both to 750 ms and use [beta-sustained.conf](profiles/beta-sustained.conf). That trial missed the error and dropped-iteration targets during the first 50 seconds. Include those windows when assessing the result. Use `CAPACITY_ROUND_SUMMARY_BATCH_SIZE` to change how many distinct rounds the worker claims in a transaction. The default is 24. Use 16 to reproduce the prior control. Set `CAPACITY_REPORT_DIR` to a directory on the HDD to store the phase logs, metrics and reports there.

Set `CAPACITY_REPLAY_BUSY_BALLOTS=true` to replay explicitly refused ballots after each phase. The runner waits for the response delay, uses the original scores, and paces the replay at the baseline ballot rate. It keeps first-attempt outcomes separate. With replay enabled the phase fails if even one offered ballot is missing from the final saved tally, including a failed retry. The normal first-attempt limits still apply.

## Initial round opens and warming

Run the [round-open profile](profiles/round-open.conf) with `CAPACITY_ROUND_OPEN=separate` and again with `CAPACITY_ROUND_OPEN=bundled`. These modes replace closed-results polls with cold screen opens for already-voted recipients. The runner verifies the receipt and tally, and counts the actual requests used per batch of opens.

Compare the [direct abrupt profile](profiles/abrupt.conf) with [pre-warmed abrupt](profiles/abrupt-prewarmed.conf) on the same artifacts and runner. The latter runs a 4× warm-up before returning to 1× and then jumping to 8×. Use the first ten-second window and 1× recovery to evaluate the effect of warming.

## Replica headroom with a populated feed

The [replica-headroom profile](profiles/replica-headroom.conf) compares fixed-load phases and an abrupt step after warming. Run it in two fresh projects with the same API, migration and sender JARs and the same CPU allocation.

```sh
CAPACITY_REPLICAS=4 CAPACITY_REPLAY_BUSY_BALLOTS=true scripts/workstation-capacity config/benchmarks/compose-capacity/profiles/replica-headroom.conf
CAPACITY_REPLICAS=6 CAPACITY_REPLAY_BUSY_BALLOTS=true scripts/workstation-capacity config/benchmarks/compose-capacity/profiles/replica-headroom.conf
```

Set `CAPACITY_API_JAR`, `CAPACITY_MIGRATION_JAR` and `CAPACITY_SENDER_JAR` to compare pinned release artifacts. The runner records all three SHA-256 values. `CAPACITY_ACTIVITY_HISTORY` controls how many older closed invitations each synthetic viewer receives. It defaults to 48 in this profile and zero in other profiles.

## Conditional Activity reads

Use the [Activity revalidation profile](profiles/activity-revalidation.conf) to compare API artifacts with populated feeds and conditional requests. The driver holds the last ETag for each viewer and sends it on subsequent reads with the mobile feed options. It tracks 200, 304, transferred bytes and other request outcomes separately. Set `CAPACITY_ACTIVITY_REVALIDATE=true` to enable this traffic in other profiles.

```sh
CAPACITY_REPLAY_BUSY_BALLOTS=true scripts/workstation-capacity config/benchmarks/compose-capacity/profiles/activity-revalidation.conf
```

Run once per API JAR and keep the migration and sender JARs fixed.

## Repeated 4× transitions

The [Activity transition profile](profiles/activity-transition.conf) repeats the same short jump from 1× to 4× with populated feeds, conditional mobile reads and a shared PgDog pool of 16. Use the same API and sender JARs when comparing database migrations. `CAPACITY_SAMPLE_SECONDS` sets the pause between resource samples. The profile uses one second and other profiles default to four. Compare per-replica refusal counters by `traffic` and `reason`, the gateway's upstream address, PgDog waiters and the sampled WAL sync counters. The WAL sync time divided by the completed syncs over an interval gives its mean in milliseconds.

```sh
CAPACITY_REPLAY_BUSY_BALLOTS=true scripts/workstation-capacity config/benchmarks/compose-capacity/profiles/activity-transition.conf
```

## Reports

The script prints the report directory under `.dev/capacity-run.*`. It includes the profile/settings, JAR hashes, response latency, HTTP status and transport error class by request type, verified ballots, accepted fixture notifications, per-container CPU and memory, PgDog and Hikari metrics, PostgreSQL waits and statement timing, WAL counters, and aggregate API and gateway errors. Use the per-phase `result.json` and `notifications.txt` to check correctness alongside throughput. Each request stream includes ten-second `timeWindows` with offered and successful requests, assigned by scheduled arrival time. The ballot and main read streams also report explicit overload per window. For multi-step photos use the workflow HTTP statuses and failure stage. On V58 and later, `summaries.txt` compares the projected counts and totals with the committed rows, and `resources.log` records queue depth and oldest work age. A missed latency or correctness gate returns a nonzero exit status and preserves the reports.

Compare `tables.before` and `tables.after` by table for scan counts, tuples read, inserts, updates and deletes. HOT updates are a subset of updates. PostgreSQL publishes cumulative statistics asynchronously, so short phases can include work from the previous phase. The [statement report](statement-costs.sql) writes the top 15 query IDs by execution time to `sql.txt` without fetching SQL text. Compare shared buffer hits, blocks read, dirty blocks, temporary blocks and WAL. Row locks can generate WAL, and a SELECT can call a function that writes. Use the transaction path and table deltas to interpret the figures. Compare IDs only within the same database installation.
