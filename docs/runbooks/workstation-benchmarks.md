# Workstation beta and performance testing

The [workstation resource inventory](workstation-resource-budget.md) lists the CPU and memory request, limit and measured use of the deployed workloads, including the private beta monitoring stack.

Follow this runbook to prepare the workstation and collect the measurements described in [ADR 0001](../adr/in-progress/0001-workstation-beta-and-performance-testing.md).

## Performance improvement ledger

Use this section to compare like-for-like runs. Record the workload, build, observations and decision after each round. Keep dated evidence below for older configurations.

| Stage | Workload and setup | Outcome | Decision |
| --- | --- | --- | --- |
| Starting point | Original batched-tally API, four APIs and two senders, direct 1× to 8× for 60 seconds | 85,837 first-pass successes, 88,151 transport failures, and the 1× recovery stalled | Bound application concurrency before database checkout. |
| Admission baseline | Same abrupt profile with admission and paced post-burst ballot replay | 175,516 first-pass successes, 3,684 explicit overload responses, all 38,400 ballots reconciled, and 1× recovered | Keep overload distinguishable from uncertain outcomes. |
| Sustained baseline | Three minutes at 8× with 1,152 concurrently active fixture rounds | 531,296 first-pass successes, 6,304 overload responses, all 115,200 ballots reconciled and peak tally age of 4.28 seconds | Check the Activity feed, conditional results and batch tally SQL separately. |
| Matched baseline | Same sustained fixture and resource budget, with ten-second request windows | 531,059 first-pass successes, 6,350 overload responses in the first minute and 191 in the final two, all 115,200 ballots reconciled | Compare with the candidate using the same profile. |
| Candidate | Same sustained workload on V59 with the consolidated voter read | 531,531 first-pass successes, 6,069 overload responses, all 115,200 ballots reconciled, and 1× recovered | Keep the reduced tally SQL cost and voter read latency. Qualify API warming and admission against the first ten seconds of the surge. |
| Signed photo stress | 60 dual-variant uploads per minute alongside 4× mixed traffic | All 60 photos passed with 510 ms publication p95. All 19,200 ballots reconciled following 30 paced replays. | Keep measuring the storage pipeline separately from moderation capacity. |

The invited beta provides read-only operational telemetry. All benchmark writes and `EXPLAIN ANALYZE` comparisons use disposable databases and synthetic identities.

### 4 December 2026 review evidence

- **Grafana and Loki.** Both Grafana instances reported healthy databases. Prometheus scraped Spring, sender, PostgreSQL, PgDog and Redis. Over six hours, sampled Hikari waiters stayed at zero and the API timeout counter increased by about three. Loki ingested 8,706 Spring events and 10,613 Nginx records, including two Spring errors in that window. The targeted two-hour search found no upstream timeout or worker-connection messages. The deployed release has no admission metrics yet. The candidate dashboard adds in-flight and refusal panels. Raw aggregate evidence and build hashes are in the local `.dev/current-performance-review` report directory pointer.
- **Primary.** A read-only catalog snapshot reported five database connections, no active waiters, deadlocks or temporary data, and no streaming standbys. Keep the candidate performance comparison on the disposable writer and qualify the planned smaller readers with replay lag and read-routing measurements on the target topology.
- **Query plans.** In a fixture with 115,200 interleaved ballots and 345,600 scores, the first grouped tally rewrite scanned the entire score table and took 32–35 ms per 16 rounds. The index-preserving candidate reduced the warm paired median from 12.28 ms to 1.88 ms, with zero canonical mismatches across 1,152 rounds. Activity already used its feed index. Adding a third index column shaved about 0.07 ms and six shared-buffer hits off one 51-row page, so the trial index stays outside the candidate. Raw plans are in `.dev/db-review-2-indexed.H6SAwAGe/` and `.dev/db-review-2-live-plans.LipilMvu/`.
- **Conditional results.** The candidate fetches the voter’s projected summary and receipt in one JDBC statement, inside the existing primary authorization snapshot. The serialized response and strong ETag stay compatible with both ballot representations. The synthetic closed-round plan touched 17 cached buffers in both forms. The old two statements took 0.138 ms combined and the merged statement took 0.147 ms, so the expected gain is one fewer database round trip. Cache revalidation still checks access. The raw plan is stored as `voter-results-plans.txt` under the current review folder.
- **App behavior.** The mobile inbox retries a mark-read write after an explicit `API_BUSY` refusal. After an ambiguous 503 it checks by reading. Feed tabs and round refresh obey `Retry-After`, including manual refresh. The existing private round data expiry still applies. A refused host reminder also waits for manual retry without sending a verification read.

### Matched 8× comparison

Both runs used four APIs, two fixture senders, Hikari pools of 16 and six per process, a shared 16-slot PgDog pool, and a 2 GiB writer. The 180-second mixed phase offered 537,600 ballot, Activity and closed-results requests and 36 photo flows per run. Both ran the same load driver, CPU pinning and local fixtures. Raw reports are in `.dev/capacity-run.WH1b6LNI/` and `.dev/capacity-run.K5Lk8YC2/`.

| Sustained phase | Matched control | Candidate |
| --- | ---: | ---: |
| Successful first-pass API responses | 531,059 | 531,531 |
| Explicit API overload responses, excluding photos | 6,541 | 6,069 |
| Overload responses in first ten seconds | 5,689 | 5,540 |
| Overload responses in final two minutes | 191 | 220 |
| Transport failures and runner drops | 0 / 0 | 0 / 0 |
| Ballot p95 | 28.8 ms | 25.4 ms |
| Activity p95 | 21.3 ms | 18.2 ms |
| Closed-results p95 | 19.1 ms | 16.5 ms |
| Tally refresh cumulative statement time | 49.54 s | 10.14 s |
| Tally refresh mean per batch | 14.171 ms | 2.781 ms |
| Oldest sampled tally work | 3.75 s | 3.70 s |
| Peak sampled Hikari waiters on one API | 12 | 11 |
| Peak sampled PgDog waiters | 48 | 46 |
| Peak PostgreSQL CPU and memory | 4.21 cores / 343 MiB | 4.20 cores / 349 MiB |
| Peak API CPU and memory on one replica | 2.11 cores / 364 MiB | 2.19 cores / 362 MiB |

Both runs reconciled all 115,200 ballots after paced replay, had zero tally mismatches, delivered 28,080 fixture notifications, and cleared their backlogs. The candidate replayed 1,562 explicitly refused ballots. Each run verified 35 of 36 photo flows in the offered window. The control recorded one 503 during an authorized media read, and the candidate recorded one during publication polling. Each run created all 36 expected photo invitations. Both 8× runs exceeded the first-attempt failure gate, and their final two minutes met it when counted as one aggregate API window. The following 1× phases passed the per-stream gate.

The request improvements accompany a roughly 80% reduction in tally SQL time. Peak tally age stayed near 3.7 seconds. Activity remained the largest cumulative statement at about 60 seconds. WAL volume stayed near 249 MB for both samples. The windowed results put most remaining admission pressure at the sudden increase, so size and test the API's surge response separately from steady writer capacity.

### Signed photo burst comparison

The candidate processed all 60 signed dual-variant photos alongside 89,600 scheduled ballot and read requests. Publication p95 was 510 ms and end-to-end photo flow p95 was 548 ms. Both authenticated image variants matched the fixture bytes for all 60 publications. The API returned 90 explicit overload responses, all in the first 30 seconds. Ballot, Activity and closed-results p95 were 8.5, 3.5 and 4.2 ms. There were zero transport failures and runner drops. The ballot stream narrowly missed the first-attempt failure gate. Paced replay recovered all 30 refused ballots, and PostgreSQL reconciled 19,200 ballots with zero tally mismatches. The sender accepted all 5,328 fixture notifications. The 1× recovery phase passed. The photo run used local storage and the fixture sender. Real model inference on the RTX 3090 requires a separate workload. Raw reports are in `.dev/capacity-run.ONX5l0rn/`. [Photo burst profile](../../config/benchmarks/compose-capacity/profiles/photo-burst.conf)

Backend verification passed 144 API and 42 notification tests. Mobile verification passed 273 tests plus type checks, lint and icon validation. The invited-workstation Grafana chart rendered the added panels. Their expressions parsed against the beta Prometheus server, and admission series will appear when the API publishes the metrics.

### Round-open and surge updates

The candidate adds `includeInitialResults=true` to the signed round detail endpoint. A host or a voter with a ballot receives the initial summary and compact personal receipt from the same authorized primary snapshot as the metadata. The mobile app uses it on first open and continues polling the existing conditional results endpoint. The bundled response omits initial results for unvoted recipients. Older servers still support the mobile fallback.

Ordinary writes have a separate admission cap of 12 per replica. They still share the overall cap with reads and ballots. A concurrent regression test holds a general write slot, verifies that the next write receives `API_BUSY`, and checks that reads and ballots still enter. The production chart also sets trace sampling to 10% through `tracing.sampleRate`. The Compose runs measure application traffic with trace export disabled.

A 512 MiB physical standby rehearsal paused replay, then removed one ballot through the disposable writer and refreshed the V59 tally. The writer returned two votes while the standby still had three, enough to cross the aggregate-visibility threshold. The writer reported 1,016 bytes of replay lag. The standby showed two votes within 174 ms of resuming, including polling overhead. This rehearsal verifies the privacy boundary for one commit. Use a sustained topology test to size smaller replicas.

#### Matched initial round opens

Two fresh projects used the same API build, four APIs, two senders, and the same 30-second 4× mixed profile. The driver scheduled 16,000 round opens for previously voted recipients per run. It verified each returned receipt and tally, and counted the requests made by the two client paths.

| At 4× | Separate details and results | Bundled open |
| --- | ---: | ---: |
| API calls to open rounds | 31,845 | 16,000 |
| Successful first-pass opens | 15,744 | 15,962 |
| Round-open p95 | 16.7 ms | 6.0 ms |
| Round-open overload responses | 256 | 38 |
| Overload responses across the mixed run | 516 | 113 |
| Round authorization statement calls | 41,427 | 25,760 |

Both runs had zero transport failures, malformed results, runner drops, or tally mismatches. Each reconciled all 9,600 ballots after paced replay and accepted 2,376 fixture notifications. The full 4× phase still exceeded the first-attempt failure gate. The matching 1× recovery stages passed. These are signed HTTP workflow measurements. Native first-render timing is a separate check. Raw reports are in `.dev/capacity-run.T0M0FnSv/` and `.dev/capacity-run.FdTR8mqY/`.

#### Pre-warmed surge comparison

Both runs used the same API and four-replica budget. The warmed run added a 30-second 4× stage and 15 seconds at 1× before the same 60-second concentrated 8× step. It warmed the API, PgDog and database together.

| At 8× | Direct | After warming |
| --- | ---: | ---: |
| Explicit overload in ballot and read streams | 3,606 | 61 |
| Overload in the first ten seconds | 3,359 | 49 |
| Ballot p95 | 41.7 ms | 15.4 ms |
| Activity p95 | 30.9 ms | 8.6 ms |
| Closed-results p95 | 27.4 ms | 8.9 ms |
| Verified photo workflows | 11 of 12 | 12 of 12 |
| First-attempt failure gate | Missed | Passed |

Both runs had zero ballot and read transport failures or runner drops, reconciled all 38,400 ballots after paced replay, and delivered all 9,360 fixture notifications. The warmed run replayed 31 ballots in the 8× phase. Both 1× recovery phases passed. The 4× warming stage itself returned 42 overload responses and missed the ballot first-attempt gate. For a planned event, stage the traffic ramp and watch admission and JDBC waiters before increasing load. Raw reports are in `.dev/capacity-run.ytwL0rSH/` and `.dev/capacity-run.OaX8zRWx/`.

Verification passed 145 API tests, 42 notification tests and 274 mobile tests. OpenAPI generation, TypeScript, Expo lint, icon checks, Helm render and documentation checks passed.

### Follow-up designs to measure

1. Qualify the 10% trace-export policy and steady-state Loki ingest under a representative workload. The Compose driver disables trace export. Include a sustained ordinary-write burst to size the lane against real application traffic.
2. Record native time to first authorized round results. Test a host, a voter with a receipt, and an unvoted recipient. The signed HTTP comparison measures the server and request path.
3. Measure replay lag during sustained traffic on the target primary and smaller standbys. Keep access checks, voter receipts, and private aggregate visibility on the writer. A stale projection can cross the three-ballot gate while a removal is in flight.

### 7 December 2026 release qualification

The candidate is committed as `63bb3c3d9bcdc48c0de834ae40b6435d28665012`. The predecessor is `f8a5f4a`. Both builds use archived commit trees. The candidate API, migration runner and sender artifacts were rebuilt with Java 25 and checksummed. The committed build passed 145 API and 42 notification tests. Use the `.dev/current-release-qualification` report directory pointer for the artifacts, manifests, upgrade rehearsal, and checksums.

| Work | Baseline or checkpoint | Status |
| --- | --- | --- |
| Candidate package | Previous commit on V57; candidate on V59 | Pinned and verified. V57 restore, V59 upgrade and API rollback passed. |
| Deploy and recover under traffic | Direct 8× jump returned 3,606 overload responses; warmed step returned 61 | Rolling rollout and 30-minute 1× soak passed. The forced restart recovered in 8.81 seconds. The abrupt 8× phase still missed its first-attempt gate. |
| RTX 3090 | Existing photo fixture verified 60 uploads/min with synthetic storage and provider | Real inference and 32 signed publication workflows passed their correctness checks. |
| Android repeat reads | Baseline Home used one initial count plus three reads for a three-arrival burst | Updated Home used one initial count plus one coalesced read. Signed host round still rendered after one request. |

The disposable migration rehearsal saved a signed zero-score ballot on the exact predecessor. It restored a V57 dump into a second database, verified the prior ballot, upgraded the source to V59, and replayed the receipt with the same submission time and score. After another vote and a drained tally queue, the predecessor API ran against V59 and accepted a third vote. The resulting count and average of three matched the canonical recount. The schema stayed at V59 during API rollback. The fixture databases and keys were removed after the check.

The disposable rollout used real SeaweedFS, pinned API artifacts, four API replicas and two fixture senders. At the shared PgDog limit of 16, it replaced the predecessor with the candidate one API at a time while the same 1× traffic stream ran for 120 seconds. All 9,600 ballots, 19,200 Activity reads, 16,000 closed reads and 24 signed dual-variant publications passed on the first attempt. Vote p95 was 7.7 ms during replacement versus 6.1 ms in the predecessor baseline. Each replica took about 16 seconds from withdrawal to readiness. The test replayed the same receipt through all four candidate replicas and reconciled exactly 2,592 accepted fixture notifications, with zero tally mismatches or pending work. The separate 100% trace-sampling diagnostic saturated the collector. The production-style soak uses the chart's 10% setting and samples replay on a 512 MiB standby. [Rollout workload](#repeat-with-application-pods-on-linux)

