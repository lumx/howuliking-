# 0004 — Closed-round privacy and public beta capacity

**Status** Proposed for discussion · **Date** 2026-11-21

## How long may a closed round stay visible after access changes?

The API checks authorization on each private read. The app refreshes a closed round on focus or foreground. Someone who keeps that screen open can continue to see a photo or results fetched earlier. A block, account deletion or moderator action can withdraw access. Removal of a ballot can also take a voter-visible aggregate below the three-ballot threshold while the voter still has access to their own scores.

**Decision needed.** Choose the maximum time previously fetched content may remain visible, including when a device loses connectivity. Decide what the app should hide when it cannot confirm access and how it should recover when connectivity returns.

| Option | Consequence |
| --- | --- |
| Keep focus and foreground checks | Lowest request volume. An uninterrupted foreground session has no upper bound on stale visibility. |
| Give visible private content a time limit and revalidate while on screen | A deadline can bound visibility offline if the app hides expired content. Shorter intervals add primary reads and can interrupt viewing on poor connections. |
| Deliver revocation events and retain an expiry deadline | Connected devices can update sooner. Missed events and offline sessions still need an expiry policy. Adds connection and delivery infrastructure. |

Verify the chosen policy on iPhone and Android with the round open, including its photo viewer. From another account, block the viewer, remove the round and reduce counted ballots from three to two. Measure time to clear private content, confirm that the voter's own scores survive an aggregate-only change, and repeat offline and after resume. This concerns content under app control.

## What audience and load will the beta support?

Sending expands groups and deduplicates recipients before committing invitations and Activity together. Relationship locks still grow with audience size. The picker fetches whole directories, and expanding named ballots fetches the whole list. The existing two-instance smoke covers correctness. It does not establish an operating limit.

**Decisions needed.** Choose a maximum number of distinct recipients per round and how additional sends count toward it. Decide whether complete directory and named-ballot responses meet the beta budget or whether they need server-side pagination. Agree on acceptable vote and Activity latency, error rate, and recovery time before using a benchmark to qualify a release.

| Option | Consequence |
| --- | --- |
| Apply a server limit after deduplication | Bounds work per round. An over-limit send needs an actionable response and an atomic outcome so the host knows who was invited. |
| Retain current audience handling for a measured invite-only cohort | Preserves the full-list experience. Growth requires measured headroom and an explicit point to revisit the decision. |
| Page large reads or process large sends asynchronously | Paging limits response and device costs. Asynchronous sends would also need a durable receipt, clear completion semantics and a rule for blocks and group edits during delivery. |

Use the topology and synthetic fixtures in [ADR 0001](0001-workstation-beta-and-performance-testing.md) and its [benchmark runbook](../runbooks/workstation-benchmarks.md). Measure at several distinct audience and directory sizes, including overlapping groups. Compete sends with blocks across two API instances. Run eight stalled uploads alongside fresh votes to one round, Activity reads and telemetry. Capture p50/p95/p99 latency, errors, lock waits, pool occupancy, queue age, response size and mobile memory. Pause replica replay and then exercise a primary outage and recovery. Check readiness, authorization, receipt replay and aggregate consistency. Record the machine, limits, workload and results so the capacity decision can cite measured evidence.

Both decisions are open. Record the selected policies and acceptance evidence here after discussion. The release checklist separately tracks target-platform image scans, hosted storage signatures and staging expiry, backup restore, signed-device links and crash symbolication. [Security review](../public-beta-security-review.md) · [Release checklist](../../TODO.md)
