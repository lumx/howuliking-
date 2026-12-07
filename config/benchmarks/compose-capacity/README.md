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

Compare separate API builds with the same profile by passing each saved JAR in turn.

```sh
CAPACITY_API_JAR=/path/to/baseline.jar scripts/workstation-capacity config/benchmarks/compose-capacity/profiles/ballot-locks.conf
CAPACITY_API_JAR=/path/to/candidate.jar scripts/workstation-capacity config/benchmarks/compose-capacity/profiles/ballot-locks.conf
```

The [ballot-lock profile](profiles/ballot-locks.conf) warms four APIs and two senders, then runs 4×, 6×, and 8× concentrated voting with a 16-slot shared PgDog pool. Make each mounted JAR readable by its nonroot container user, including the migration runner and notification worker. The [summary-batching profile](profiles/summary-batching.conf) uses a full minute at 8× and adds a spread-vote phase to check freshness across many active rounds.

The runner creates a new Compose project, starts a synthetic PostgreSQL database and fixture sender, and removes its containers and volumes when it exits. It uses loopback for the load runner, separate local signing keys, and a local S3 mock. The run exercises signed uploads and fixture push queue delivery. Firebase, Cloudflare and the live database receive no traffic from this test.

## Change a profile

Copy and edit a profile, then pass its path to the script. Profiles are trusted Bash files. [Smoke](profiles/smoke.conf) · [Pool comparison](profiles/pool-compare.conf) · [Replica ladder](profiles/replicas.conf)

```sh
cp config/benchmarks/compose-capacity/profiles/pool-compare.conf /tmp/capacity.conf
scripts/workstation-capacity /tmp/capacity.conf
```

Each row sets the phase name, API replicas, sender replicas, shared PgDog pool, load percentage, duration in seconds, photos per minute and ballot order. Use durations that are multiples of 15 seconds and choose a photo rate that schedules a whole number of photos. A 100% phase offers 80 ballots/s, 160 Activity requests/s and 2,000 closed-round viewers polling every 15 seconds. Concentrated votes fill one round at a time. Interleaved votes rotate among open rounds.

Use phase rows for warm-up and measurement. The same processes and database persist between phases in a run. Each phase seeds a fresh cohort. The shipped comparison holds replica counts and Java pools fixed while changing PgDog from 16 to 32. The fixture API and senders use one shared upstream login. The live deployment budgets separate PgDog logins.

Set `CAPACITY_CPUSET=none CAPACITY_RUNNER_CPUSET=none` on a machine without the workstation's CPU numbering, or edit the CPU lists in your profile. Set `CAPACITY_API_POOL`, `CAPACITY_SENDER_POOL` or `CAPACITY_FIXTURE_DEVICES` in the profile to change Java checkout limits and synthetic device counts. Set `CAPACITY_PHOTO_WORKERS`, `CAPACITY_PHOTO_POLL_MS`, `CAPACITY_POSTGRES_MEMORY`, `CAPACITY_SHARED_BUFFERS` or `CAPACITY_CACHE_SIZE` there to vary the corresponding service settings.

## Abrupt API bursts

The [abrupt profile](profiles/abrupt.conf) goes directly from 1× to 8× with four API replicas and two senders, then returns to 1× to check recovery. The [sustained burst profile](profiles/abrupt-sustained.conf) holds 8× for three minutes with interleaved votes to measure tally queue age. The [photo burst profile](profiles/photo-burst.conf) schedules 60 signed dual-variant photos per minute alongside 4× mixed traffic. Use the same profile to compare saved API JARs. The default per-replica caps are 32 total requests, 20 reads, and eight ballot submissions. Set `CAPACITY_API_MAX_IN_FLIGHT`, `CAPACITY_API_MAX_READS`, `CAPACITY_API_MAX_BALLOTS` or `CAPACITY_API_MAX_WRITES` to test another allocation. The ordinary-write cap defaults to 12.

Set `CAPACITY_REPLAY_BUSY_BALLOTS=true` to replay explicitly refused ballots after each phase. The runner waits for the response delay, uses the original scores, and paces the replay at the baseline ballot rate. It keeps first-attempt outcomes separate and verifies the final saved tally after replay.

## Initial round opens and warming

Run the [round-open profile](profiles/round-open.conf) with `CAPACITY_ROUND_OPEN=separate` and again with `CAPACITY_ROUND_OPEN=bundled`. These modes replace closed-results polls with cold screen opens for already-voted recipients. The runner verifies the receipt and tally, and counts the actual requests used per batch of opens.

Compare the [direct abrupt profile](profiles/abrupt.conf) with [pre-warmed abrupt](profiles/abrupt-prewarmed.conf) on the same artifacts and runner. The latter runs a 4× warm-up before returning to 1× and then jumping to 8×. Use the first ten-second window and 1× recovery to evaluate the effect of warming.

## Reports

The script prints the report directory under `.dev/capacity-run.*`. It includes the profile/settings, JAR hashes, response latency, HTTP status and transport error class by request type, verified ballots, accepted fixture notifications, per-container CPU and memory, PgDog and Hikari metrics, PostgreSQL waits and statement timing, WAL counters, and aggregate API and gateway errors. Use the per-phase `result.json` and `notifications.txt` to check correctness alongside throughput. Each request stream includes ten-second `timeWindows` with offered and successful requests, assigned by scheduled arrival time. The ballot and main read streams also report explicit overload per window. For multi-step photos use the workflow HTTP statuses and failure stage. On V58 and later, `summaries.txt` compares the projected counts and totals with the committed rows, and `resources.log` records queue depth and oldest work age. A missed latency or correctness gate returns a nonzero exit status and preserves the reports.
