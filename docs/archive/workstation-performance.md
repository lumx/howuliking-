# Workstation measurements, November and December 2026

These measurements describe the listed runs and versions. Use the [current procedure](../runbooks/workstation-benchmarks.md) to repeat a test.

[Full measurements and methods at 713b115](https://github.com/lumx/howuliking-/blob/713b115/docs/runbooks/workstation-benchmarks.md) include the intermediate trials, diagnostics and failure counts. These synthetic runs do not establish a live admission limit.

## Performance improvement ledger

A warmed workload and a sudden jump produced very different outcomes. Count first attempts separately from retries, record build activity and verify that ballots and deliveries reconcile after recovery.

### Matched 8× comparison

With four APIs, two fixture senders and 16 shared PgDog slots, each 180-second run offered 537,600 API requests and 36 photo flows. The candidate reduced explicit overload responses from 6,541 to 6,069. Both missed the first-attempt gate, verified 35 photos in the window and reconciled all 115,200 ballots after paced replay.

### Round-open and surge updates

At 4×, bundling initial results for authorized voters reduced calls for 16,000 round opens from 31,845 to 16,000. Round-open p95 fell from 16.7 to 6.0 ms and overloads from 256 to 38. Both runs still missed the full first-attempt gate.

### Pre-warmed surge comparison

Both runs used the same API and four-replica budget. The warmed run added a 30-second 4× stage and 15 seconds at 1× before the same 60-second concentrated 8× step. It warmed the API, PgDog and database together.

| At 8× | Direct | After warming |
| --- | ---: | ---: |
| Explicit overload in ballot and read streams | 3,606 | 61 |
| Overload in the first ten seconds | 3,359 | 49 |
| Ballot p95 | 41.7 ms | 15.4 ms |
| Activity p95 | 30.9 ms | 8.6 ms |
| Closed-results p95 | 27.4 ms | 8.9 ms |

Both runs reconciled 38,400 ballots after replay. The warming stage itself returned 42 overload responses and missed the ballot gate.

## 7 December 2026 release qualification

Candidate `63bb3c3` passed the restore, V57 to V59 upgrade and API rollback rehearsal against predecessor `f8a5f4a`. The forced restart recovered in 8.81 seconds.

### Thirty-minute 1× soak

Four APIs and two fixture senders ran with SeaweedFS and 16 shared PgDog slots. All 672,000 first attempts completed. PostgreSQL reconciled all ballots and projections, and all 38,880 fixture deliveries cleared.

### RTX 3090 and signed photo pipeline

Isolated throughput rose from 3.63 to 3.78 images/s at concurrency one to four while request p95 rose from 449 to 1,059 ms. At 48 rounds/min the short publication trial reached 100% GPU use with p95 of 622 ms to publication and 3.55 seconds to durable observation. Two scenes were enough to exercise queueing. Accuracy and sustained capacity need separate tests.

## Four- and six-replica headroom comparison

With two senders and 16 shared PgDog slots, four APIs refused 38 ballots at 4× and six refused 108. At 8× they accepted 632 and 634 ballots/s respectively on first attempt. All refused ballots reconciled after replay. Extra replicas offered little headroom under this shared pool limit.

### Thirty-minute 2× result

The warmed run passed the 0.1% first-attempt failure gate on every stream. It completed 1,343,856 of 1,344,000 offered API requests, or **746.6 requests/s** with a **0.0107%** refusal rate. There were no dropped, invalid or transport-failed requests. The driver recorded first attempts without replaying refusals in this phase.

| Operation | Offered | Successful | p95 / p99 | Retryable 503s |
| --- | ---: | ---: | --- | ---: |
| New ballots | 288,000 | 287,960 | 5.1 / 9.5 ms | 40 |
| Activity reads | 576,000 | 575,940 | 3.2 / 4.5 ms | 60 |
| Closed results | 480,000 | 479,956 | 2.5 / 3.8 ms | 44 |
| Signed photo workflows | 360 | 360 | 1,030 / 1,529 ms | 0 |

All 360 photo rounds published. All acknowledged ballots matched the tally and the fixture senders cleared 72,960 deliveries.

## Java profiling and database review

Attaching JProfiler coincided with 91 of 92 refusals in one ten-second window of the diagnostic 2× run. Use the unprofiled soak for capacity estimates.

### Profiling follow-up results

The four-API lab saw 2 and 771 refusals in repeated paced 4× runs. With two senders, 25 fixture devices per recipient and 750 ms provider delay, peak due-delivery age rose from 0.43 seconds at 1.5× to 16.07 seconds at 2×. All acknowledged ballots and expected deliveries reconciled.

## Earlier controls

### Fedora mixed Compose repeat · 3 December 2026

| Sample | Vote p95 | Activity p95 | Results p95 | Result |
| --- | --- | --- | --- | --- |
| During Android build | 1,384.1 ms | 1,148.3 ms | 1,178.0 ms | 70 vote, 124 Activity and 108 result requests returned 503. One photo polling sequence failed. API logs recorded JDBC connection-acquisition errors. |
| Repeat | 4.9 ms | 2.1 ms | 2.5 ms | All 9,600 ballots reconciled. All reads and 16 photo checks passed with zero failures, invalid responses or drops. Photo publication p95 was 503 ms after both uploads finished. |

### Android build contention · 3 December 2026

In a controlled repeat, sharing two physical cores with Gradle caused 464 checkout timeouts and vote p95 of 2,201.3 ms. Separate cores produced zero timeouts and vote p95 of 6.8 ms. Keep builds idle during qualification.

### Android follow-up mixed retest · 4 December 2026

After the build finished, the 120-second sample passed all 9,600 ballots, 35,200 reads and 16 photos. Vote p95 was 197.6 ms. Hikari and PgDog briefly queued requests without checkout timeouts.

### Workstation capacity sweep · 4 December 2026

With two physical cores the cold 1× sample returned 138 HTTP 503s. Warm 1× and 2× repeats passed. The 4× run missed both latency targets and dropped 207 iterations.

### Larger API and sender replica test · 4 December 2026

Each warmed phase ran for 60 seconds with a shared 16-connection PgDog pool.

| APIs | Senders | Load | Vote p95 | Activity p95 | Failures / drops | Fixture deliveries | Latency gate |
| ---: | ---: | --- | ---: | ---: | ---: | ---: | --- |
| 2 | 1 | 6× concentrated | 282.9 ms | 251.1 ms | 0 / 0 | 7,056 | Pass |
| 4 | 2 | 6× concentrated | 312.8 ms | 278.7 ms | 0 / 0 | 7,056 | Pass |
| 4 | 2 | 8× concentrated | 553.9 ms | 535.5 ms | 0 / 0 | 9,360 | Missed target |
| 4 | 2 | 8× interleaved | 16.7 ms | 9.2 ms | 0 / 0 | 9,360 | Pass |

### Ballot transaction and shared round lock · 4 December 2026

The final build passed 179,200 API requests at 8× after 4× and 6× steps. A direct jump from 1× to 8× produced 86,251 failures and 3,587 runner drops on the same build.

### Abrupt burst admission · 4 December 2026

With four APIs and two senders, admission before database-backed authorization yielded 175,516 first-pass successes and 3,684 explicit overloads. Paced replay reconciled all 38,400 ballots and the following 1× phase recovered.

### Linux sender measurements, 29 November 2026

All 24 fixture trials met the local 500 ms P96 target. Of 25,409 warm full batches, 25,400 finished within 500 ms. Both queues drained after every trial. This measures the local sender with synthetic installations.

### Combined sender and photo workload, 29 November 2026

Two APIs and one fixture sender ran at 25% of target with CPU moderation in observation mode. Both queues drained. The oldest sampled due delivery reached 16.174 seconds.

| Workload over 120 seconds | Offered | Completed | Client P95 |
| --- | ---: | ---: | ---: |
| Fresh signed ballots | 2,400 | 2,400 verified | 9.2 ms |
| Signed Activity reads | 4,800 | 4,800 | 4.5 ms |
| Closed results, 500 staggered viewers | 4,000 | 4,000 | 5.3 ms |
| Photo rounds with signed detail and thumbnail uploads | 24 | 24 published and media verified | 1,038.7 ms |
