# 0004 — Closed-round privacy and public beta capacity

**Status** Accepted and implemented · **Date** 2026-11-22 · **Beta capacity qualification** Pending

## Visibility of private round content

A focused, foreground round may display its photo, results and named ballots for up to **30 seconds from the start of the last successful authorization check**. A slow response consumes that window. A conditional results response renews it only after the server checks the current viewer on the primary. A detail response cannot renew cached averages. The app requests fresh results every 15 seconds on a closed round. A recipient who missed voting rechecks round detail at the same interval. Open rounds also use the deadline because a host can close voting early.

A denial clears the private screen and its full-size photo. A change from three counted ballots to two removes voter-visible averages and keeps the viewer’s own scores. Losing connectivity leaves a still-valid view available until expiry. Expiry hides the content and shows a retry action. Leaving the screen or backgrounding clears its private view. Focus, foreground and reconnect trigger a fresh read. Unsent local ratings survive a transient loss of connectivity.

The 15-second interval gives a typical closed viewer another chance to revalidate before expiry. The deadline still applies through a network outage. Conditional reads reuse the existing primary authorization path and keep unchanged response bodies off the wire.

## Audience and lists

A round supports **100 distinct active recipients**, including those who have voted. Publication and subsequent sends expand owned groups, deduplicate eligible friends, and exclude withdrawn recipients. Decline, block and account removal free a slot. Sending again cannot revive a withdrawn invitation. The host previews the number of new recipients and available slots before sending. The server makes the final decision under the round lock. An over-limit request returns HTTP 422 with `AUDIENCE_LIMIT` and commits no invitations, Activity or send receipt. An exact retry returns its original receipt. A queued photo publication uses the friends selected at Send, even if the host edits or deletes a selected group during transfer. Publication still checks whether each selected friend is eligible. An active recipient here is an invitation in the `INVITED` state. Suspending a recipient denies access and leaves the existing invitation in place. The participation denominator includes declined invitations and can exceed the active audience limit.

The cap bounds relationship locks and invitation writes in one transaction. Directory sizes are independent of round size, so search and pagination happen on the server before the mobile app receives rows.

| Screen or API | Page size | Search and loading |
| --- | ---: | --- |
| Friends, incoming and outgoing requests, blocked accounts | 20 per directory | Search visible display names and usernames. Friends and requests have independent cursors. |
| Groups, group member editing and the round recipient picker | 20 per directory | Search group names or accepted friends. Group summaries carry counts. The editor writes additions and removals so saving preserves members outside the loaded pages. |
| Templates and the new-round chooser | 20 | Search authorized starter and personal templates by name or question. A template opened from a link or the library is fetched by ID. |
| Notifications, To vote and Profile → Your activity | 50 | Search visible event wording, titles and host names. Apply authorization and view filters before taking the page. |
| My rounds | 100 | Title search combines with the existing sort, date and hidden filters. |
| Moderator reports | 100 | Continue the oldest-first unresolved queue using the timestamp and report ID. Every page requires the allowlisted MFA moderator. |
| Named ballots | On demand | Hosts can expand ballots. The recipient limit bounds this response for new rounds. Existing larger rounds retain access to their full history. |

The mobile lists offer scroll loading and a labeled button. Cursors include an ID tie-breaker. Changing search or account starts a new window. Home and Activity poll the first page and visible pages. Re-entering a stale page rechecks it. A changed boundary discards invalid continuations. The older directory and moderation endpoints remain available to existing callers.

## Rollout

Deploy the compatible API before distributing the mobile build that uses the paged endpoints. Include the updated build in the public beta cohort. Older clients can still call their original endpoints and can keep a previously opened closed round on screen beyond the new deadline. The updated app enforces expiry on the device even when it cannot reach the API. Background push delivery is optional.

## Public beta release gate