The forced API SIGKILL at 1× caused four HTTP 502s and one client transport failure. Readiness returned in 8.42 seconds and Nginx routing in 8.81 seconds. PostgreSQL matched 4,798 acknowledged first-attempt ballots; two originally scheduled pairs were confirmed absent, resubmitted once each, and exact-replayed. All 4,800 primary ballot pairs and the additional 24 expected fixture deliveries then reconciled. The 60-second 8× burst under diagnostic tracing recorded 2,065 explicit refusals, with 1,613 in the first ten seconds. Vote, Activity and closed-results p95 were 23.1, 14.4 and 14.0 ms. It had zero transport failures, runner drops or failed photos. Paced replay recovered all 491 refused ballots. All 38,400 agreed with the projection and all 9,360 fixture notifications were accepted. The burst exceeded the first-attempt gate. [Bench capacity gate](#interpret-the-whole-system-run)

#### Thirty-minute 1× soak

The four candidate APIs and two fixture senders served **672,000 first-attempt API requests** with PgDog fixed at 16. The stack used SeaweedFS, 10% JVM trace sampling, Alloy, Tempo, Loki and a 512 MiB streaming standby. There were zero failures, invalid responses or runner drops.

| Workload | Completed | p95 |
| --- | ---: | ---: |
| Fresh ballots | 144,000 | 5.2 ms |
| Activity requests | 288,000 | 3.4 ms |
| Closed-results requests | 240,000 | 2.8 ms |
| Signed photo workflows with both verified variants | 360 | 1,027.3 ms |

PostgreSQL reconciled all ballots and projections, with zero duplicate events or work left queued. The fixture sender accepted all 38,880 expected deliveries. The standby stayed streaming in all 405 offered-window samples. The primary's reported replay-lag p95 was 1.13 ms and the maximum was 2.70 ms. Replay distance was zero at the median and 11,352 bytes at its highest sampled point. Standby memory peaked at 92.3 MiB. Private application reads stayed on the writer. Raw replay evidence is in the release-qualification report directory. The rollout topology, build digests and workload configuration are under `.dev/rollout-qual.5ijJdyt3/`, starting with `PROVENANCE.md`.

PgDog peaked at eight active connections and had zero sampled waiters or errors across 158 samples. The four APIs had zero sampled Hikari waiters or timeouts. The tally queue peaked at 16 items and 229 ms. Alloy accepted 419,641 OTLP spans and exported 42,181 spans to Tempo. Loki accepted 1,528 log writes, with zero dropped entries in the reported reason classes. Ten API requests were traced from Loki to Tempo. The collector's early-drop counter increased by 2,642 around the start of the soak and stayed flat from minute 2:10 through the final sample. The pre-soak counter includes the earlier 100% trace-sampling diagnostic. No exporter failure or OTLP refusal was reported.

The short runner recorded a shell parse failure after its individual phases and reconciliations completed. The corrected harness passed syntax validation and drove the separately verified soak.

#### RTX 3090 and signed photo pipeline

The first isolated SingGuard pass used 96 requests across four repository-owned JPEG variants on the RTX 3090. Serial, two-request and four-request concurrency produced 3.63, 3.77 and 3.78 images/s. Request p95 rose from 449 to 628 and 1,059 ms. GPU utilization reached 100% and the duplicate server used about 7,076 MiB VRAM. All inference requests were valid. One 160 × 53 text-card image consistently returned `sexual_activity`, while its larger variant was allowed. The small image is outside the app’s square-thumbnail upload constraints. The publication trial uses square thumbnails that pass the upload checks. Raw timings, classifications and samples are in `.dev/gpu-moderation-20261207.B6r1svl5/`.

The signed publication trial used the candidate API, local S3Mock, real CPU OpenModerate and OCR, and the isolated SingGuard replica in the invited profile's observation mode. It verified all 32 published rounds and both authenticated JPEG variants byte for byte.

| Offered photo rate | Healthy photos | Final PUT to publication p95 | Final PUT to durable observation p95 | Peak published awaiting observation |
| --- | ---: | ---: | ---: | ---: |
| 16/min | 12 | 621 ms | 1.89 s | 1 |
| 48/min short stress | 16 | 622 ms | 3.55 s | 3 |

The short stress drained at about 43 rounds/min including the end of the queue, while GPU utilization reached 100%. All 30 healthy rounds including warm-up completed both image checks and OCR for each variant. The valid 160 × 160 square text-card thumbnail was allowed in all 15 repetitions. During a task-owned GPU outage, two photos still published under the configured observation policy, and four incomplete GPU outcomes were recorded. These two source scenes support throughput and queue observations. A larger corpus and longer runs are needed to qualify moderation accuracy or sustained service capacity.

#### Android repeat reads

The Android emulator compared matched local release builds against a disposable V59 API with a signed synthetic account. A three-event foreground burst previously triggered three unread-count GETs after the initial Home load. The update coalesces the burst into one GET, retaining one in-flight request, a trailing refresh for newer events, and the server's `Retry-After` across focus changes. Five complete baseline bursts each made four authorized count GETs; three updated bursts each made two. A first baseline launch after reinstall recorded only the initial request and is preserved in the raw evidence. Seven signed host opens per arm used one authorized request each and zero separate results requests before first render. Warm medians were 60 ms baseline and 59 ms updated on this emulator. The change addresses repeat badge reads, and this sample showed essentially the same host-render latency. All 278 mobile tests, TypeScript, Expo lint and icon checks passed. Redacted route counts and timings are in `.dev/android-repeat-reads/summary.json`. The local emulator builds retained the same existing native version and build code in both arms. The tested badge source is committed as `a49cb4c`.

## Workstation capacity report through 7 December 2026

The production-style baseline is **373 first-attempt API requests/s for 30 minutes**, including **80 fresh ballots/s**. The current candidate's qualified short result is **2,986 first-attempt API requests/s for 60 seconds after warming**, including about **639 fresh ballots/s**. These are aggregate rates across four API replicas. The longer run is the capacity baseline for planning. The short run measures surge headroom under its own settings.

### Application baseline and scale

The workstation is a Ryzen 9 5950X with 62.7 GiB of usable RAM and one RTX 3090. The release soak used four API replicas, two fixture senders, a 16-slot shared PgDog pool, one PostgreSQL writer limited to 2 GiB and a 512 MiB streaming standby. It also used SeaweedFS and 10% JVM trace sampling with Alloy, Tempo and Loki. API request counts exclude signed photo workflow steps and background fixture sends. [Workstation resource budget](workstation-resource-budget.md) · [Thirty-minute run](#thirty-minute-1-soak)

| Workload | Offered API requests/s | Successful first attempts/s | First-attempt overload | Qualification |
| --- | ---: | ---: | ---: | --- |
| 30-minute production-style baseline | 373 | 373 | 0 of 672,000 | Passed. 144,000 fresh ballots, 360 photo workflows and 38,880 fixture deliveries reconciled. |
| 60-second pre-warmed 8×, fixture storage and trace export off | 2,987 | 2,986 | 61 of 179,200 (0.034%) | Passed its per-stream gate. About 639 ballot submissions/s succeeded on the first attempt. |
| 60-second abrupt 8×, SeaweedFS and 100% diagnostic tracing | 2,987 | 2,952 | 2,065 of 179,200 (1.15%) | Missed the first-attempt gate. Zero transport failures and runner drops. Paced replay recovered all 491 refused ballots. |
| Three-minute interleaved 8×, fixture storage and trace export off | 2,987 | 2,953 | 6,069 of 537,600 (1.13%) | Missed the whole-window gate. All 115,200 ballots reconciled after replay. |

At 1× the mix was 80 fresh ballots/s, 160 Activity reads/s and about 133 conditional results reads/s, plus 12 photo workflows/minute. The baseline p95/p99 was 5.2/6.8 ms for ballots, 3.4/4.2 ms for Activity, 2.8/3.5 ms for results, and 1.03/2.53 s for complete photo workflows. The runner used 2,000 signed viewer identities polling every 15 seconds. The 8× phases use 16,000 polling identities. An identity in this benchmark describes a polling workload. A real user's request mix can differ. The long soak returned 304 for 238,000 of 240,000 results requests. Its Activity bodies averaged about 18.5 kB per request versus about 1.3 kB per attempt in the short traced burst. Dataset shape and response size matter when choosing a sustained ramp. [Request and burst evidence](#matched-8-comparison) · [Warmed comparison](#pre-warmed-surge-comparison) · [Latest release qualification](#7-december-2026-release-qualification)

Historical short trials reached about 1,493 API requests/s with one API, 2,240 with two APIs, and 2,987 with four. Those trials changed application revisions or test settings. Use them as demonstrated configurations, and run a matched one-, two- and four-replica ladder to calculate replica scaling efficiency. [Historical sweep and replica limits](#shared-pool-comparison--4-december-2026)

### PostgreSQL on this workstation

| Writer signal | 30-minute 1× soak | 60-second abrupt 8×, diagnostic tracing |
| --- | ---: | ---: |
| Ballot submits offered/s | 80 | 640 |
| Ballots acknowledged on first attempt/s | 80 | 632 |
| Peak sampled PostgreSQL CPU | 1.03 logical cores | 3.28 logical cores |
| Peak sampled PostgreSQL memory | 434 MiB of 2 GiB | 313 MiB of 2 GiB |
| Peak active PgDog sessions / configured slots | 8 / 16 | 16 / 16 |
| Peak sampled PgDog waiters | 0 | 19 |

The 1× baseline had zero sampled Hikari waiters or timeouts. Its oldest tally work was 229 ms. The more demanding three-minute interleaved test peaked at 4.20 logical cores, 349 MiB, and 46 sampled PgDog waiters across the phase, including the initial surge. The tally queue reached an oldest age of 3.70 seconds and drained. Its PostgreSQL counters recorded 1,430,040 commits across approximately 209 seconds, about 6,840 internal transactions/s. That interval includes read transactions, warm-up checks, paced replay and reconciliation. The app's acknowledged ballot rate is the write-capacity measure. Raw counters and resource samples are in `.dev/capacity-run.K5Lk8YC2/sustained-8x/` and `.dev/rollout-qual.5ijJdyt3/`.

The 2 GiB writer has measured memory headroom for these fixtures. PgDog filled during the direct burst and had half its slots active at the baseline peak, so keep its budget at 16 for a controlled comparison. The writer has a proven 30-minute floor of 80 fresh ballots/s and a demonstrated short capability near 640 fresh ballots/s with the mixed reads and writes in the warmed test. Its sustained ceiling is still unmeasured. To establish it, run 30-minute plateaus at 2× and 4× with real storage, production telemetry and deeper Activity fixtures. Those plateaus offer about 747 and 1,493 API requests/s, including 160 and 320 fresh ballots/s. Proceed toward 6× if both pass. Track first-attempt failures below 0.1%, exact reconciliation, p95/p99, pool waits, WAL and disk latency, tally age and standby replay. Preserve separate metrics for the first ten seconds of an abrupt step. [Capacity gate](../adr/in-progress/0001-workstation-beta-and-performance-testing.md#public-beta-release-gate)

The 512 MiB standby replayed the 1× soak with a reported lag of **1.13 ms p95** and **2.70 ms maximum** across recorded lag samples. It peaked at **92.3 MiB**. It received replication and carried no application reads. Keep private result visibility and receipt reads on the writer. Standbys can add read capacity after qualifying individual routes and their staleness budgets. The paused-replay drill crossed the three-vote privacy threshold. [Standby rehearsal](#round-open-and-surge-updates)

### RTX 3090 and the image pipeline

| Direct SingGuard load, one inference slot | Images/s | Inference p95 |
| --- | ---: | ---: |
| One caller | 3.63 | 449 ms |
| Two callers | 3.77 | 628 ms |
| Four callers | 3.78 | 1,059 ms |

The GPU reached 100% utilization and the inference process used about 7,076 MiB of VRAM. At two image variants per photo, 3.78 images/s implies a **GPU-only arithmetic ceiling of about 113 photos/minute** for those fixtures. The measured publication workload includes worker claims, CPU OpenModerate, OCR, object storage and durable observations. Those stages determine end-to-end capacity.

| Signed photo workload | Photos verified | Final PUT to publication p95 | Final PUT to durable observation p95 | Peak awaiting observation |
| --- | ---: | ---: | ---: | ---: |
| 16 photos/minute | 12 | 621 ms | 1.89 s | 1 |
| 48 photos/minute, short stress | 16 | 622 ms | 3.55 s | 3 |

The 48/minute stress completed about 43 observations/minute including queue drain. Publication stayed near 622 ms because this profile observes after publication. The publication-to-worker-claim p95 rose from 0.14 s to 2.11 s, while claim-to-result p95 stayed around 1.2–1.4 s. The next GPU benchmark should A/B one and two inference slots with the same JPEGs, then use a larger set of app-valid detail and thumbnail pairs in a sustained rate ladder. Record throughput, queue-age slope, policy outcomes, GPU utilization, VRAM and CPU OCR timings. The short tests establish useful starting rates. They leave the full-pipeline sustained ceiling open. [Image benchmark evidence](#rtx-3090-and-signed-photo-pipeline)

## Four- and six-replica headroom comparison

This matched workstation run varies application replicas from four to six. It holds two sender replicas, the 16-slot shared PgDog pool, CPU pinning, 2 GiB PostgreSQL memory, Hikari limits and application artifacts fixed. Each configuration runs in a fresh disposable project. The profile uses S3Mock and disables trace export to isolate the replica change. The earlier real-storage, telemetry-enabled 30-minute soak remains the sustained production-style control. [Thirty-minute control](#thirty-minute-1-soak) · [Replica profile](../../config/benchmarks/compose-capacity/profiles/replica-headroom.conf)

Every phase gives each active viewer 48 older closed-round Activity invites. The 1× warm-up returned roughly 17.9 kB per Activity response, close to the 18.5 kB average from the previous long soak. The test compares 90 seconds at 2× and at 4×, then returns to 1× before a 60-second step to 8× and a final recovery. The abrupt step therefore starts from an already exercised application and database. The fixture preflight with empty history was stopped before the matched runs.

### Throughput, tail latency and recovery

API throughput counts successful initial ballot, Activity and closed-results requests. Retries, signed photo steps and fixture push deliveries are counted separately. The p95 and p99 columns are milliseconds for ballot / Activity / closed results. Both runs offer 747 requests/s at 2×, 1,493 at 4× and 2,987 at 8×.

| Phase | APIs | Requests/s succeeded on first attempt | Retryable 503s, API streams | p95 by stream | p99 by stream | Ballots reconciled after replay | Gate |
| --- | ---: | ---: | ---: | --- | --- | ---: | --- |
| 90 s at 2× | 4 | 746.7 | 1 | 6.8 / 6.5 / 3.5 | 16.2 / 8.1 / 4.9 | 14,400 | Pass |
| 90 s at 2× | 6 | 746.7 | 0 | 6.7 / 4.0 / 3.7 | 9.4 / 5.4 / 5.2 | 14,400 | Pass |
| 90 s at 4× | 4 | 1,492.0 | 123 | 7.8 / 4.1 / 3.7 | 23.2 / 10.2 / 9.7 | 28,800 | Miss |
| 90 s at 4× | 6 | 1,487.6 | 516 | 6.6 / 3.7 / 3.5 | 66.1 / 48.4 / 40.4 | 28,800 | Miss |
| 60 s abrupt step to 8× | 4 | 2,956.7 | 1,798 | 27.7 / 20.3 / 17.0 | 51.2 / 40.4 / 34.6 | 38,400 | Miss |
| 60 s abrupt step to 8× | 6 | 2,962.6 | 1,443 | 30.1 / 22.6 / 18.3 | 73.0 / 58.8 / 49.5 | 38,400 | Miss |
| 15 s recovery at 1× | 4 | 373.3 | 0 | 5.5 / 3.3 / 2.8 | 8.8 / 4.6 / 3.4 | 1,200 | Pass |
| 15 s recovery at 1× | 6 | 373.3 | 0 | 5.4 / 3.1 / 2.7 | 9.2 / 4.2 / 3.8 | 1,200 | Pass |

At 4×, four APIs refused 38 ballots (0.13%) and six refused 108 (0.38%). All API-stream refusals fell in seconds 20–29 with four replicas and in the first ten seconds with six. Each configuration also failed one of 18 signed photo workflows at a step that made an API request. At 8×, four APIs accepted 632 ballots/s on first attempt and six accepted 634. The first ten seconds accounted for 195 API refusals with four APIs and 389 with six. The 12 photos passed in each burst. The gateway counted only 503s in the captured error categories, and API error excerpts were empty. Every refused ballot was replayed at a paced rate, all saved tallies matched committed ballots, and both sender groups drained their fixture deliveries to zero pending. At 8× each group accepted all 9,360 expected fixture deliveries.

### Where pressure appeared

| Peak sampled resource | Four APIs at 4× | Six APIs at 4× | Four APIs at 8× | Six APIs at 8× |
| --- | ---: | ---: | ---: | ---: |
| PgDog active / 16 configured slots | 7 | 5 | 16 | 16 |
| PgDog waiting clients | 0 | 0 | 27 | 60 |
| Hikari pending checkout | 0 | 0 | 0 | 0 |
| PostgreSQL logical cores | 2.21 | 1.94 | 4.69 | 4.71 |
| PostgreSQL memory, MiB | 432 | 429 | 430 | 436 |
| API logical cores, sum across replicas | 1.76 | 4.06 | 3.76 | 4.80 |
| API memory, MiB summed across replicas | 1,361 | 2,120 | 1,415 | 2,165 |
| Sender logical cores, sum across replicas | 0.11 | 0.23 | 0.20 | 0.24 |
| Sender memory, MiB summed across replicas | 471 | 469 | 482 | 481 |
| Redis container memory, MiB | 8.3 | 8.7 | 12.0 | 11.3 |
| Oldest sampled summary work, ms | 991 | 163 | 325 | 295 |

At 4× the API admission limit rejected requests while PgDog had sampled headroom. The captured lane counters attributed the refusals to reads and ballots. Those counters combine the per-lane limit and the global limit. The exact trigger of the short refusal windows remains open. PgDog becomes a measured queue at 8× and six APIs put roughly twice as many clients in that queue. They bought 5.9 successful requests/s, about 0.2%, with higher p99 on all three streams and about 750 MiB extra application memory. No PostgreSQL heavyweight lock wait was sampled and the deadlock counter stayed flat. A six-replica sample at each of 4× and 8× showed nine PostgreSQL sessions waiting on the WAL write lightweight lock. That makes WAL waits worth measuring at finer resolution in a longer run. Each 8× arm wrote about 126–127 MiB of WAL during the phase, including drain and reconciliation. PostgreSQL memory peaked below 22% of its 2 GiB allocation. Redis CPU stayed below 0.07 logical cores, and it reported zero evictions or rejected connections.

At 8×, PostgreSQL spent about 71 cumulative seconds in the Activity feed statement and 15.5 cumulative seconds in ballot insertion in each arm. These totals aggregate simultaneous calls. The asynchronous tally drained correctly and its oldest sampled work was at most 325 ms in the burst. Populated Activity reads are the first SQL target in this traffic mix. They can free time in the same writer pool that ballots use. Keep the four-API, PgDog-16 configuration as the reference. Establish a production-style sustained 2× plateau before counting it as capacity. At 4×, use finer admission and queue sampling around the short shedding windows before changing the limit.

Four ran first and each arm ran once. These observations distinguish admission refusals from sampled pool pressure and establish repeatable measurement, with normal variation still to be quantified. Raw first-attempt distributions, replay checks, per-container resources, `pg_stat_statements` and Nginx/API excerpts live under `.dev/capacity-run.QKsbNk23/` and `.dev/capacity-run.bQVYm0Zg/`. The matching JARs come from release revision `63bb3c3`.

### Activity simplification

The four-replica follow-up compares the release API with an isolated copy of the pending Activity change. Both runs send the mobile feed options and reuse each viewer's ETag within the phase. The accounts-to-page left join combines authorization and data retrieval in one JDBC statement. It preserves the distinction between an active account with an empty feed and a missing or inactive account. Two focused PostgreSQL-backed tests passed, including submitted-vote paging and shared visibility. The candidate artifact contains that controller change and its focused test on the otherwise identical build source. [Conditional Activity profile](../../config/benchmarks/compose-capacity/profiles/activity-revalidation.conf)

| Conditional Activity at 4× for 75 s | Release | Merged query |
| --- | ---: | ---: |
| Activity 200 responses | 14,941 | 14,930 |
| Activity 304 responses | 32,913 | 32,876 |
| Activity 503 responses | 146 | 194 |
| Body bytes per offered Activity request | 5,595 | 5,591 |
| Activity p95 / p99 | 4.1 / 33.8 ms | 4.2 / 40.4 ms |
| Activity feed SQL calls | 47,854 | 47,806 |
| Separate account checks for the feed | 47,854 | 0 |
| Cumulative Activity SQL time, including account checks | 33.23 s | 33.74 s |
| PostgreSQL commits across the phase window | 299,489 | 252,369 |
| Total first-attempt API requests/s | 1,488.6 | 1,487.3 |
| Ballots reconciled after replay | 24,000 | 24,000 |

The merged path removed approximately one database transaction per successful Activity request. Total commits fell by 15.7%. Overall latency and throughput stayed in the same range, and both runs missed the 4× first-attempt gate. Each published all 15 fixture rounds, accepted all 5,940 fixture deliveries and reconciled every tally. One photo workflow in each arm hit a 503 on its publication check. Qualify the merged query as a simpler authorization and fetch path with fewer database calls. A single pair gives no evidence of a latency or throughput gain.

About 68.8% of successful Activity reads returned 304. Even those requests evaluated the feed SQL and serialized the authorized response before the ETag comparison. The ETag lets the client reuse its body and leaves the server work in place. The next client-side experiment is to stagger repeat foreground polls and eligible background retries within the existing private-view expiry window. Keep foreground entry and explicit refresh immediate, and clear private state on sign-out. For server-side diagnosis, capture the refusing API replica and whether the lane or total cap was hit, at the same time as PgDog waits and WAL sync latency. Repeat matched 4× transitions, then use real object storage and representative telemetry for a 30-minute qualifying 2× plateau.

`EXPLAIN (ANALYZE, BUFFERS)` on a separate, analyzed fixture database showed 149 cached block hits for the merged query and 149 across the release account and feed statements. Both returned the expected page. The median of three samples was 2.14 ms of execution for the release pair and 2.27 ms for the merged statement. The plans used the Activity user index to get 52 rows, then built a hash from a sequential scan of 4,160 rounds. Test that join with many unrelated rounds and small viewer pages. A version that probes related rounds by ID would be worth comparing if the hash scan grows with unrelated history. Keep visibility and block filters ahead of the page limit in that comparison.

Raw follow-up results, SQL plans, the candidate patch and build/test evidence are in `.dev/capacity-run.rbe58P4j/`, `.dev/capacity-run.yzIL9Az9/` and `.dev/replica-headroom.Ltal6Tss/`. The candidate wrapper exited with a shell error after writing every phase and reconciliation check because its file was edited while it ran. A fresh smoke test of the final script exited zero with exact tallies and no refused requests. Its raw output is in `.dev/capacity-run.NzuwCCa9/`.

### Follow-up on polling, query plans and admission

Mobile now staggers the 15-second feed schedule by up to 1.5 seconds and the 30-second unread badge schedule by up to 3 seconds. Eligible background reads also add up to one second to the server's `Retry-After` interval. The 30-second private-content deadline still runs from the start of the last successful authorization check. Entry into the foreground and explicit refresh continue immediately when the server backoff permits. The mobile tests verify cached-body revalidation, access expiry, sign-out and badge retry coalescing alongside the new cadence bounds. [Mobile timing policy](../../apps/mobile/src/client-policy.ts)

Admission counters now distinguish `lane_limit` from `total_limit` per API replica and request type. The gateway log identifies the upstream that returned a refusal. The transition profile records PgDog, Hikari, PostgreSQL wait events and WAL sync deltas alongside those counters. This lets a short read-lane pulse be distinguished from overall API exhaustion and writer-pool pressure. [Transition profile](../../config/benchmarks/compose-capacity/profiles/activity-transition.conf) · [Observability guide](workstation-observability.md#read-an-api-burst-in-grafana)

The lookup trial changed only the round join inside the Activity view. Comparing the complete authorized output for the same viewer produced the same digest and 52 rows. The feed page used the same sort, limit and visibility conditions in both plans. Median warm execution is from three paired SQL measurements on the same disposable database.

| Total rounds | Existing join | Forced primary-key lookup | Existing query plan |
| ---: | ---: | ---: | --- |
| 4,160 | 2.20 ms | 3.41 ms | Sequential scan to build the rounds hash |
| 204,160 | 1.70 ms | 3.91 ms | 52 primary-key probes |

PostgreSQL already switches to ID lookups when the rounds table grows. The forced join also changed other planner choices. At 204,160 rounds it scanned and hashed 8,001 accounts. This is the reason to retain the adaptive join while qualifying the one-statement Activity read and collecting workload measurements. Raw plans and output digests are in `.dev/capacity-refinements.KAYWDbBu/`.

Both 4× arms used the merged Activity API, four replicas, two fixture senders and PgDog at 16. The migration JAR selected the existing V59 view or the disposable V60 lookup trial. Each arm repeated a 45-second 4× step after another spell at 1×. API requests/s count first-pass ballot and read successes. The 503 column also includes a refused photo step, if present.

| View | 4× step | Requests/s succeeded | Retryable 503s | PgDog active / waiters, sampled peak | Ballots reconciled | Gate |
| --- | --- | ---: | ---: | --- | ---: | --- |
| V59 | First | 1,480.2 | 590 | 14 / 0 | 14,400 | Miss |
| V59 | Second | 1,491.6 | 80 | 6 / 0 | 14,400 | Miss |
| V60 trial | First | 1,486.9 | 290 | 6 / 0 | 14,400 | Miss |
| V60 trial | Second | 1,493.1 | 10 | 6 / 0 | 14,400 | Pass |

On V59, 487 of the 589 first-step API-stream refusals fell in the first ten seconds. The read and ballot lane counters explained the refusals across all four replicas, with zero increments in the total-limit counters. The highest sampled window mean WAL sync time was 1.41 ms in the first step and 0.85 ms in the second. Both configurations reconciled every tally and passed recovery. The lookup trial had fewer refusals and lower Activity SQL execution time in these short fixture phases. It ran after V59, and the large-table plan told a different story. Keep the existing join and treat the best short burst as a measured result for its fixture, with more repetitions needed to establish causality. Raw phase reports are in `.dev/capacity-run.4dXTRA5F/` and `.dev/capacity-run.SvRx4GGI/`.

The 30-minute qualifying 2× run uses the existing join, SeaweedFS, 10% JVM trace sampling through Alloy to Tempo, Loki and a 512 MiB streaming standby. The soak uses conditional Activity reads with 48 historical items per viewer and 12 signed photo uploads per minute. All application requests use the writer through PgDog. An initial direct 1× start on this disposable stack shed 520 requests including a photo check. It sampled all 16 PgDog slots active, with 48 waiters, and finished with zero refusals in its last ten seconds. The sustained run starts after passing separate 10%, 50%, and 100% warm-up phases. The warm 1× phase passed with ballot p95 6.2 ms and Activity p95 4.4 ms. This setup distinguishes sustained capacity from cold startup pressure.

#### Thirty-minute 2× result

The warmed run passed the 0.1% first-attempt failure gate on every stream. It completed 1,343,856 of 1,344,000 offered API requests, or **746.6 requests/s** with a **0.0107%** refusal rate. There were no dropped, invalid or transport-failed requests. The driver recorded first attempts without replaying refusals in this phase.

| Operation | Offered | Successful | p95 / p99 | Retryable 503s |
| --- | ---: | ---: | --- | ---: |
| New ballots | 288,000 | 287,960 | 5.1 / 9.5 ms | 40 |
| Activity reads | 576,000 | 575,940 | 3.2 / 4.5 ms | 60 |
| Closed results | 480,000 | 479,956 | 2.5 / 3.8 ms | 44 |
| Signed photo workflows | 360 | 360 | 1,030 / 1,529 ms | 0 |

Every acknowledged ballot matched the committed rows and the exact tally. All 360 photo rounds were unique and published. The fixture sender group accepted 72,960 deliveries and finished with nothing pending. The 40 refused ballots account for the difference between the requested and stored ballot counts. The Activity endpoint served 562,055 revalidations with 304, or 97.6% of successful Activity reads in this extended workload.

| Resource | Sampled peak |
| --- | ---: |
| PostgreSQL writer | 1.77 logical cores and 444.4 MiB under a 2 GiB limit |
| Four API replicas, summed | 1.85 logical cores and 1,499 MiB |
| Two fixture senders, summed | 0.28 logical cores and 509 MiB |
| Redis | 0.007 logical cores and 7.4 MiB |
| PostgreSQL standby | 0.21 logical cores and 168.2 MiB under a 512 MiB limit |
| PgDog active / waiting | 16 / 41 in a late sample, with zero waits in the other 156 samples |
| Oldest tally work | 274 ms |

The first 24 minutes had zero refusals. The largest ten-second window contained 93 late refusals. One late resource sample had a full PgDog pool, 41 waiting clients and 15 PostgreSQL sessions waiting on the WAL-write lightweight lock. In the same sample two API replicas had 13 and 10 pending Hikari checkouts. The database deadlock counter stayed at zero. The writer recorded 3,096,157 commits and about 848 MiB of WAL across the phase and its reconciliation checks. The standby streamed in all 157 samples and had at most 6,736 bytes of replay distance. PostgreSQL spent about 547 cumulative seconds on the Activity SQL statement, compared with 85 seconds on ballot insertion and 48 seconds on summary refresh. Conditional responses kept repeated bodies off the wire while the application still evaluated the feed.

Alloy accepted 831,158 spans during the before-to-after collection window and exported 79,981 to Tempo, with zero refused spans. Loki returned about 1.37 million synthetic API log entries in its 35-minute query window. Ten requests were matched between Loki and Tempo after the run.

Use the 2× result as the measured sustained floor for this warmed workstation configuration. Qualify 4× separately as a burst gate. The evidence supports keeping four replicas and PgDog at 16, retaining the optimizer's normal join choices and staggering repeated mobile traffic. The resource headroom measured here covers the mixed API, notification and storage path with fixture providers. Raw workload, integrity, resources, SQL and telemetry are under `.dev/capacity-refinements.KAYWDbBu/soak/`.

## Java profiling and database review

JProfiler 16.3.1 recorded offline CPU, allocation, JDBC, HTTP and GC data on one API replica and one notification sender. Java Flight Recorder captured separate replicas in the same warmed signed workload, then captured another 4× step. The stack used four APIs, two fixture senders, PgDog at 16, conditional reads and 48 historical Activity items per viewer. Trace export was off. The Java sampling probability was still 1.0 in the diagnostic profile. The JProfiler attach coincided with the ten-second window containing 91 of the 92 refusals in the diagnostic 2× phase. The 30-minute unprofiled run is the capacity measurement. The diagnostic 2× and 4× batches each reconciled 14,400 ballots and all fixture deliveries.

| Flight Recorder view, one API replica | Warmed 2× | 4× step |
| --- | ---: | ---: |
| Execution samples | 1,279 | 859 |
| Samples with JWT code on stack | 15.5% | 17.1% |
| Samples with Jackson on stack | 7.0% | 8.9% |
| Samples with completion logging or Logback on stack | 6.7% | 7.1% |
| Recorded socket-read time with Activity on stack | 80.0% | 68.1% |
| GC pauses, count and maximum | 240, 3.8 ms | 225, 10.4 ms |
| Recorded virtual-thread pinning and slow monitor entries | 0 / 0 | 0 / 0 |

Call-stack shares are inclusive and overlap. ETag finalization and body hashing appeared on 2.0% and 3.7% of CPU sample stacks. The larger cost remains fetching the page and serializing its authorized body. The sender yielded only 34 CPU samples in the steady window. That sample supports a low observed CPU load and leaves fine-grained sender comparisons open. The short measured GC pauses put application and query work first.

A separate PostgreSQL review ranked Activity first. It used 547 cumulative SQL execution seconds in the prior 2× soak, followed by ballot inserts at 85 seconds and tally refresh at 48 seconds. Before adding an Activity index, test the direct tuple cursor predicate under deep, uneven histories and compare generic and custom plans. Earlier testing found a small benefit from adding the cursor tie-breaker to the index and a regression from forcing a related-round lookup. Preserve current primary visibility checks and the authorization snapshot for private results. The late writer wait warrants finer WAL and checkpoint sampling ahead of changing pool size or durability.

In the 60-second unprofiled 2× control with `pg_stat_statements.track_planning` enabled, PostgreSQL recorded 26.83 seconds of planning and 27.77 seconds of execution across 19,199 Activity statements. There were 8,930 plans. This is measured work in a disposable planning diagnostic, with the instrumentation overhead present throughout. It makes cursor-specific SQL and prepared-plan behavior the next Activity experiments.

The narrow result-access candidate reads host, open and voted flags using the existing ACL and primary transaction. It retains the full round projection for other callers. Across both round-access statements, PostgreSQL planning and execution fell from 11.78 s to 8.64 s in the matched 2× arm. Closed-results p95 / p99 improved from 4.4 / 6.2 ms to 4.0 / 5.3 ms. Both arms passed every stream and reconciled all 9,600 ballots. Sampled median API CPU was 1.16 cores in the control and 1.32 in the candidate. A single pair supports the reduced query work and leaves the application-wide CPU impact open. The combined code with the pre-existing ballot transaction edit passed all 56 PostgreSQL-backed API and admission checks.

Using the same API binary, 10% local trace sampling finished the diagnostic at 746.7 successful requests/s, with zero refusals. The full-sampling control finished at 746.7 requests/s with one refusal. Median combined API CPU was 1.20 logical cores at 10% and 1.16 at full sampling. Across ten resource samples per arm, the measured peaks were 2.97 and 3.83 cores. Closed-results p95 / p99 was 4.2 / 5.7 ms at 10% and 4.4 / 6.2 ms in the control. This single comparison with export disabled did not demonstrate a median CPU saving. The production-style trace policy and 30-minute capacity results have their own evidence above.

The steady JProfiler `.jps` snapshots and the steady and burst JFR files are under `.dev/capacity-run.dtYb2PSj/`. Flight Recorder provided the analysis here while JProfiler snapshot export awaited license activation. The exact test setup, analyzed stacks, source patch and matched trial summary are under `.dev/jvm-profile.ouEXCivF/`.

## Combined CLI profiling · 7 December 2026

The disposable Linux run used pinned API, migration and sender JARs built from the working tree at base `8783b49`. Its four API replicas and two fixture senders shared a 16-slot PgDog pool, a PostgreSQL primary and streaming standby, and SeaweedFS. API JVM trace sampling was 10%. Prometheus and Grafana recorded per-replica time series, and Loki and Tempo supplied linked request examples. The runner aligned its offered-load windows, PostgreSQL counter deltas and profiler captures on UTC timestamps.

JProfiler 16.3.1 activated its 10-day evaluation from the CLI. The startup agent exposed its control MBean through Java's local attach channel after `jpcontroller` failed to discover the container JVM's unnamed UID. Separate CPU/JDBC and allocation passes exported CSV and XML, and a short JDBC recording exported 3,437 events with no UUIDs in the event descriptions. Separate Flight Recorder runs captured the API, photo pipeline and sender.

| Workload | Result |
| --- | --- |
| Warmed 30-minute 2× control | **746.66 successful API requests/s**, zero dropped iterations and 11 retryable ballot refusals. All 287,989 acknowledged ballots reconciled, all 360 photos published once, and all 73,308 expected fixture deliveries drained. Ballot, Activity and closed-results p95 were 6.1, 3.9 and 3.1 ms. |
| Three 45-second 4× bursts | **201, 81 and 312 retryable refusals**, all attributed to per-lane limits. PgDog peaked at 44, 31 and zero sampled waiters. All three 1× recoveries had zero refusals. The 4× phases exceeded the first-attempt refusal gate. |
| Signed photo workflows | All 60 fixtures at 12/minute and 240 at 48/minute published and verified both variants. Final PUT to verification rose from **0.51 to 1.02 s p95**. With real CPU OpenModerate and OCR at 12/minute, all 60 photos completed both variant checks, and sampled durable observation reached **1.91 s p95**. The GPU was shared with the beta during this run. |
| Immediate and 750 ms fixture provider | The sender used concentrated ballot arrivals and 25 fixture devices per recipient. Local processing was **16.75 and 18.39 ms P96** across 1,242 and 1,227 full batches of 25, respectively. Both passed the 500 ms sender target. Delayed provider wait was 750.16 ms P96. All expected deliveries drained in both arms. |

Activity used **571 cumulative PostgreSQL execution seconds** and returned 304 for 97.6% of successful reads in the 2× control. In the warmed 2× profile, the normalized Activity statement averaged 1.45 ms at JDBC on one replica and 0.74 ms on PostgreSQL across the same window. These are averages from different populations. Activity appeared on 73% of recorded slow socket-read time in the separate JFR pass, whose longest GC pause was 3.3 ms. The deep-history diagnostic measured 3.5 ms p95 on ordinary first pages, 4.3 ms on deep cursor pages and 9.0 ms on deep search. The deep-search and poll-timing comparisons are recorded in the [follow-up results](#profiling-follow-up-results).

The private evidence bundle at `.dev/combined-profiling.pR87976L/` contains 38 phase reports, 11 recordings, the correlated `profile-summary.json`, `phase-summary.csv`, the artifact hashes in `manifest.json`, and the six PostgreSQL plans under `api-deep-planning/`. The disposable Compose resources and synthetic credentials were removed after verification.

### Profiling follow-up results

The CLI profiling and its four diagnostic follow-ups are complete. The follow-up lab reused the pinned JARs, four API replicas, two fixture senders, the 16-slot PgDog pool, a PostgreSQL primary and standby, and SeaweedFS. Workloads ran one at a time with synthetic accounts and fixtures.

| Follow-up | Result and decision |
| --- | --- |
| Deep Activity search | The candidate prefiltered IDs and checked them through `visible_activity`. All six fixture cases agreed on ordered IDs, the page boundary and `has_more`, including tied timestamps and hidden invitations. Across three warmed pairs, median SQL execution rose from **2.26 to 17.54 ms**. The prefilter scanned 2,567 older items while the existing plan examined 434 to fill the page. Keep the existing query. |
| Abrupt 4× admission | Four 45-second runs each offered 67,200 API requests. The paced runs had **2 and 771** retryable refusals. Moving one quarter of closed-results viewers into the first second of every 15-second cycle yielded **611 and 225**. The result reversed between the two pairs. The lane counters accounted for all refusals. The second pair sampled 48–50 PgDog waiters and up to 15 PostgreSQL WAL-write lock waits, with zero Hikari checkout timeouts. All four 1× recoveries had zero refusals. This comparison leaves the cause of the recurring 4× pulses open. |
| Photo worker poll | The 500 ms arm ran first, followed by 1,000 ms. Each 90-second arm verified all 72 signed dual-variant uploads at 48/minute. Switching from 1,000 to 500 ms reduced the time from the final PUT to the database `SUCCEEDED` transition from **833 to 183 ms p95**, and the time to client verification from **1,014 to 510 ms p95**. Claim SQL calls rose from 365 to 734. The 1,000 ms arm had two retryable ballot refusals within the workload gate. The database timestamp records the writer's transition inside the publication transaction, before commit. The 500 ms interval is a candidate for target-host validation. |
| Delayed sender capacity | With two senders, 25 fixture devices per recipient and a 750 ms provider delay, oldest sampled due-delivery age peaked at **0.43 s at 1.5×**, **7.32 s and 5.25 s at 1.7×**, and **16.07 s at 2×**. In-window local batch P96 was 15–18 ms across 158–196 full batches per phase. Each phase drained. The queue grew at both tested rates above 1.5× during these short runs. The first 1.7× run recorded a harness error after data capture and the repeat completed cleanly. |

Acknowledged ballots and expected fixture deliveries reconciled, and the measured workloads had zero generator drops and transport failures. The photo audit trigger setup was corrected before measurement. The disposable resources and synthetic credentials were removed after verification.

The raw workstation evidence is under `.dev/optimization-pass.ttDR5yTU/`, with `lab/profile-summary.json`, the Activity plans in `activity/`, `burst/paired-summary.json`, `photo/paired-summary.json`, and `sender/queue-capacity.json`. The broader capacity work still tracks the native Mac comparison and qualification on the intended deployment. [Public beta release gate](../adr/in-progress/0001-workstation-beta-and-performance-testing.md#public-beta-release-gate)

## RAM-backed builds on Fedora

On Fedora, `./scripts/dev android:apk`, `./scripts/android-device-apk` and `./scripts/android-https-apk` automatically use the installed `~/.local/bin/ram-build` launcher. It allows one build at a time and sets its cgroup ceiling to the smaller of 8 GiB and the host's available memory minus 4 GiB. If available memory drops below 4 GiB during the run, the launcher stops its own build scope. The budget already accounts for the running emulator, Kubernetes and other host processes.

Both k3d clusters share logical CPUs `2-15,18-31` across 14 physical cores. The launcher places builds on `0-1,16-17` across two physical cores and gives them lower scheduling priority. It normally caps their combined CPU time to two logical CPUs. Use `MOBILE_ANDROID_CPUSET` for controlled placement experiments. Add the two clusters' workload requests when planning capacity for this workstation because they share the same Kubernetes CPU pool.

The GitHub Actions `verify` and `release` jobs use GitHub-hosted Ubuntu runners. On Fedora, local runs of `./scripts/dev check`, `./scripts/dev release:check`, `./scripts/dev backend:verify`, and `./scripts/dev api:generate` use the installed launcher and share its lock with APK builds. Set `JAVA_HOME` to a complete JDK 25 for backend compilation and verification. The workstation JDK is under `~/.local/opt/jdk-25.0.5.1`.

The scope caps the check process and its descendants. Docker starts test containers in separate cgroups. Their memory use counts toward the host headroom tracked by the guard. The edge release check puts Docker bind fixtures in a host-visible directory on the user's runtime tmpfs. The launcher removes that directory when the check ends.

Maven uses two reactor threads, a 4 GiB default heap per JVM, and a 4 GiB scratch mount. Regular Gradle builds use a 2 GiB heap and a 2 GiB scratch mount. Gradle and SDK Ninja each use one worker, Kotlin runs in the Gradle JVM, and Metro uses two workers. Crash-enabled signed APKs request a 4 GiB Gradle heap for R8 inside the same build ceiling.

On the Fedora workstation, `MOBILE_ANDROID_FAST_BUILD=true ./scripts/android-device-apk workstation` enables the faster Android profile. With the full 8 GiB build budget available, the launcher allows two native Ninja jobs and up to four CPU threads on the same two physical cores. A smaller budget uses one Ninja job and the regular CPU quota. The profile uses one Gradle worker and the normal signed R8 heap. If `ccache` is installed, it keeps up to 2 GB of Android compiler outputs in the NVMe cache for reuse across signed staging directories.

On 9 December 2026, fresh builds of the Worklets native targets for ARM64 and x86_64 took 97 seconds with one Ninja job and 65 seconds with two jobs. The two-job run peaked at 2.20 GiB under the same 8 GiB limit. A repeat in a fresh staging directory reused four compiler outputs and took 66 seconds overall. The full signed APK still needs timing with the faster profile.

Each guarded build mounts its private RAM disk under `/run/user/$(id -u)` and points `TMPDIR`, `TMP`, and `TEMP` to it. Its used memory counts toward the build's cgroup ceiling and the mount is released when the build ends. The shared `/tmp` has its own mount and includes emulator and desktop temporary files. Use `findmnt -T /tmp` and `df -h /tmp` to check its separate limit and usage.

Gradle, Maven, and pnpm reuse their disk caches. Guarded Android builds also reuse the Node compile and Expo Metro caches under `${XDG_CACHE_HOME:-$HOME/.cache}/howuliking`.

The local APK build keeps Gradle's incremental outputs in the checkout for the next build. Signed APK builds create a disposable native staging directory on NVMe under the cache directory so the full tree fits within the build's memory ceiling. Set `MOBILE_ANDROID_STAGE_ROOT` to an existing directory to choose its parent. The launcher cleans up its staging directory on completion, failure, or cancellation. Finished APKs are published under `.dev/mobile`.

For local native checks, boot one Android emulator and wait for it to finish starting before building. Set `MOBILE_ANDROID_JAVA_HOME` to an installed JDK 17. Run `./scripts/dev android:apk --offline` once the Gradle dependencies are cached, then `./scripts/dev android:install`. This builds only the emulator ABI and keeps the emulator outside the build scope. Use this sequence for guarded builds while the emulator is running.

For JavaScript and TypeScript changes, reuse the installed development client with `pnpm --filter @howuliking/mobile exec expo start --dev-client --max-workers 2`.

On 9 December 2026, the cached local APK build in the older release checkout completed in 4m 23s with one read-only API 37 emulator running and the beta k3d node Ready. The build peaked at 3.20 GiB, the emulator scope peaked at 8.13 GiB including its temporary images, and the host had at least 15.6 GiB available. Gradle reported 1,130 up-to-date tasks.

## Single-API Compose control

On the MacBook, measure the current candidate with one Spring API container before the USB Android session. Use a clean checkout with the default local settings, no project dotenv overrides, a running Podman machine and the Compose ports free. Use a new project and signing directory so the seed lands on a disposable primary. Run from the repository root in Bash.

```bash
(
  set -euo pipefail
  run="compose-$(node -p "require('node:crypto').randomUUID()")"
  export COMPOSE_PROJECT_NAME="howuliking-$run"
  export LOCAL_IDENTITY_VOLUME="${COMPOSE_PROJECT_NAME}-auth_identities"
  state="$PWD/.data/$run"
  export LOCAL_AUTH_KEY_DIR="$state/auth" OBS_SECRETS_DIR="$state/observability"
  trap 'podman compose -p "$COMPOSE_PROJECT_NAME" -f compose.yaml down --volumes' EXIT
  ./scripts/dev up
  node scripts/beta-capacity.mjs seed "$run" --smoke |
    podman compose -p "$COMPOSE_PROJECT_NAME" -f compose.yaml exec -T postgres \
      env PGOPTIONS='-c search_path=howuliking' psql -Xq -v ON_ERROR_STOP=1 -U howuliking -d howuliking
  BENCH_API=http://127.0.0.1:8080 BENCH_ISSUER=http://127.0.0.1:4433/ \
    BENCH_SIGNING_JWKS="$LOCAL_AUTH_KEY_DIR/signing.jwks.json" \
    node scripts/beta-capacity.mjs run "$run" --smoke | tee "$state/smoke.json"
)
```

The 30-second control schedules 60 fresh ballots, 120 Activity reads and 200 closed-result reads. Keep the JSON and candidate revision with the run evidence. The workstation capacity baseline uses one pod on Linux. To investigate Kubernetes overhead specifically, collect a one-container control on **the same Linux host**, matching the image, dependencies, network path, resource limits, seed and load. Daily Compose and workstation Helm differ in several of those settings.

### Fedora mixed Compose repeat · 3 December 2026

Two current Spring API containers behind private Nginx used a shared eight-connection PgDog pool, one PostgreSQL primary, S3Mock and synthetic accounts. Each 120-second sample offered 9,600 fresh ballots, 19,200 Activity reads, 16,000 closed-result reads and 16 photo publications with distinct approved variants. The first run overlapped the Android Gradle build. The repeat used a fresh workload seed after the builds and automated backend tests finished. Production services and their data were outside the test project.

| Sample | Vote p95 | Activity p95 | Results p95 | Result |
| --- | --- | --- | --- | --- |
| During Android build | 1,384.1 ms | 1,148.3 ms | 1,178.0 ms | 70 vote, 124 Activity and 108 result requests returned 503. One photo polling sequence failed. API logs recorded JDBC connection-acquisition errors. |
| Repeat | 4.9 ms | 2.1 ms | 2.5 ms | All 9,600 ballots reconciled. All reads and 16 photo checks passed with zero failures, invalid responses or drops. Photo publication p95 was 503 ms after both uploads finished. |

A separate 30-second mixed smoke verified 60 ballots, 120 Activity reads, 200 result reads and two photo publications. In a negative control, a loopback relay returned detail bytes for one thumbnail. The benchmark failed with one invalid authorized read even though it recorded zero request failures. The follow-up below reproduces the database checkout failures under measured CPU contention.

Use the Compose result as a two-minute control. The release gate calls for a 30-minute sample with a primary and standby, telemetry and eight stalled uploads. The matched native Mac and target Hetzner comparisons require their own environments. [Capacity gate](../adr/in-progress/0001-workstation-beta-and-performance-testing.md#public-beta-release-gate)

For a mixed control, append `--uploads-per-minute=12` to the runner command. By default, a loopback HTTP run accepts signed upload URLs at `http://127.0.0.1:9090`. If the disposable Compose project publishes S3Mock on a different loopback HTTP port, set `BENCH_UPLOAD_ORIGIN` to its exact origin, such as `http://127.0.0.1:19090`. Configure the app to sign URLs for that same origin. The HTTPS workstation runner accepts signed uploads only at `https://photos.objects.bench.test:18443`.

### Android build contention · 3 December 2026

An instrumented 120-second repeat while rebuilding the Android bundle on the unrestricted host reconciled all 9,600 ballots and verified 16 publications. It recorded zero Hikari checkout timeouts and zero PgDog waiters at the one-second samples. To isolate CPU contention, the next tests held both APIs, Nginx, PgDog, PostgreSQL and S3Mock on CPUs `4-5,20-21`, two physical cores on this workstation. The 30-second control without a build passed. Both 60-second follow-ups rebuilt the Android bundle with the same Gradle command, offered identical traffic and kept both Hikari and the shared PgDog pools at eight.

| Android build placement | Vote p95 | Activity p95 | Results p95 | Database and workload outcome |
| --- | --- | --- | --- | --- |
| Shared physical cores | 2,201.3 ms | 2,056.7 ms | 2,019.5 ms | Both Hikari pools filled, with 464 checkout timeouts and up to eight sampled PgDog waiters. The runner saw 464 HTTP 503s, five HTTP 500s and 461 transport failures. |
| Separate physical cores | 6.8 ms | 3.1 ms | 3.7 ms | Zero Hikari checkout timeouts and zero sampled PgDog waiters. All 4,800 ballots reconciled, all 17,600 reads passed, and both variants of all eight photos matched. Zero failures or drops. |

Collect qualification timings while builds are idle. For an intentional overlap on Linux, put build work on separate physical cores with `MOBILE_ANDROID_CPUSET`. The option pins Expo prebuild and Gradle and starts a fresh Gradle process so Android cannot reuse a daemon with a different affinity. Use `lscpu -e=CPU,CORE` to identify sibling threads and choose cores outside the test services' allocation. For the allocation above, `MOBILE_ANDROID_CPUSET=6-7,22-23 ./scripts/dev android:apk --offline` puts the build on separate cores. Capture build start and end, host CPU pressure, Hikari pending requests and checkout timeouts, and PgDog waiters alongside the result. The controlled trial establishes that CPU contention can reproduce the observed JDBC failure signature. The original run had no matching checkout and CPU samples.

### Android follow-up mixed retest · 4 December 2026

Two current APIs behind Nginx used the same eight-connection PgDog pool and disposable PostgreSQL and S3Mock. The signed 120-second sample started after the Android build and development bundle finished. Low-volume Android UI work used the same workstation. All 9,600 ballots reconciled, all 19,200 Activity reads and 16,000 closed-result reads completed, and both approved variants matched for all 16 photos. There were zero failures, invalid responses or drops. Vote, Activity and closed-result p95 were 197.6, 95.3 and 80.8 ms. Photo publication p95 was 1,743 ms after both uploads completed. Hikari and PgDog briefly queued requests, with zero Hikari checkout timeouts across 60 samples per endpoint. The active source of the brief waits remains unverified.

### Workstation capacity sweep · 4 December 2026

The API and Flyway artifacts from `f8a5f4a` ran on the Ryzen 9 5950X with a dedicated loopback Compose project, V57 PostgreSQL, Nginx, PgDog and S3Mock. The services shared four physical cores with SMT. The compact profiles used two physical cores with SMT. The load generator ran on separate cores. Each API had eight Hikari connections, a 640 MiB memory limit and one photo worker. PgDog shared eight primary connections. The suite used synthetic signed accounts, fresh cohorts for each step, and no external delivery. The retained CSV and raw samples are in `.dev/capacity-1204.sAx1X2f0/` on the workstation.

The 30-second control sent 60 fresh ballots, 120 Activity reads and 200 closed-result reads on each placement. Every request passed and all ballots reconciled. The Mac measurements are historical and use an older revision and different service placement. The table compares the workload only.

| Placement | Vote p95 | Activity p95 | Closed-result p95 |
| --- | ---: | ---: | ---: |
| Mac, one API and direct primary | 28.7 ms | 20.3 ms | 24.0 ms |
| Mac, two APIs, PgDog, primary and standby | 36.6 ms | 22.6 ms | 27.7 ms |
| Current workstation, one API and PgDog | 19.5 ms | 10.6 ms | 9.8 ms |

[Historical Mac control](../adr/done/workstation-and-privacy-evidence.md#local-verification-on-2026-11-22)

The mixed sweep uses 1× for 80 votes/s, 160 Activity reads/s and 2,000 closed viewers polling every 15 seconds. The API traffic scales together while photos stay at 12/minute. Each row below ran for 60 seconds. Both uploaded image variants were read back under an authorized session and compared with the submitted bytes.

| APIs | Load | Vote p95 | Activity p95 | Closed-result p95 | Failures / drops |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 1× | 5.6 ms | 2.5 ms | 2.8 ms | 0 / 0 |
| 1 | 2× | 5.3 ms | 2.1 ms | 2.3 ms | 0 / 0 |
| 1 | 4× | 18.8 ms | 5.5 ms | 5.9 ms | 0 / 0 |
| 2 | 1× | 5.9 ms | 2.6 ms | 3.0 ms | 0 / 0 |
| 2 | 2× | 5.0 ms | 2.0 ms | 2.3 ms | 0 / 0 |
| 2 | 4× | 22.1 ms | 6.9 ms | 6.4 ms | 0 / 0 |
| 2 | 5× | 276.7 ms | 268.1 ms | 228.4 ms | 0 / 0 |
| 2 | 6× | 908.4 ms | 883.8 ms | 819.0 ms | 320 / 0 |

At 6×, PostgreSQL contained 28,761 of the 28,800 offered ballots. The client received 28,738 successful ballot responses, a difference of 23. The two Hikari pools peaked at 526 and 555 pending callers, and PgDog reached eight waiting clients. Hikari reported zero checkout timeouts and the API containers recorded no OOM kills or restarts during this trial. HTTP 500 and transport outcomes accounted for the failed requests. The exception classes for those 500s were unverified.

The matched 45-second 4× comparison used the same offered rate and mapping of fixture voters to rounds in fresh cohorts. It changed the ballot arrival order. Both runs reconciled 14,400 ballots and all reads and photos. The standard runner sent the 100 ballots for each round consecutively. Interleaving rounds reduced vote p95 from 16.6 ms to 6.8 ms and the mean execution time of the PostgreSQL round-lock statement from 1.834 ms to 0.088 ms. Peak sampled PgDog waiters fell from seven to zero. This demonstrates that concentrated ballots can tie up the shared connection budget while they wait on the same round. At 6× with interleaved rounds, all 28,800 ballots reconciled and every read and photo passed. Vote p95 was 13.5 ms, Activity 7.4 ms and closed results 7.7 ms.

The photo burst kept API traffic at 1× and offered 180 photos/minute for 45 seconds. Both configurations published all 135 and returned the exact detail and thumbnail bytes. With the polling interval at 1,000 ms, publication p95 after the final PUT was 22.1 s and the sampled outstanding queue peaked at 44 jobs. At 500 ms it was 1.0 s and peak outstanding was one job. Each API retained one worker. This measures the local dispatch cadence and S3Mock workload. Hosted storage and model latency need their own measurements.

With the services on two physical cores, both APIs reached readiness and then started the 1× workload from cold. That 90-second sample produced 138 HTTP 503s, matching 138 Hikari checkout timeouts. The wait queues cleared within about 18 seconds of the first sample. The warmed repeat reconciled all 7,200 ballots with zero failures or drops, at 5.5 ms vote p95 and 2.3 ms Activity p95. The warmed 2× run had 0 failures and 0 drops, with vote and Activity p95 of 7.5 ms and 2.6 ms. The two-core 4× run missed both latency targets and dropped 207 iterations. These CPU allocations are local workstation reference points. Target-host qualification needs the intended CPU allocation, storage, network and a loaded restart as well as a warmed plateau. [Sustained gate](../adr/in-progress/0001-workstation-beta-and-performance-testing.md#public-beta-release-gate)

### PostgreSQL, Redis and gateway follow-up · 4 December 2026

The live Grafana data sources covered the beta, while the capacity generator used a disposable Compose project. For the earlier 6× window the live dashboard showed five application database sessions, about 8.6–9.1 commits/s, zero sampled pool waiters and zero reported deadlocks. Live Redis used 1.48 MiB with zero blocked clients and evictions. The live Loki search returned no matching synthetic project or failed API entries for that window. The PostgreSQL primary container used 6 millicores and 85 MiB in a later point-in-time Metrics API sample. The live application database was 12 MB and shared the primary with Kratos. [Database configuration](workstation-postgres.md) · [Collector scope](workstation-observability.md#find-an-event-in-loki)

A fresh V57 Compose repeat used the same four physical cores, two APIs and 12 photos/minute. Both Hikari pools stayed at eight. The only configured difference between the two load ladders was PgDog's shared upstream pool cap. The phases ran sequentially against fresh synthetic cohorts in the same database. Each row ran for 60 seconds.

| PgDog cap | Load | Vote p95 | Activity p95 | API failures | Peak PgDog waiters |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 8 | 5× | 539.1 ms | 491.6 ms | 0 | 8 |
| 12 | 5× | 270.1 ms | 243.1 ms | 0 | 4 |
| 8 | 6× | 848.9 ms | 825.8 ms | 51 | 8 |
| 12 | 6× | 791.4 ms | 759.2 ms | 146 | 4 |

At 5×, the larger pool helped API response times in this pair of samples while mean execution time of the round-lock statement increased from 10.2 to 20.7 ms. At 6×, the larger pool still missed the latency targets. All 146 non-success API responses in that row were HTML HTTP 500s from the gateway and had no upstream status. A dedicated repeat recorded 855 such Nginx responses with `socket() failed (24: No file descriptors available)` while connecting upstream and another 210 `accept4()` failures with the same error. Both benchmark Nginx workers were sampled at their 1,024-descriptor soft limit. The live gateway declared 4,096 worker connections and its workers had a 1,024-descriptor soft limit. The inspected workers used 16 and 18 descriptors at the time. The repeat logs and descriptor samples are in `.dev/db-gateway-1204.CFjKbsw4/` on the workstation. The independent database counters in the eight-connection 6× run recorded about 357,700 transactions including reads, 45.9 MB of WAL, 0.85 ms mean WAL sync time and zero deadlocks. PostgreSQL used 221% median container CPU and peaked at 207 MiB. The two Java applications used 109% and 112% median CPU and peaked at 603 and 594 MiB. Here 100% CPU is one logical CPU. Redis used 0.13% median CPU and 5.9 MiB peak in the container sample, with 1.35 MiB of Redis-managed memory. The test excluded push delivery and Redis recorded only the diagnostic commands during the measured interval.

On the disposable database, the uncontended round-lock statement took 0.323 ms and used the round primary key plus the recipient and ballot indexes. Activity took 0.656 ms and used `activity_items_feed`. The small fixture inbox sorted four rows in 26 KiB. The concentrated-write workload makes lock duration and pooling the first optimization targets. Test plans again with a long per-user Activity history before changing its indexes. Keep synchronous commits for ballot receipts. The raw per-phase resource samples, counter deltas, and execution plans are in `.dev/db-capacity-1204.sOEmyl4K/` on the workstation.

### Larger API and sender replica test · 4 December 2026

The isolated candidate used eight physical Ryzen cores with SMT, a separate runner CPU set, PostgreSQL V57 at 2 GiB with statement tracking, a shared sixteen-connection PgDog pool, and Nginx with an 8,192-file soft limit per worker. The API used the shorter round-lock query and inserted ballot and scores in one database call. Each API had sixteen Hikari connections and each sender had six. In this disposable environment the API and senders used the same PgDog login. The live deployment uses separate API and sender pool budgets. Each phase used a fresh synthetic cohort and 12 local fixture-device registrations. All fixture deliveries used the credential-free local provider.

| APIs | Senders | Load | Vote p95 | Activity p95 | Failures / drops | Fixture deliveries | Latency gate |
| ---: | ---: | --- | ---: | ---: | ---: | ---: | --- |
| 2 | 1 | 6× concentrated | 282.9 ms | 251.1 ms | 0 / 0 | 7,056 | Pass |
| 4 | 2 | 6× concentrated | 312.8 ms | 278.7 ms | 0 / 0 | 7,056 | Pass |
| 4 | 2 | 8× concentrated | 553.9 ms | 535.5 ms | 0 / 0 | 9,360 | Missed target |
| 4 | 2 | 8× interleaved | 16.7 ms | 9.2 ms | 0 / 0 | 9,360 | Pass |

Each tabulated measurement ran for 60 seconds. Both sender replicas handled deliveries and the queues drained after every phase. The initial cold two-API 1× run produced 38 failed requests. The subsequent warm runs with the higher limits exposed the remaining effect of concentrated writes on the shared database, including the case where requests succeeded after the latency budget was exceeded. Raw results are in `.dev/replica-capacity-1204.Hpjp8Dsw/` on the workstation.

The live configuration changes were verified separately on Helm revision 23. PostgreSQL restarted with a 2 GiB limit, statement statistics in the app and identity databases, and a readiness probe under the `postgres` operating-system user. Nginx workers reported an 8,192-file limit. PgDog reported 16 upstream connections for the API role and six for each sender role. Live kept one API and one sender. [Database operating settings](workstation-postgres.md#running-configuration)

## Repeat the Compose capacity tests

Use `scripts/workstation-capacity mixed-moderation` to exercise API, sender and CPU moderation together with three API replicas. [Profile and local model setup](../../config/benchmarks/compose-capacity/README.md)

From the repository, run `scripts/workstation-capacity smoke`, `scripts/workstation-capacity pool-compare` or `scripts/workstation-capacity replicas`. All three start disposable loopback services. The editable profiles set replica counts, pools, load rate, phase duration, photo rate and ballot order. The script retains phase reports and removes the synthetic database and containers. [Setup and editable profiles](../../config/benchmarks/compose-capacity/README.md)

### Shared pool comparison · 4 December 2026

Four APIs and two senders kept their Hikari limits at 32 and 12 throughout the run. Each pool had a 1× warm-up before 60 seconds of concentrated 8× load, about 2,987 offered requests per second across ballots, Activity and closed-round reads. Both 1× phases passed with 2,400 verified ballots and 648 fixture deliveries each.

| Shared PgDog slots | Successful API requests/s | Vote p95 | Activity p95 | Failed API requests | Runner drops | Peak PostgreSQL memory |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 16 | 1,835 | 4,722 ms | 4,575 ms | 66,540 | 2,564 | 237 MiB |
| 32 | 1,479 | 2,784 ms | 2,568 ms | 90,055 | 387 | 397 MiB |

The API counts exclude photos. Only requests with responses contribute to latency percentiles. Transport failures rose from 51,541 to 87,128, and neither phase reconciled all ballots with acknowledged responses. PostgreSQL reached the configured pool size in both trials. The 32-slot trial sampled up to 20 backend waits on tuple locks, about 3.65 CPU cores in use by PostgreSQL, and up to 629 MiB in an API container with a 640 MiB limit. PostgreSQL memory stayed below 400 MiB of its 2 GiB limit. In the 32-slot trial, the sender counter reported 4,512 acceptances against 4,500 expected for that cohort. The counter aggregates deliveries across cohorts, so the 12 additional acceptances could not be attributed to individual notifications.

The PgDog caps were reached in both 8× phases. At 16 slots, Nginx logged upstream HTTP 503s, and sample metrics showed Hikari callers waiting for a connection. PostgreSQL's round-lock statement took up to 3.0 seconds at 16 slots and 4.9 seconds at 32 slots. At 32 slots, the retained gateway log also contained `4096 worker_connections are not enough` alerts. The alerts confirm the gateway hit its connection ceiling during overload. The transport counter in that run grouped client timeouts and socket failures, so it cannot assign every failed request to one cause.

The successful rates in the table are totals across four API replicas over each 60-second offered window. The sender replicas only handled background notifications. The earlier smaller-Hikari run passed at 2,240 API requests/s with two replicas at 6× concentrated load, and at about 2,987 with four replicas at 8× interleaved load. In a separate one-API test on four shared physical cores, the highest tested 4× phase passed at about 1,493 API requests/s. The laptop and live workstation each require their own sustained capacity measurement.

The isolated test shared one upstream login and ran the limits in sequence on the same database. Runtime and sender pools are separate live. The 8× trial did not establish an improved capacity limit from doubling PgDog alone. A first attempt with 16 shared slots also failed under concentrated load. That attempt stopped at the pool transition when the runner used an old metrics address. The runner now resolves the published address again and verifies the effective pool at each phase. Raw results from the complete comparison are in `.dev/capacity-run.UTOJdCgF/`.

### Failure attribution after restoring the pools · 4 December 2026

At 8× concentrated load, four APIs and two senders with Java pools of 16 and six and a shared PgDog pool of 16 reproduced the failure. PostgreSQL filled the pool, with up to 53 sampled PgDog waiters and 11 sampled tuple-lock waits. PostgreSQL memory peaked at 221 MiB of the 2 GiB limit. The API logged 27,187 `CannotGetJdbcConnectionException` errors. Nginx logged 15,273 worker-connection-limit alerts. The runner broke down 112,933 API transport failures into 101,900 socket errors and 11,033 timeouts. Its 34,864 successful API responses equated to about 581 per second of offered time. The 1× warm-up passed all API requests and all 648 fixture deliveries. Raw results are in `.dev/capacity-run.1FkOOSeQ/`.

The next interleaved phase on the same stack stopped during its pre-load checks. Nginx recorded six 503s, and Spring logged six database resource exceptions. The shipped replica profile now measures the 8× interleaved workload before the 8× concentrated workload.

A fresh stack with the same replica and pool settings then ran 8× interleaved. It recorded about 1,401 successful API requests per second, 3,907 API HTTP 503s, and 86,015 API transport failures, including 69,088 socket errors and 16,927 client timeouts. Its round-lock statement dropped from 11.287 ms mean in the concentrated run to 0.940 ms. Nginx recorded nine worker-connection-limit alerts. Spreading votes reduced round-lock time, 503s and gateway limit alerts. The socket error count remained high even with few limit alerts, so the gateway connection ceiling explains only part of the transport failures. The 8× trial missed the latency and reconciliation gates. Raw results are in `.dev/capacity-run.jEQlB2r1/`. The earlier clean 8× interleaved result remains a separate measurement using explicitly listed Nginx peers.

### Ballot transaction and shared round lock · 4 December 2026

Three fresh Compose projects ran the same [ballot-lock profile](../../config/benchmarks/compose-capacity/profiles/ballot-locks.conf) with four API replicas, two fixture senders, API Hikari at 16 per replica, six per sender, and 16 shared upstream PgDog slots. PostgreSQL had a 2 GiB limit and the services used eight physical cores with SMT. The runner used separate cores. After two warm-up phases, each concentrated load step ran for 30 seconds. Each variant used the same ingress, fixture generator, database schema, and resource limits.

| API build | 4× vote / Activity p95 | 6× vote / Activity p95 | 8× vote / Activity p95 | 8× request failures / runner drops |
| --- | ---: | ---: | ---: | ---: |
| Baseline exclusive lock | 353.5 / 247.2 ms | 346.8 / 312.5 ms | 1,644.1 / 1,558.9 ms | 29 / 0 |
| Summary update returns receipt totals | 302.3 / 220.3 ms | 289.4 / 259.3 ms | 511.8 / 500.2 ms | 0 / 0 |
| Summary update plus shared vote lock | 40.2 / 16.2 ms | 11.5 / 4.2 ms | 46.1 / 29.9 ms | 0 / 0 |

At 8×, the shared-lock candidate served all 89,600 scheduled ballot, Activity and closed-results requests at about 2,987 API requests/s across all replicas. It reconciled 19,200 ballots, verified six signed photo publications and both returned image variants, and accepted all 4,680 expected local fixture notifications. Vote p99 was 100.4 ms and Activity p99 was 87.1 ms. The candidate kept an immediate tally in the same transaction. The ballot unique constraint resolved concurrent retries, and a missing summary used a fresh transaction with an exclusive round lock.

| Sampled metric at 8× | Baseline | Shared-lock candidate |
| --- | ---: | ---: |
| Mean round-lock statement time | 9.535 ms | 0.085 ms |
| Peak PgDog waiters | 47 | 0 |
| Peak Hikari pending callers on one instance | 779 | 0 |
| Peak PostgreSQL CPU | 3.28 logical cores | 2.99 logical cores |
| Peak PostgreSQL memory | 291 MiB | 297 MiB |
| Peak memory in one API container | 628 MiB | 376 MiB |

The summary update was the most expensive SQL statement in the candidate's 8× phase, at 2.385 ms mean and 99.511 ms maximum. A table sample during the candidate run showed 25,258 HOT updates out of 25,320 summary updates. This makes contention on the per-round tally the next database measurement target if sustained bursts cause latency to rise. Sustained capacity and production-sized history are separate qualification steps. The three reports are in `.dev/capacity-run.I8BlV6OT/`, `.dev/capacity-run.b3ApbwCp/` and `.dev/capacity-run.lLGRkqbQ/`.

The final build passed 61 backend tests across the app flows, privacy retention, concurrent relationship changes, and telemetry. The new PostgreSQL regression held another shared round lock while distinct users and a duplicate voted, checked the original receipt timestamp, repaired a missing summary, and verified a waiting vote rejected by a concurrent close.

A separate 60-second run of the final build jumped from 1× to 8× without the intermediate load steps. It averaged 1,489 successful API responses per offered second, with 86,251 failed API requests and 3,587 runner drops. The ballot reconciliation gate also missed. The round-lock query averaged 0.101 ms, while PgDog peaked at 45 sampled waiters and one API reached 1,942 sampled Hikari waiters and 633 MiB of its 640 MiB limit. One API accumulated 5.3 seconds of major GC across the last available samples before its metrics requests began timing out. The result establishes queue and JVM pressure during the abrupt step. Its aggregate data leaves individual socket failure causes unresolved. Raw reports are in `.dev/capacity-run.3gEdl1Fy/`.

A fresh run of the same final build repeated the 4× and 6× steps before a full minute at 8×. It passed all 179,200 API requests at about 2,987/s, reconciled 38,400 ballots, verified 12 photo publications, and accepted all 9,360 fixture notifications, with zero failures or runner drops. Vote and Activity p95 were 41.3 ms and 22.9 ms. Their p99 values were 171.1 ms and 167.4 ms. PgDog peaked at 11 sampled waiters and Hikari at zero sampled pending callers. PostgreSQL peaked at 318 MiB and 2.94 logical cores. The hottest API container peaked at 382 MiB. The round-lock and tally statements averaged 0.087 ms and 2.252 ms. Raw reports are in `.dev/capacity-run.PDcIW1SK/`. These tests make abrupt burst admission a separate backend tuning target from the per-round tally.

### Batched PostgreSQL tallies · 4 December 2026

The V58 comparison kept four API replicas, two senders, API Hikari at 16 per replica, six per sender, and 16 shared upstream PgDog slots. Both candidates ran on the same V58 schema in fresh disposable projects and ramped through 4× and 6× before a minute of 8× concentrated load. Both completed all 179,200 API requests, reconciled all 38,400 ballots and accepted 9,360 fixture notifications, with zero request failures, runner drops or tally mismatches.

| At 8× concentrated | Inline tally update | Batched tally update |
| --- | ---: | ---: |
| Vote p95 | 28.5 ms | 17.4 ms |
| Activity p95 | 12.5 ms | 9.9 ms |
| Approximate PostgreSQL summary-row updates | 38,350 | 434 |
| Peak sampled PgDog waiters | 11 | 0 |
| Peak PostgreSQL memory | 321 MiB | 326 MiB |
| Peak PostgreSQL CPU | 4.29 logical cores | 4.52 logical cores |
| WAL for the window | 81.0 MB | 85.8 MB |

The candidate sampled up to 187 queued items and an oldest item age of 294 ms in the concentrated phase. In a separate minute at the same offered rate with interleaved votes, the candidate reconciled all 38,400 ballots with no failures or drops. It sampled up to 518 items and 1,635 ms oldest age. Each refreshed tally was audited against committed ballots, individual score totals and question totals. A shorter queue age target under many independently active rounds needs its own worker-capacity qualification.

The append and drain operations add WAL even while removing nearly all summary-row rewrites in the concentrated workload. Track both queue freshness and standby replay lag when qualifying the target topology. Reports are in `.dev/capacity-run.7Njyfle6/` and `.dev/capacity-run.5G6WcuZP/`. [Summary batching profile](../../config/benchmarks/compose-capacity/profiles/summary-batching.conf)

A separate lab seeded V57 with 2,500 completed rounds, 250,000 ballots, and 750,000 scores, then upgraded it to V58. PostgreSQL preserved the historical rows. The lab API role matched the live runtime default table privileges and inserted and drained work without a separate sequence grant. After `VACUUM ANALYZE`, measured execution of the canonical recount for one historical round took 0.407 ms using the round, recipient, ballot and score indexes. It touched 33 shared buffers. A cached lookup used one primary-key row and took 0.032 ms. The queue claim took 0.662 ms against 10,000 seeded work items and used the queue primary key to visit the oldest 512.

A 512 MiB physical standby with 64 MiB shared buffers streamed from the disposable 2 GiB writer. The primary committed a ballot, then refreshed its tally. The standby showed the previous tally while replay was paused and the exact refreshed tally after resuming. Its cached lookup took 0.044 ms using the summary primary key. This exercised replay consistency and the migration path. Requested capacity on a target host needs a sustained workload and replay-lag measurements there. The final targeted backend suite passed all 61 tests, including a rollback that left the queued votes available for retry and a block that removed a ballot while its tally work was still pending.

### Abrupt burst admission · 4 December 2026

The [abrupt profile](../../config/benchmarks/compose-capacity/profiles/abrupt.conf) warmed four APIs and two fixture senders at 1×, jumped to 8× for 60 seconds, and returned to 1×. Both controls used batched PostgreSQL tallies, a 16-slot shared PgDog pool, 16 Hikari connections per API, and six per sender. The candidate authenticated the JWT, then admitted or refused the request before database-backed authorization. It used 32 total slots per API, at most 20 for reads and eight for ballots.

| 8× abrupt step | Baseline | Admission enabled |
| --- | ---: | ---: |
| Successful first-pass API responses | 85,837 | 171,760 |
| Transport failures | 88,151 | 0 |
| Explicit retryable API overload responses | 0 | 7,440 |
| Runner drops | 2,858 | 0 |
| Vote p95 | 3,146.3 ms | 57.0 ms |
| Activity p95 | 3,095.7 ms | 44.3 ms |
| Peak sampled Hikari waiters on one API | 1,318 | 10 |
| Peak API memory | 633 MiB | 366 MiB |

The API totals exclude photos. The candidate returned an additional two `API_BUSY` responses during photo operations. The candidate verified its 36,312 acknowledged ballots against PostgreSQL and passed the following 1× phase. The baseline stopped during the recovery phase's setup reads. The candidate still reached 47 sampled PgDog waiters during the initial surge. Reports are in `.dev/capacity-run.x66QiYC8/` and `.dev/capacity-run.SUi9sRws/`.

An immediate retry experiment with up to three jittered retries per request generated 60,927 extra requests during the 8× window. It recorded 170,465 successful API responses, 2,592 locally dropped iterations, and vote p95 of 4,357.5 ms including retry delays. It recovered individual requests while increasing offered traffic during overload. The mobile client keeps manual ballot retry after the response delay. Raw results are in `.dev/capacity-run.m0yzM2xT/`.

A separate replay test left first-attempt traffic unchanged during the burst. After the offered window ended, it honored the overload delay and replayed the 1,041 explicitly refused ballots at 80 votes/s in 13 seconds. All 38,400 original ballot attempts then reconciled with PostgreSQL, with zero mismatched summaries. It accepted all 9,360 fixture notifications, with the work queues drained. The following 1× phase passed with zero failures or drops. Raw first-attempt and replay results are in `.dev/capacity-run.3jpYRyYN/`.

The final API build repeated the abrupt step. It served 175,516 first-attempt API requests successfully, with 3,684 explicit overload responses, zero transport failures in the ballot and read streams, and zero runner drops. Vote and Activity p95 were 41.6 ms and 31.0 ms. One of 12 published photos received a 503 during the authenticated image check. The replay submitted all 970 refused ballots at 80 votes/s in 12.1 seconds. All 38,400 ballots reconciled, all 9,360 fixture pushes were accepted, and the 1× recovery phase passed. The 8× first-attempt failure rate exceeded the capacity gate. Peak sampled Hikari and PgDog waiters were 11 per API and 40 shared, and the oldest sampled tally item was 265 ms. The batch refresh used 0.75 seconds of PostgreSQL statement time, while the Activity feed used 14.91 seconds and ballot insertion used 14.46 seconds across all calls. Reports are in `.dev/capacity-run.Mk5PuWuN/`.

The three-minute interleaved repeat offered 537,600 API requests, including 115,200 ballots across 1,152 rounds. It served 531,296 first attempts successfully (2,952 per second across four APIs), with 6,304 explicit overload responses, zero transport failures and zero runner drops. The overload responses put this run above the first-attempt failure gate. About 98% of the refusals had arrived by the one-minute sample. Vote p95 was 30.5 ms and Activity p95 was 22.7 ms. The post-burst replay recovered all 1,627 refused ballots in 20.3 seconds. PostgreSQL reconciled all 115,200 ballots with zero tally mismatches, and the sender accepted all 28,080 fixture notifications. The runner verified 35 of 36 photo flows during the burst. One status poll received HTTP 503, and all 36 photos created their expected invite. The following 1× phase passed.

The interleaved tally queue peaked at 1,466 items and 4.28 seconds of oldest-item age. The queue drained after the burst. PostgreSQL peaked at 4.05 logical cores and 343 MiB. PgDog peaked at 42 waiting clients early and reported no waiters in most later samples. Hikari peaked at 13 waiting requests on one API. Activity used 58.88 seconds of cumulative statement time, round-summary refresh batches used 48.87 seconds across 3,508 calls, and ballot inserts used 40.27 seconds. The collector sampled one WAL write wait and no heavyweight lock waits. Repeat on the target primary with actual read routing and measure replica replay lag before using these figures for sizing. Reports are in `.dev/capacity-run.eePIZawq/`. [Sustained burst profile](../../config/benchmarks/compose-capacity/profiles/abrupt-sustained.conf)

## Prepare the two environments

1. On the Linux Ryzen 9 5950X workstation (64 GB RAM, RTX 3090), prepare a disposable K3s cluster with Helm and a Linux runner with the repository’s Node version, psql and JDK 25 profiling tools. Record the revision, image versions, disk/filesystem and available CPU and memory before each comparison. Schedule heavy runs outside tester sessions.
2. Use the chart below for native MacBook applications first and then for one API pod behind ingress, PgDog, a PostgreSQL primary and streaming standby, Kratos/Mailpit, S3-compatible storage and a private moderator in the disposable workstation Helm environment. Native placement runs the candidate Flyway image in a Job. In pod placement each API and sender runs it in an init container against the direct primary. Keep run evidence outside its volumes.
3. Use `SPRING_PROFILES_ACTIVE=dev` for production-like runs. Use private HTTPS origins trusted by the Linux runner and participating containers. Set `RATING_JDBC_URL` to PgDog and `RATING_MIGRATION_JDBC_URL` to the direct primary. Use the same signing, auth, and storage rules in both moderation runs. The signed storage hostname, including the bucket hostname for virtual-host addressing, must resolve from the Linux runner and backend containers. Pass the signed PUT URL and headers through without rewriting them. Use Mailpit and synthetic identities for benchmarks. Use the fixture sender for every load or fault run. The dedicated physical-device installation below uses real FCM. [Hosted profile settings](../../README.md#environment-profiles)
4. Bind benchmark Nginx and the signed-upload ingress to the private network. Allow the Linux runner to reach them and keep direct app ports, PgDog, PostgreSQL, the Kratos admin listener, and the moderation service private. Run migrations before application traffic starts. Check each ready app instance through Nginx and verify that `pg_is_in_recovery()` returns `false` on the primary and `true` on the standby. Exercise an explicit replica read through PgDog. In the two-pod fault drill, delay replay and verify immediate read-after-write behavior and session revocation through both app instances. [PgDog routing](https://docs.pgdog.dev/features/load-balancer/manual-routing/)
5. Create a distinct beta project for real testers. Configure its own Kratos signing keys and SMTP, persistent S3-compatible storage with signed PUT enforcement and staging lifecycle cleanup, and encrypted off-host backups. Manage the tester domain in Cloudflare DNS and route the public API and auth hostnames through a named Cloudflare Tunnel. Give the phone signed PUTs to a private Hetzner Object Storage bucket. Approved photos go through the authenticated API, with media CDN caching deferred. Before inviting testers, verify a restore and run a low-volume smoke test from a phone on cellular through sign-in, background upload, publication, and voting. [Hosted configuration](../../README.md#environment-profiles) · [Backup retention](../../README.md#backup-retention)
   Keep Kratos self-service registration disabled in the tester namespace. The Mac `./scripts/dev` launcher enables registration for synthetic fixtures. Build the tester app with `SELF_REGISTRATION_OPEN=false`. On the identity host, or with the private admin service forwarded to loopback, provision each approved address using `node scripts/admit-beta-account.mjs < private-invited-address.txt`. First sign-in requires the emailed code. Verify an admitted login and a denied registration at the tester origin before opening access.
6. Provision monitoring in the workstation namespace with its own credentials and per-pod scrape targets. Use the [monitoring configuration](../../config/observability) for dashboards, rules and log allowlists. Mount a shared log directory read-only in Alloy and give each Spring instance its own `RATING_LOG_FILE` in that directory. Set `RATING_LOG_FILE_FORMAT=logstash`, `RATING_TRACING_EXPORT=true`, and the private `RATING_OTLP_TRACES_URL` for each instance. Supply private node-exporter addresses with `monitoring.hostTargets` for host disk, CPU and textfile backup metrics. Verify the host target is up before measuring. Sample the benchmark project once per minute using pod resource metrics. Capture runner CPU, memory and dropped iterations separately. Keep Alertmanager on Mailpit for synthetic tests. Start GlitchTip when testing mobile crash ingestion. [Telemetry settings and verification](../adr/todo/0003-privacy-and-gdpr.md)

## Physical Android and iPhone Simulator

The device session uses the same native split as the first load baseline. Use a fresh disposable cluster/context, state directory and database for this session. Keep the handset, Mac and cluster on a private routed network. Give Android a stable private address. Preserve its source IP to the ingress Service. Test that the phone can reach 18443 and cannot reach the admin port, database, Redis or moderator. Device DNS must resolve `api`, `auth`, `objects` and `photos.objects` under the rehearsal domain to the **ingress** IP, including for the iPhone Simulator. Only the native API uses its bundle’s hosts file for the private S3 worker endpoint. Firebase and Google OAuth use normal public DNS and the JDK trust anchors on the sender.

1. Choose a subdomain in the operator's Cloudflare zone. Use private/split DNS records and obtain a publicly trusted certificate valid for all four names, including the nested bucket name. Use DNS validation. Put the certificate and private key in the dedicated namespace as a Kubernetes TLS Secret named `device-tls`. The certificate must chain to a CA trusted by Android, iOS and the Mac JDK. Set `BENCH_CONTEXT` and a new `BENCH_STATE_DIR`. On a fresh cluster, create `howuliking-bench` and label it `purpose=howuliking-synthetic` before creating the TLS Secret. Follow the regular build/import steps with `BENCH_MODEL=true`.
2. Install the device profile. The chart requires a real model, one native sender and API enqueueing. Fixture load commands refuse this installation. The workstation launcher and the database remain isolated from tester and production data.

```sh
chart=config/benchmarks/workstation/chart
scripts/workstation-bench init
scripts/workstation-bench install -f "$chart/values-workstation.yaml" \
  --set-string nativeHost="$BENCH_MAC_IP",device.androidIP="$ANDROID_VPN_IP",device.domain="$DEVICE_DOMAIN",device.firebaseProject="$DEV_FIREBASE_PROJECT" \
  --set sender.enqueue=true
scripts/workstation-native prepare .data/native-device
# On the Mac with the private bundle and matching JARs, in separate terminals:
scripts/workstation-native run .data/native-device api-a backend/target/how-u-liking-*.jar
scripts/workstation-native run .data/native-device sender-a notification-service/target/notification-service-*.jar --credentials "$DEV_FIREBASE_ADC"
```

3. Build the signed Android dev variant for `com.howuliking.app.dev` with the matching `GOOGLE_SERVICES_ANDROID`, `APP_PROFILE=dev`, `EXPO_PUBLIC_API_URL=https://api.<domain>:18443` and `EXPO_PUBLIC_AUTH_URL=https://auth.<domain>:18443`. For the simulator use a separate clean checkout with the same dev profile and origins, unset both Firebase client file variables, and install dependencies. From the mobile workspace run `pnpm exec expo prebuild --platform ios` and `pnpm exec expo run:ios --configuration Release --device "$SIMULATOR_UDID"`. Export the profile and origins for both commands and set `EXPO_NO_DOTENV=1` to isolate them from local development. Provision two synthetic accounts and read login codes privately in Mailpit. Keep the Firebase service credential only on the sender Mac. The Android Firebase configuration identifies the client project. [Signed Android checklist](android-push-release-check.md) · [Firebase Android setup](https://firebase.google.com/docs/cloud-messaging/android/get-started)
4. Use the simulator as host and Android as voter. Upload detail and thumbnail, invite the phone, observe foreground/background/cold behavior, tap, cast an explicit zero and verify the host sees one ballot. Repeat with permission denied, opt-out, token rotation, revoked access and sign-out. Record producer commit, provider acceptance, OS tray arrival and authorized destination separately. The simulator covers the second account and UI. For verified HTTPS App Links, qualify the link domain on standard port 443 with the signed build’s package and certificate fingerprint. Signed iPhone/APNs delivery is a later device gate.
5. Capture Android cold launch, time to interactive ballot, final PUT to publication, and tap-to-content separately. With synthetic content, run `adb -s "$ANDROID_SERIAL" shell dumpsys gfxinfo com.howuliking.app.dev reset` before repeating the same gestures, then collect `gfxinfo ... framestats` and `dumpsys meminfo com.howuliking.app.dev`. Record device model, OS, refresh rate, build, network, thermal state and charging alongside janky frames and peak memory. Profile a repeat with Android Studio System Trace or Perfetto if a slow screen needs attribution. Repeat timing without profiling. Close the dev sender when finished. [Android frame measurements](https://developer.android.com/topic/performance/rendering/inspect-gpu-rendering)

## Invite-only HTTPS origin

The benchmark ingress belongs to the synthetic cluster. For tester traffic, run the [Nginx origin template](../../config/workstation/beta-ingress.conf.template) in the separate persistent beta environment. Use the candidate Nginx image with its standard template entrypoint.

1. Mount the template as the only file in `/etc/nginx/templates`. Set `NGINX_ENTRYPOINT_LOCAL_RESOLVERS=1`. Set `BETA_API_HOST` and `BETA_AUTH_HOST` to distinct public names in the tester’s Cloudflare zone. Set `BETA_ADMIN_HOST` to a third name resolved only on the private network. Set `BETA_API_UPSTREAM`, `BETA_KRATOS_PUBLIC` and `BETA_KRATOS_ADMIN` to the private service names and ports. Bind Kratos admin and the upstream API to the private network.
2. Mount the certificate chain and key for the origin names at `/run/beta-tls/fullchain.pem` and `/run/beta-tls/private.key`. Mount only the exported public signing keys at `/run/beta-keys/public.jwks.json`. Mount these directories read-only. Configure the mobile API and identity URLs, Kratos public URL, JWT issuer and backend verification URLs consistently with the tester hostnames.
3. Configure the named tunnel with an API hostname rule and an identity hostname rule, each targeting the private HTTPS origin on port 8443. Set each origin's TLS server name to its respective hostname and verify the certificate against a trusted CA. End the tunnel rules with a 404 catch-all. Restrict network access to 8443 to the dedicated connector. Set `BETA_TUNNEL_ADDRESS` to the connector's exact private socket peer address. Nginx trusts `CF-Connecting-IP` only from that peer, then replaces forwarded client headers before proxying. Login, verification and settings share a 30-request-per-minute limit per client with a burst of 12, covering flow creation and code submission. Force `Cache-Control: private, no-store` on `/v1/` and `/r`, `/f`, and `/t` deep-link responses, plus unlisted-path denials. Identity responses, including JWKS, use `private, no-store`. Leave the root, legal pages, and public association files on their existing origin cache policy. Keep the Cloudflare cache bypass rule scoped to these two hostnames and confirm responses report `BYPASS` or `DYNAMIC`. Run `python3 scripts/test-workstation-edge.py` to exercise the Helm-rendered Nginx with loopback-only cacheable API, identity, and storage fixtures. The separate signed-storage HTTPS origin must preserve the signed host, path, query and headers.
4. Set `RATING_AUTH_ADMIN_URL` to the private admin HTTPS origin on port 9443. Point `RATING_JWT_JWKS` to its `/.well-known/jwks.json` and keep the public auth URL as the JWT issuer. Allow only the API's private address or isolated backend subnet through the firewall and `BETA_BACKEND_CIDR`. Keep 9443 outside the tunnel. Set `RATING_AUTH_ADMIN_TOKEN` to a dedicated random 64-character hex value. Provision `/run/beta-secrets/admin-authorization.conf` read-only, using a private file generated by the secret manager with the line `if ($http_authorization != "Bearer <token>") { return 403; }`. Replace the placeholder during provisioning. On the admin listener, allow GET and DELETE only for a single identity UUID and block query parameters so callers cannot request credentials. Keep the bearer and rendered file outside source control.
5. Before invitations, exercise admitted email-code sign-in, an authenticated API read, closed registration and the phone's signed storage upload through their real origins. Verify private listener isolation, a fresh-auth deletion of a disposable account and the absence of identifiers, credentials and URL queries from origin and tunnel logs. The Nginx access log records response status, elapsed time and upstream status. Use the backend request diagnostics and private metrics to investigate errors.

The API defaults to 20 friend requests, 10 friend links, 100 new invitation recipients across rounds, and 10 reports per account in a 24-hour window. A denied write returns HTTP 429, an action-specific error code and `Retry-After`. Replaying a committed invitation uses its original result. Tune the four `RATING_ACTION_BUDGET_*` limits and window with the workstation test results. The per-round limit of 100 active recipients also applies.

### Android over the named tunnel

Set `BETA_API_HOST` and `BETA_AUTH_HOST` to the two public DNS names configured on the named tunnel. Supply the internal keystore (alias `beta-dev`) and its password file through `ANDROID_KEYSTORE_HOW_U_LIKING_ENV` and `ANDROID_KEYSTORE_PASSWORD_FILE_HOW_U_LIKING_ENV`. Set `GOOGLE_SERVICES_ANDROID_DEV_HOW_U_LIKING_ENV` to the matching beta Firebase client file. Configure the API with `RATING_ANDROID_PACKAGE_ID=com.howuliking.app.dev`, the matching `RATING_ANDROID_CERT_SHA256` and `RATING_APP_SCHEME=howuliking-dev` for this rehearsal. On Fedora, set `MOBILE_ANDROID_JAVA_HOME` to the Android Studio JBR for Gradle and use the project’s Java 25 for API generation.

```sh
./scripts/dev api:generate
scripts/android-https-apk "https://$BETA_API_HOST" "https://$BETA_AUTH_HOST"
adb -s "$ANDROID_SERIAL" install -r .dev/mobile/android-dev-https.apk
adb -s "$ANDROID_SERIAL" shell pm verify-app-links --re-verify com.howuliking.app.dev
adb -s "$ANDROID_SERIAL" shell pm get-app-links com.howuliking.app.dev
```

The association check should eventually show the API hostname as `verified`. Test from the device using ordinary DNS with no Metro or ADB reverse. On the API hostname, expect the support page and matching Android association to return 200, anonymous `/v1/me` to return Spring’s 401, and `/actuator/health/readiness` to return 404. On the auth hostname, check the public JWKS against the origin’s exported public keys and expect 404 for admin and registration. Then sign in with an admitted account, complete profile setup, reopen the app and confirm the saved profile. For invitation readiness, also complete the two-account photo and ballot flow on the signed distribution candidate with the intended storage and moderation services. [Acceptance cases](../adr/todo/0008-beta-user-testing-and-release-evidence.md#a-session-a-tester-can-run)

## Start the stack and verify recovery

Use `./scripts/dev release:check` from the checkout to verify chart fixtures, release packaging, edge probes, and alerts before a rehearsal. The `lint` command below is the chart-only check for the rehearsal workflow. [Release check tools](../../README.md#verify)

Build the rehearsal from this checkout. The chart creates its own labeled namespace through the launcher. Services use ClusterIP addresses. The default policy admits namespace pods. Native placement also permits the Mac’s private address to reach the specific dependency ports it needs. The forward binds private HTTPS to loopback. Use loopback for the forwarded smoke and fault drill. For capacity runs, point the Linux runner directly at the ingress Service IP. Trust only the generated CA for those requests. Use the private runner host mappings described [below](#prepare-the-linux-runner) before starting the smoke.

```sh
export BENCH_CONTEXT=your-disposable-k3s-context
scripts/workstation-bench init
BENCH_MODEL=true scripts/workstation-bench build
scripts/workstation-bench archive
sudo k3s ctr images import .data/workstation-bench/candidate-images.tar
scripts/workstation-bench lint
```

Fresh installations use a dedicated `kratos` PostgreSQL database and login on the core primary. The app and sender share `howuliking` behind PgDog. Optional Umami uses its own PostgreSQL. A release with an existing Kratos SQLite claim must keep `--set identityStore=sqlite` for in-place upgrades. Use a fresh disposable cluster and state directory to qualify the PostgreSQL configuration. Keep a matching database and identity backup for any live cutover.

### Native MacBook Java first

1. Give the MacBook a stable RFC 1918 IPv4 address. Use a private routed VPN to the workstation. Route the cluster Service CIDR from the Mac through Linux and preserve the Mac’s source address. Linux pods must be able to reach that Mac address. Limit that route at the workstation firewall to this rehearsal. On the Mac allow the Linux pod/node sources to reach TCP 18080 and 18082 (APIs) and 18081 and 18083 (sender metrics). PgDog, Redis and the synthetic moderator use unencrypted application protocols inside the private tunnel. The managed Hetzner bucket is outside this synthetic test.
2. Install from the workstation. Apply the [5950X workstation values](application-chart.md#workstation-sizing) from the first installation and supply the actual Mac address. The native release keeps the Spring Deployments at zero, runs Flyway in a Job on the direct primary, and configures Nginx and Prometheus for native processes. `install` waits for migration completion. The benchmark runner and signing key stay on Linux.

```sh
export BENCH_MAC_IP=192.168.50.20  # replace with the MacBook VPN address
ws=config/benchmarks/workstation/chart/values-workstation.yaml
native_settings="nativeHost=$BENCH_MAC_IP,moderation=fixture,monitoring.enabled=true,tracing.enabled=true"
scripts/workstation-bench install -f "$ws" --set "$native_settings"
scripts/workstation-native prepare .data/native-baseline
```

3. Copy only the generated private `.data/native-baseline` directory to the Mac over SSH. It contains the per-service runtime credentials, the public CA truststore and `hosts.txt`. Map the four benchmark DNS names on the Mac using the two Service addresses in the bundle. For the signed-device domain, use the client DNS and per-JVM mapping described above. If enabling the optional Umami export for native processes, supply a private JDBC address resolvable and reachable from the Mac. The Linux runner resolves the same signed names to the **ingress** Service IP. Verify routes, TLS, and that unauthorized clients cannot reach the private listeners. Refresh the bundle and host mappings after changing services, secrets, moderation, tracing or push settings.
4. On the Mac use the same checkout and Java 25. Start one process per terminal. The launcher binds the private address and selects the fixture sender. Each JVM writes its own local structured log. Metrics and enabled traces go to Linux. Cluster Alloy tails its pod volumes, so retain the Mac logs with the split-host run.

```sh
backend/mvnw -B -ntp -f pom.xml -DskipTests package
scripts/workstation-native run .data/native-baseline api-a backend/target/how-u-liking-*.jar
# Separate terminal
scripts/workstation-native run .data/native-baseline sender-a notification-service/target/notification-service-*.jar
```

5. Verify the named A readiness route through Nginx, one healthy API and one sender scrape, and one signed photo upload and authorized read. Run the capacity ladder below. For the second native API, start `api-b` with the same API JAR on port 18082. Verify its direct private readiness, then repeat `scripts/workstation-bench install -f "$ws" --set "$native_settings" --set api.b=1`. Verify both named readiness routes and scrapes before repeating identical traffic. Native Nginx uses the configured addresses. The operator adds ready processes and removes them before shutdown. For sender scaling, keep the API count fixed, enable `sender.enqueue=true`, refresh the bundle and restart the APIs, then start `sender-b` and set `sender.replicas=2` for its scrape target. Stop native processes before switching placement so old workers cannot keep claiming jobs.

### Interpret the whole-system run

| Signal | Exercise and interpretation |
| --- | --- |
| Identity, routing and logs | Sign in, send, receive and vote through Nginx. Match request IDs and time windows in redacted application logs, metrics and traces. Inspect private sender links, per-instance scrapes and alert delivery. Keep URLs with query strings, tokens, photos, account IDs and private payloads out of exports. |
| Circuit and timeout behavior | During the fixture run stall storage and moderation, take Redis down, delay the provider and interrupt the primary separately. Verify PostgreSQL polling drains notifications while Redis is down and that wake-ups resume after Redis recovers. For the other dependencies inspect their implemented timeouts, retry/lease behavior, queue drain and readiness. Moderation failure must hold publication. Verify normal votes continue during stalled external calls and that long transactions are absent on the primary. |
| DB and workers | Capture pg_stat_statements deltas, transaction duration, lock waits, WAL and disk rate, replication lag, Hikari wait, PgDog checkouts, CPU and heap in the same interval as backlog age. Compare one and two APIs with sender count fixed, then one and two fixture senders at fixed API load. |
| End-user versus service timing | Compare the observed Android timeline with Nginx/API latency, photo queue wait, inference, sender local batch time and separate provider wait. Use the Linux runner for repeatable offered load. Run device probes at a fixed rate and identify whether the simulator or runner competes for CPU. |

### Find the capacity of each placement

Use the Linux runner and keep its private DNS entries, telemetry and network path fixed. For sustained traffic, map the runner’s benchmark names to the ingress ClusterIP on Linux so the load avoids the Kubernetes API server. The loopback port-forward is sufficient for the short smoke and is required by the pod fault script. Warm up each topology and restore an equivalent migrated dataset between comparisons. A fresh run ID creates new ballots but leaves the previous seed on disk.

```sh
scripts/workstation-bench smoke
scripts/workstation-bench measure --load-percent=25 --seconds=300 > .data/workstation-bench/a-25.json
```

Repeat five-minute steps at 50%, 75% and 100%, and continue in increments of 25% while the previous step passes. Use a distinct evidence filename per placement, replica count and load. Narrow the gap around the first miss and confirm the highest passing rate for 30 minutes. At 100%, the workload is 80 fresh ballots/s, 160 Activity reads/s and 2,000 staggered viewers polling every 15 seconds. The pass targets are ballot p95 ≤ 500 ms, Activity p95 ≤ 300 ms, unexpected failures < 0.1%, zero dropped iterations and exact ballot reconciliation. Report the last passing and first failing rate, or the highest tested rate if every step passed. A saturated runner gives a lower bound. Compare one and two APIs at the same offered load first. Record achieved throughput, both JVMs, PgDog waits, DB CPU/I/O/locks, storage latency, moderation backlog and sender queue age. Keep the sender count and shared pool fixed.

Derive a capacity range from the highest **sustained passing mixed run**. For each operation divide its completed operations/s by its measured operations per active user per second at peak. Include signed uploads, moderation completions and eligible notification deliveries using their own units. Take the smallest supported user count across the simultaneous mix. For example, polling once per 15 seconds turns 100 completed polls/s into 1,500 simultaneously polling viewers under that assumption. It does not establish total active accounts. State the traffic mix, recipients per round, eligible installations, image sizes and an explicit planning reserve. Report one/two-instance efficiency at the same SLO, e.g. two-instance passing throughput divided by twice the one-instance result. Publish the first failing step, observed bottleneck, queue growth, trial spread and remaining hardware headroom. Re-run on the intended Hetzner size before setting a beta admission limit.

The capacity generator drives ballots, Activity and closed-result reads. Add `--uploads-per-minute=12` to drive a fixed concurrent photo stream with rotating owners, signed detail and thumbnail PUTs, and status polling. Every successful publication is followed by authorized reads of both variants. Each HTTP 200 response must match the bytes uploaded for that variant. A mismatch counts as an invalid response and fails the run. The JSON includes publication p95 and failures by stage. Photo stream bytes include both approved reads. Hold the chosen upload rate and image pair constant for replica and model comparisons. Compare real CPU inference with the fast fixture at the same upload rate, and repeat the eight-stall recovery test on the two-pod topology. The 30-minute mixed release gate also requires telemetry and stalled uploads. [Release gate](../adr/in-progress/0001-workstation-beta-and-performance-testing.md#public-beta-release-gate)

### Repeat with application pods on Linux

With native processes stopped, install the chart with the single-pod defaults. The same seed, rates and metrics now measure the all-Linux placement.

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

## Exercise the push sender

Enable API enqueueing, Redis and a local-profile fixture worker in the synthetic namespace. Compare zero provider delay with 750 ms per batch. Scrape each native sender or pod independently and confirm both appear in Grafana when testing two senders.

The push-enabled fixture enables the private Redis scrape. Check **Redis health and capacity** for one healthy exporter and Redis server. Record server CPU, peak RSS, command rate, expirations and evictions over the same window as sender cache read/fill P96, calls, failures and account lookup outcomes. On the disposable stack, stop Redis with a pending event. Verify that the exporter stays reachable, the Redis health warning fires after two minutes, and poll-driven claims drain while the sender stays ready. Restart Redis, allow a 30-second scrape and alert evaluation, then confirm recovery of the subscriber and cache fills. [Redis and sender signals](../adr/done/0005-push-notification-service.md#operating-the-sender)

Register a distinct synthetic token per installation through the device API. Use `local-fixture-<uuid>` for success, `local-fixture-unregistered-<uuid>` for confirmed unregistration, `local-fixture-reject-<uuid>` for permanent rejection, and `local-fixture-retry-once-<uuid>` for a transient failure followed by acceptance. In a mixed batch, verify the first group drains, only the unregistered phones lose their binding, and only transient failures become due again. Compare full-batch `local_us` and `provider_us` with equal workload, warm-up and worker count. Record cold batches separately. [Sender P96 and resource gates](../adr/in-progress/0001-workstation-beta-and-performance-testing.md#push-sender-qualification)

To reproduce a crash between acceptance and acknowledgement, start a single delayed fixture worker with `LOGGING_LEVEL_APP_HOWULIKING_NOTIFICATIONS_FIXTURE=TRACE` and send one all-success batch. This local logger records each synthetic dispatch ID and outcome as the fixture returns. Keep it off for timing runs. During the delay, hold a row lock on one of its already-claimed deliveries in a separate primary transaction. Wait until PostgreSQL reports the worker’s acknowledgement delete waiting for that lock. Record the blocked acknowledgement’s database session ID. Kill the sender and terminate that specific blocked database session on the disposable primary before releasing the lock. A statement already received by PostgreSQL can otherwise finish after its client exits. Confirm all claimed rows remain, start a replacement and let the two-minute lease expire. Verify the same logical dispatches are attempted again and the queue drains. The integration test exercises the same boundary by interrupting acknowledgement and expiring the lease on its disposable database.

### Linux sender measurements, 29 November 2026

**All 24 trials passed the 500 ms local P96 target.** Three independent trials per condition measured 25,409 warm full batches. The sender histograms and redacted batch logs agreed on 25,400 batches within 500 ms. Both durable queues drained after every trial. Each trial started with a fresh disposable primary, one API, PgDog and one or two local fixture senders. The signed API registered two installations for each of 100 synthetic voters. Three concurrent clients invited those voters to distinct rounds, submitted one first ballot per round and read Activity. A separate 64-batch warm-up preceded each timed burst.

The three values in each cell follow trial order. Local P96 uses nearest rank on full batches of 25. Provider P96 is measured separately. The last column includes API submission, queue drain and any retry backoff.

| Provider / cache | Senders | Full batches | Partial batches | Local P96, ms | Provider P96 range, ms | Burst to drain, s |
| --- | --- | --- | --- | --- | --- | --- |
| Immediate | One | 1,056 / 1,056 / 1,056 | 0 / 0 / 0 | 258.215 / 187.875 / 201.324 | 0.009–0.010 | 39.5–66.2 |
| Immediate | Two | 1,056 / 1,056 / 1,056 | 0 / 0 / 0 | 211.999 / 201.902 / 203.878 | 0.011–0.013 | 30.3–33.2 |
| 750 ms, mixed | One | 1,069 / 1,068 / 1,069 | 39 / 42 / 40 | 150.156 / 153.660 / 149.103 | 750.092–750.093 | 910.2–917.3 |
| 750 ms, mixed | Two | 1,065 / 1,065 / 1,065 | 101 / 98 / 105 | 162.355 / 168.671 / 155.326 | 750.095–750.096 | 497.2–499.8 |
| Eviction pressure | One | 1,056 / 1,056 / 1,056 | 0 / 0 / 0 | 206.009 / 202.685 / 204.735 | 0.008–0.009 | 41.9–42.9 |
| Eviction pressure | Two | 1,056 / 1,056 / 1,056 | 0 / 0 / 0 | 198.058 / 186.325 / 210.155 | 0.011–0.012 | 27.5–34.3 |
| Redis unavailable | One | 1,056 / 1,056 / 1,056 | 0 / 0 / 0 | 197.201 / 203.431 / 205.594 | 0.010–0.011 | 40.7–44.1 |
| Redis unavailable | Two | 1,056 / 1,056 / 1,056 | 0 / 0 / 0 | 199.703 / 195.624 / 196.492 | 0.012 | 28.6–31.8 |

Each immediate or degraded-cache trial claimed 26,400 invitations across 132 rounds, accepted 26,136 and skipped 264 because the recipients had already voted. Each delayed trial used 130 rounds, with 186 success, eight retry-once, four reject and two unregistered fixture tokens at the start. Every delayed trial accepted 24,960, retried 1,040, rejected 520, skipped 260 and retired exactly two bindings. The other 198 bindings survived. Exhausted attempts were zero.

| Provider / cache | Senders | Pooled local p50 / p95 / p99, ms | Accepted/s | Peak RSS per worker / Redis, MiB | Worker + Redis CPU s per 1,000 claimed | PostgreSQL calls / execution s | Oldest due delivery observed, s |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Immediate | One | 6.96 / 202.30 / 262.85 | 394.7–662.2 | 253–264 / 23 | 0.137–0.195 | 11,389–11,837 / 24.4–50.5 | 19.7–42.0 |
| Immediate | Two | 6.48 / 202.64 / 216.10 | 787.5–861.7 | 240–260 / 23 | 0.191–0.225 | 11,701–11,815 / 45.4–49.7 | 16.4–19.2 |
| 750 ms, mixed | One | 5.53 / 138.65 / 191.95 | 27.2–27.4 | 261–272 / 23 | 0.827–0.835 | 27,156–27,393 / 20.9–21.7 | 713.8–718.2 |
| 750 ms, mixed | Two | 7.47 / 154.43 / 198.04 | 49.9–50.2 | 252–270 / 23 | 0.964–0.977 | 26,259–26,395 / 24.3–27.0 | 333.9–346.3 |
| Eviction pressure | One | 4.65 / 202.23 / 212.15 | 608.9–623.9 | 248–266 / 26 | 0.166–0.177 | 11,595–11,647 / 27.9–28.4 | 22.4–22.8 |
| Eviction pressure | Two | 5.11 / 200.59 / 213.87 | 762.4–950.1 | 246–271 / 26 | 0.222–0.247 | 11,832–12,041 / 39.0–51.8 | 13.8–19.6 |
| Redis unavailable | One | 5.25 / 198.27 / 211.28 | 592.1–641.5 | 248–265 / stopped | 0.120–0.129 | 11,146–11,176 / 26.3–28.7 | 21.6–23.9 |
| Redis unavailable | Two | 4.75 / 195.08 / 210.61 | 822.7–915.1 | 243–262 / stopped | 0.168–0.186 | 11,374–11,448 / 40.5–45.2 | 15.3–17.4 |

Across the timed bursts, client p95 was 31.6–48.6 ms for adding 100 invites, 9.8–21.5 ms for the first ballot and 8.5–12.5 ms for Activity. Matched API-only controls with enqueueing disabled recorded 37.0–48.0, 15.4–18.7 and 8.3–11.7 ms respectively. Resources and queue age were sampled every two seconds. PostgreSQL totals include the API, workers and sampler. Mean per-trial sender Hikari acquisition time was 0.001–0.017 ms, with zero checkout timeouts or worker failures. In 14 separately sampled trials, every PgDog poll found zero clients waiting and its checkout-timeout counters stayed at zero. Every delayed-trial sample had zero idle-in-transaction sessions older than 500 ms.

The eviction fixture primed all 100 recipient keys, temporarily reduced the synthetic Redis memory limit to 4 MiB and applied approximately 1 MiB/s of 32 KiB cache writes under `allkeys-lru`. All six timed eviction runs began with zero of the 100 recipient keys still cached. Two eviction setup attempts ended before the timed burst. Priming was retried from fresh state, using smaller write batches in the last repetition. The timed pressure rate remained the same. The unavailable fixture stopped its private Redis container after warm-up. Read/fill P96 values below are upper bounds from the pooled authenticated histograms. Server evictions are counted from the end of priming through the post-drain read. Database lookups during Redis backoff are counted separately from failed Redis calls.

| Provider / cache | Senders | Redis reads / fills per trial | Read / fill P96 bounds, ms | Cache misses / unavailable lookups per trial | Server evictions after priming |
| --- | --- | --- | --- | --- | --- |
| Immediate | One | 134 / 0 | ≤ 5 / — | 0 / 0 | — |
| Immediate | Two | 263–271 / 0 | ≤ 5 / — | 0 / 0 | — |
| 750 ms, mixed | One | 132–133 / 1–2 | ≤ 1 / ≤ 5 | 0–1 / 0 | — |
| 750 ms, mixed | Two | 160–191 / 1 | ≤ 5 / ≤ 5 | 1 / 0 | — |
| Eviction pressure | One | 134–135 / 73–88 | ≤ 1 / ≤ 5 | 304–361 / 0 | 1,851–1,940 |
| Eviction pressure | Two | 266–268 / 75–97 | ≤ 5 / ≤ 5 | 377–452 / 0 | 1,366–1,613 |
| Redis unavailable | One | 1 / 2–3 | ≤ 1000 / ≤ 1000 | 0 / 10,941–12,094 | — |
| Redis unavailable | Two | 1–2 / 2–5 | ≤ 1000 / ≤ 1000 | 0 / 19,178–21,586 | — |

A separate signed trial held pending work with Redis offline. It changed a category preference, revoked a session, transferred one installation to another account, blocked a sender, added a late registration, rotated a token on its current binding, voted and unsubscribed. Controlled fixture timestamps also expired an invitation and a first-ballot event. The provider received **exactly the 10 expected dispatch IDs** after 12 primary fallback lookups. Redis restarted empty and refilled its cache. A new invitation reached exactly the three intended installations on the recovered account, including the transferred one. Both queues emptied with zero duplicate attempts. Earlier packaged-worker drills recovered all six deliveries during a separate Redis outage and replayed the same 25 logical dispatch IDs after a crash between provider acceptance and acknowledgement. [Earlier packaged drills](../adr/done/workstation-and-privacy-evidence.md#mac-development-evidence-23-november-2026) · [Queue and cache integration tests](../../notification-service/src/test/java/app/howuliking/notifications/PushQueueTest.java)

The isolated Linux Compose network used PostgreSQL 17, PgDog 0.1.65 and the local provider. The runner checkout was `379a34f`. The API image was `owner-observe-v49` (`cc0d3b456257`) and the sender image was `subscriptions-v1` (`dbe24b7a10b0`). Memory limits were 640 MiB for the API, 384 MiB per sender, 96 MiB for Redis, 128 MiB for PgDog and 768 MiB for PostgreSQL. API, per-sender and shared PgDog pools were 8, 3 and 8. Each JVM used two active processors. The sender recovery poll ran every 100 ms for these queue bursts. Its default is 15 seconds. The run used authenticated per-sender scrapes and local logs with trace export disabled. Redacted per-batch timings, resource and metric deltas, controls and exact image digests are retained in `.data/workstation-bench/sender-2026-11-29-vvr2rj/`.

Use the fixed one-API fixture results for sender sizing. The [combined two-API run](#combined-sender-and-photo-workload-29-november-2026) records photo and ballot traffic during sender backlog. Verify the deployment polling interval, linked API/worker traces, per-replica dashboard and staffed alert on the target installation. Device and store qualification remain separate release activities. [Qualification matrix](../adr/in-progress/0001-workstation-beta-and-performance-testing.md#push-sender-qualification)

### Combined sender and photo workload, 29 November 2026

Two API pods behind Nginx and PgDog served a signed mixed workload for **120 seconds at 25% of the ADR target**. Each pod had one photo worker using the real CPU moderator in observe-only mode. The same primary, streaming standby and eight-connection PgDog primary pool served both pods and one local fixture sender. The sender used a 100 ms recovery poll and zero simulated provider delay. External delivery was disabled. Eight warm-up rounds and their 1,600 dispatch candidates were excluded.

| Workload over 120 seconds | Offered | Completed | Client P95 |
| --- | ---: | ---: | ---: |
| Fresh signed ballots | 2,400 | 2,400 verified | 9.2 ms |
| Signed Activity reads | 4,800 | 4,800 | 4.5 ms |
| Closed results, 500 staggered viewers | 4,000 | 4,000 | 5.3 ms |
| Photo rounds with signed detail and thumbnail uploads | 24 | 24 published and media verified | 1,038.7 ms |

All four streams had zero failures, invalid responses or dropped iterations. Photo publication P95 from the final PUT was 1,008 ms. During the same window, a second cohort submitted 132 signed invitations to 100 recipients apiece, then submitted 132 first ballots and read Activity 132 times. Every request returned HTTP 200. The 100 recipients had two synthetic installations each. The sender claimed **26,400 deliveries in 1,056 full batches**, accepted 26,136 and skipped 264 after eligibility checks. There were zero retries, rejections, exhausted deliveries or unregistrations. Full-batch local P96 was 110.311 ms. The separate provider fixture P96 was 0.010 ms.

The first and last completed sender batches were **29.798 seconds apart**. In that interval the primary recorded **596 fresh ballots and six published photo rounds** from the independent mixed workload. Across 60 samples about two seconds apart, the queues peaked at 9,232 intents and 22,600 deliveries. The oldest sampled intent was 9.378 seconds old and the oldest due delivery was 16.174 seconds old. Both queues drained. No sample showed a lock waiter or a long idle transaction. The 15-second metric scrapes recorded zero waiting Hikari and PgDog clients.

The release was restored to its original one-API, one-sender configuration with enqueueing disabled. Verification found zero registered fixture installations and both queues empty. Redacted timing and reconciliation files are under `.data/adr-0001-20261129-paired/combo-1795979846/`. The separate 30-minute full-load results are in the [Linux capacity measurements](../adr/in-progress/0001-workstation-beta-and-performance-testing.md#linux-workstation-measurements-29-november-2026).

## Prepare the Linux runner

Run the seed and traffic generator on Linux for both native MacBook and all-K3s measurements. Record Mac CPU, JVM heap, network RTT and throughput as well as the Linux metrics for the split placement.

In the Linux runner’s private hosts file, map `api.bench.test a.bench.test b.bench.test auth.bench.test objects.bench.test photos.objects.bench.test` to the IP from `kubectl --context "$BENCH_CONTEXT" -n howuliking-bench get service ingress -o jsonpath='{.spec.clusterIP}'`. Use 127.0.0.1 with the forward for a short smoke. The fault drill always uses the loopback forward. Set `BENCH_API=https://api.bench.test:18443`, `BENCH_ISSUER=https://auth.bench.test:18443/`, `BENCH_SIGNING_JWKS=$PWD/.data/workstation-bench/keys/signing.jwks.json` and `NODE_EXTRA_CA_CERTS=$PWD/.data/workstation-bench/ca.crt`. Generate seed SQL with `node scripts/beta-capacity.mjs seed "$bench_run"` and load it into the disposable primary with the application search path. Run `node scripts/beta-capacity.mjs run "$bench_run"` from the workstation runner and save its JSON. [Workload runner](../../scripts/beta-capacity.mjs) · [Fixture SQL](../../scripts/fixtures/beta-capacity.sql)

For a 30-second wiring check, append `--smoke` after `"$bench_run"` on both the seed and runner commands. Use a new run ID for every measurement. The full seed prepares 144,000 eligible voter/round pairs, with each successive 100 ballots converging on one round, and 2,000 viewers who have already voted on closed rounds. The three independent streams measure fresh votes, visible notifications and conditional closed-result reads including response transfer. Before timing, the runner authenticates as the fixture host and checks the expected audience and zero recorded votes on every open round. After timing it reconciles each round’s recorded count with successful submissions. Each closed viewer must receive an ETag on its initial read and a 304 on unchanged conditional reads. Each stream records statuses, invalid responses, transport failures, drops, bytes and p50/p95/p99 in milliseconds. The exit status checks the traffic and latency targets in [ADR 0001](../adr/in-progress/0001-workstation-beta-and-performance-testing.md#public-beta-release-gate).

Run the mixed workload with the eight delayed uploads and telemetry described below. Seed approved photo objects for the upload and device scenarios. During a separate fault window, pause standby replay after an authorized viewer receives an ETag. Block that viewer through the API. Confirm the standby still lacks the block and both instances deny the old conditional request and omit private rows from Activity. Then interrupt and restore the disposable primary. Timestamp loss and return of readiness at both instances, and the first successful fresh vote and authorized read after restoration. Enforce the 60-second recovery gate separately from steady-state latency and error measurements. Check stored ballot counts against successful fresh votes and verify each upload publishes once.

Give each new ballot a fresh voter and round pair. Exact replays return the recorded receipt and skip the new-ballot work. Use enough upload owners to stay below the app limit of ten new reservations per account per minute in capacity runs. Verify the `429` and `Retry-After` behavior separately. The default photo pair uses the checked-in karaoke artwork at 1200 × 800 with its EXIF and Photoshop segments removed, and the 128 × 128 karaoke thumbnail. Use `--thumbnail-file=/path/to/prepared-thumbnail.jpg` to substitute a valid synthetic JPEG thumbnail. Record the runner revision, file sizes and any override's SHA-256, and keep the same files and audience sizes across comparisons. The older runner used the 128 × 128 fixture for both PUTs by default. Use a fresh matched baseline when comparing publication and photo-stream timings. Check the resulting round, invitations and Activity separately when qualifying the full publication flow. [Detail artwork](../../apps/mobile/store/artwork/review-karaoke.jpg) · [Default thumbnail](../../scripts/fixtures/review-karaoke-square.jpg)

## Run the workloads

| Run | Traffic | What it measures |
| --- | --- | --- |
| API control | Feed and Activity reads, authenticated thumbnails, result polling, and fresh votes across rounds. | API, database, and media-read capacity without background upload work. |
| A · Real moderation | Same API traffic plus round uploads with the current OpenModerate CPU image. | End-to-end capacity including model inference on the workstation. |
| B · No model inference | Repeat A with the private fast fixture described below. | Capacity of the same app, PgDog, PostgreSQL, and storage path with inference removed. |
| Fault isolation | Eight in-flight uploads with storage delayed first and moderation delayed in a separate pass. Keep voting and Activity traffic running. | Connection and lock behavior while workers wait on external calls. |
| Vote contention | Submit fresh votes to one round, then distribute the same write rate across multiple rounds. | Round-lock wait and summary refresh cost. |

For run B, configure `RATING_MODERATION_URL` to a private benchmark-only fixture and set `RATING_MODERATION_API_KEY` to its test key. The fixture must accept an authenticated multipart `POST /v1/moderate` with the `file` part, consume the request body, and return HTTP `200` with `{"is_safe":true}`. Verify it receives both JPEG variants and that the normal publish and cleanup paths run. This preserves moderation HTTP overhead and removes inference. The existing blank-URL bypass is available only in the `local` profile for on-machine smoke tests. Keep the fixture address and key out of beta configuration. [Moderation client contract](../../backend/src/main/java/app/howuliking/media/OpenModerateClient.java)

1. Start from the same seeded snapshot or an equivalent fresh seed for each run. Warm the JVM, database, and model when present. Hold traffic at a steady rate long enough to see queue growth or recovery. Offer eight concurrent round uploads. With four workers on one pod, up to four jobs run at once and the rest queue. The two-pod drill can stall all eight simultaneously. Then step up the offered request and upload rates. Use a constant arrival rate for capacity runs and record dropped iterations and runner CPU use so load-generator saturation is visible.
2. Compare the real model and fixture at the same API replica count, dataset, rates, PgDog settings and `RATING_PHOTO_WORKERS` (default four per instance). Compare four and eight Hikari connections per app instance using `RATING_DB_POOL_SIZE`. Keep the PgDog upstream budget fixed during that comparison and record it. Then vary one setting per run, such as one versus two app instances or worker concurrency. Model GPU mode and Hetzner-sized resource limits are separate runs.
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

Capture JFR on the workstation during a repeatable steady-load window and export the recordings to the run directory. For attach-based profiling, use the Java 25 **JDK** as the runtime image for the benchmark container, with the same app jar, JVM flags, and container limits. The shipped runtime Dockerfile uses a JRE. Set `BENCH_APP_POD` to the target API pod. For native Java, use the Mac JDK and attach to the process with `jcmd`. Use the Java process ID if an init wrapper takes PID `1`. Repeat for the second instance with a distinct output file.

```sh
kubectl --context "$BENCH_CONTEXT" -n howuliking-bench exec "$BENCH_APP_POD" -- jcmd 1 JFR.start \
  name=benchmark settings=profile duration=120s filename=/tmp/benchmark.jfr
# After the recording ends, copy the result out of the container.
kubectl --context "$BENCH_CONTEXT" -n howuliking-bench cp "${BENCH_APP_POD}:/tmp/benchmark.jfr" ./app-a.jfr
```

Use `jfr summary app-a.jfr` or JDK Mission Control on Linux. Compare JVM CPU, allocations, pauses, and blocking with the load, storage, and database metrics for that window. Keep profiled runs labeled so headline throughput comes from runs with the same diagnostics enabled. [JFR configuration](https://docs.oracle.com/en/java/javase/25/jfapi/flight-recorder-configurations.html) · [jcmd](https://docs.oracle.com/en/java/javase/25/docs/specs/man/jcmd.html)

## Compare PostgreSQL settings

Start with durable commits and disk-backed volumes. Size the planner’s cache estimate against the **database container** budget. Hold connection pools and worker counts fixed across trials. Enable `pg_stat_statements` (including the extension in the benchmark database) and `track_io_timing` for diagnostic runs. Collect aggregate counters by query ID and omit bind values.

Test WAL compression off versus LZ4 with five-minute checkpoints. Separately compare five- and fifteen-minute checkpoints at the same compression setting and WAL size. Run across multiple checkpoint cycles from equivalent seeds. Compare WAL bytes per successful vote, timed/requested checkpoints, disk writes, CPU, p95/p99 and crash recovery time. With concurrent votes and stalled uploads, capture transaction age, lock waits and pool checkout delays from both API instances. Use the fault and recovery gates above.

## Kubernetes rollout and scaling experiments

1. Establish the baseline on one K3s API pod using the same image, fresh equivalent seed, PgDog upstream budget, moderation mode, telemetry and offered load. Run one API topology at a time. Verify signed access, upload publication, per-pod scraping and primary-backed readiness through the benchmark ingress before collecting timings.
2. Repeat with two ready pods. Two is the maximum for this rehearsal. Start with API-only traffic, then repeat with uploads. Record per-pod CPU and memory, total Hikari capacity, active photo workers, PgDog checkout waits, PostgreSQL lock waits, publication backlog and the load generator’s dropped iterations. A growing DB lock wait or moderation queue identifies where to investigate before adding pods.
3. Roll a compatible API image under traffic one Deployment at a time. Use `kubectl --context "$BENCH_CONTEXT" -n howuliking-bench set image deploy/api-a api="$CANDIDATE_IMAGE"`, wait for its rollout and verify its named readiness before updating B. Reverse the sequence using the previous image for rollback. Reconcile the selected image in Helm afterwards. Each singleton Deployment uses Recreate, so its old pod terminates before the replacement starts during an upgrade. Separately delete a pod holding a photo lease and retry a ballot through its peer. Verify traffic reaches ready pods, each replay returns the original ballot receipt and each accepted upload publishes once. Interrupt the primary and check that readiness removes affected pods from routing while their restart counts stay stable. Use the [ADR 0004 latency, correctness and recovery gates](../adr/in-progress/0001-workstation-beta-and-performance-testing.md#public-beta-release-gate).
4. Keep replica counts fixed throughout each measurement. Compare the highest repeatable passing throughput and per-operation latency at identical offered load. If a second API leaves throughput flat while PgDog, PostgreSQL, storage or moderation queues grow, report that dependency as the next investigation. Profile before considering more replicas.

### Umami on the workstation

Build the patched collector with `podman build -t localhost/howuliking-umami:3.5.1-r1 config/images/umami`. Import that image and `localhost/howuliking-postgres:17-r2` into the cluster under those exact tags. Use fresh synthetic volumes. The patched primary uses PostgreSQL 17. Restore a compatible logical dump when moving from a different major version. After Umami starts, use the [exporter setup](umami.md#synthetic-exporter) with its private database and exclusively owned synthetic website. Create `synthetic-umami-export` in `howuliking-bench` from a private env file containing the JDBC URL with timeouts, website UUID and role password under the three `RATING_PRODUCT_EXPORT_*` keys in the chart. Enable `analytics.enabled=true,analytics.export=true` on the next chart upgrade. The synthetic Spring profile restricts export to the synthetic website. Restrict the Umami namespace to the operator and exporter using its namespace policies.

During ADR 0001 Phase 2, use the disposable K3s context and its default storage class. From the repository root, install the pinned community chart in a dedicated namespace and forward the UI to a loopback port. [Workstation values](../../config/benchmarks/workstation/umami-values.yaml) · [HelmForge chart](https://helmforge.dev/docs/charts/umami/)

```sh
helm install umami oci://ghcr.io/helmforgedev/helm/umami \
  --version 2.4.7 --namespace umami-bench --create-namespace \
  --values config/benchmarks/workstation/umami-values.yaml --wait
umami_deployment=$(kubectl -n umami-bench get deployment -l app.kubernetes.io/instance=umami -o name)
kubectl -n umami-bench port-forward "$umami_deployment" 3300:3000
```

Use the [benchmarking ADR](../adr/in-progress/0001-workstation-beta-and-performance-testing.md#umami-helm-qualification) for the checks and evidence.

## Record the capacity limit

Write down the revision, image versions, workload mix, dataset size, resource limits, moderation mode, pool sizes, worker count, measured rates and durations. Set latency and error targets before comparing runs. Report the highest sustained rate that meets those targets and keeps the publication queue stable, followed by the first rate that misses them. If every tested rate passes, report the highest measured rate as a lower bound. Note the first saturated resource or repeated wait and the evidence that identifies it.

If the real-moderation queue grows while run B stays stable, compare the model's throughput and CPU use with publication throughput. If both queues grow, inspect worker limits, storage latency, and publication transactions. If votes slow only when they converge on one round, check the round lock and summary refresh before increasing pool sizes. Repeat the representative workload after moving to Hetzner to check capacity under its actual limits.

After each independent run, export the workload JSON, configuration and limits (with secrets removed), counter deltas and JFR recordings outside the namespace. Verify the evidence is readable, then remove only the disposable namespace and its volumes. Recreate, migrate and reseed before the next comparison. Keep the same volumes when restarting services within a fault test.