Establish the throughput limit with one native MacBook API and Linux infrastructure, then repeat at the same load with two APIs. Repeat with one and two Linux pods. Hold the sender count, data, PgDog pool and upload rate fixed. Compare fast fixture and real moderation in separate runs. Run the release workload below on the two-pod topology. [Workstation procedure](../runbooks/workstation-benchmarks.md#find-the-capacity-of-each-placement)

Use two API instances behind Nginx and PgDog, a PostgreSQL primary and standby, telemetry enabled, and eight stalled uploads. For 30 minutes sustain **80 fresh ballots/second**, **160 Activity reads/second**, and **2,000 visible closed-round viewers** revalidating once per 15 seconds with staggered starts. Target vote p95 ≤ 500 ms, Activity p95 ≤ 300 ms, unexpected failures < 0.1% and zero dropped load-generator iterations. During fault exercises, authorization must stay current with replica replay paused. Readiness must fail while the primary is unavailable. Within 60 seconds of restoring the primary, both instances must serve authorized reads and fresh votes. Confirm exact replay, counts, and a draining upload queue after recovery. [Workstation topology](0001-workstation-beta-and-performance-testing.md) · [Benchmark and verification procedure](../runbooks/workstation-benchmarks.md)

## Local verification on 2026-11-22

The [configuration reference](../configuration.md#how-to-read-the-beta-numbers) identifies the measurement window for recovery, request latency and usability. The [load profiles](../../config/benchmarks/adr-0004.json) supply the smoke and full traffic settings to the benchmark runner.

The working tree based on `dfe6124` passed `./scripts/dev check` on an Apple M3 Pro Mac with 36 GiB RAM. The 63 backend and 35 mobile tests include a 10,000-friend directory, tied cursor keys, both directions of pending friend requests, blocked-account paging, a group edit with an unloaded member, a membership replacement during a queued upload, private template search, notification 101, moderator report 101, direct and queued over-limit sends, and receipt replay. A mobile timer test allowed five more seconds after a response took 25 seconds to arrive. Scrolling through ten feed pages required two revalidation requests when the tenth page alone was visible.

Signed fixture sessions on the iPhone Simulator and Android Emulator found a friend outside the initial page. Both platforms cleared an open photo during an API outage, stayed clear on resume and restored results after reconnection. A drop from three ballots to two hid the averages and preserved the viewer’s scores. Blocking the viewer and moderator removal each cleared the open photo and round details. The moderation case used a recipient who missed voting. The closure review also exercised empty friend search and editing a group in signed iPhone and Android release builds. Both saved the new member and preserved the member outside the loaded page. In light appearance, both devices hid a visible notification during a 31-second API stall and displayed it again after a successful refresh.

Two local API instances connected directly to one disposable primary. Concurrent sends for the final slot returned 200 and 422, left 100 active recipients and one receipt, and replayed on the other instance. Racing a block against a send left the blocked viewer with no invitation, visible Activity or round access. Both readiness probes returned 503 when the test database refused connections. Both instances passed readiness, an authorized read and a fresh vote within 0.33 seconds of restoring connections.

A separate local fault exercise used Nginx, two API instances, PgDog and a PostgreSQL 17 streaming standby. With replay paused, a block existed on the primary while the standby still had zero blocks. Both instances returned 404 to the viewer’s old conditional results request and removed the private Activity and friend rows. Stopping the primary made both readiness probes return 503. Both instances served an authorized read and accepted a fresh vote within 0.36 seconds after primary restart. Cross-instance retries returned the original submission timestamps and the host count was two.

Two 30-second loopback smoke runs used 100 visible closed-round viewers and a fresh fixture for each topology. Both completed every scheduled request and reconciled all 60 new ballots. Each closed-result stream returned 100 full responses with ETags and 100 conditional responses. Reusing a spent fixture failed before measurement. These runs used idle upload queues and local service logging.

| Topology | Operation | Requests | p50 | p95 | p99 |
| --- | --- | ---: | ---: | ---: | ---: |
| One API, direct primary | Fresh ballot | 60 | 18.7 ms | 28.7 ms | 76.9 ms |
| One API, direct primary | Notifications | 120 | 11.4 ms | 20.3 ms | 25.2 ms |
| One API, direct primary | Closed results | 200 | 14.1 ms | 24.0 ms | 24.6 ms |
| Nginx, two APIs, PgDog, primary and standby | Fresh ballot | 60 | 25.5 ms | 36.6 ms | 54.1 ms |
| Nginx, two APIs, PgDog, primary and standby | Notifications | 120 | 13.6 ms | 22.6 ms | 28.1 ms |
| Nginx, two APIs, PgDog, primary and standby | Closed results | 200 | 16.3 ms | 27.7 ms | 31.2 ms |

## Repeatable fault verification on 2026-11-23

The former benchmark Compose project and fault runner passed on the Mac using the working tree based on `dfe6124`. The Linux containers ran in the four-vCPU, 4 GiB Podman VM. Both JDK 25 APIs used the `dev` profile, a 224 MiB Java heap limit, two visible JVM processors and four photo workers each. The bounded check used a signed synthetic issuer, private HTTPS, a real streaming standby, authenticated SeaweedFS storage and a controllable moderation fixture. Run `fault-3ad38f16-9033-44cb-8227-e71fe1e7d82c` sampled both Spring metrics endpoints with the collectors off. In a separate startup check, all six Prometheus targets were healthy, including both APIs, and Grafana reported a healthy database. The real CPU moderation container separately loaded its model and screened a synthetic JPEG.

| Fault | Observed result in the final run |
| --- | --- |
| Standby replay paused during a block | The block existed only on the primary. Both APIs changed the same conditional results request from 304 to 404 and removed the previously visible Activity. The standby received the block after replay resumed. |
| Primary stopped and restarted | Both readiness probes returned 503. From the return of the primary start command, API A was ready, served an authorized read and accepted a fresh vote in **500 ms**. API B did so in **461 ms**. The stop request through both unready observations took 12.459 s and the start command took 435 ms. Cross-instance replays preserved scores and original submission times, with two stored ballots. |
| Eight staged object reads stalled, then eight moderation calls stalled | In each window both Hikari pools reported zero checked-out connections, PostgreSQL had zero idle-in-transaction app sessions, and a fresh vote and authorized Activity read succeeded. Unsigned writes to the fixture bucket were denied and signed PUTs succeeded. |
| One API killed with four photo claims outstanding | The peer accepted retries and published all eight jobs exactly once. The queue drained **117.048 s** after release of the moderation stall, including expiry of the two-minute photo leases. Every Send had one round, one recipient invitation, one notification and a readable approved photo. The stopped instance then returned to readiness. |

The 60-second gate applies to service recovery after the primary returns. Upload-job recovery uses its own two-minute lease. The [workstation procedure](../runbooks/workstation-benchmarks.md#start-the-stack-and-verify-recovery) reproduces the fault check without generating sustained traffic.

## Remaining qualification

The wired workstation and the target Hetzner configuration still require measured qualification. Record the revision, machine, limits, offered and achieved rates, latency percentiles, errors, database and pool waits, queue age, response sizes and mobile memory for each run. The other release checks remain in the [security review](../public-beta-security-review.md) and [release checklist](../../TODO.md).
