# 0005 — Push notification service and device fan-out

**Accepted on 23 November 2026.** The API produces durable recipient events. A separate Spring Boot service resolves subscriptions, prepares private device messages and sends them through Firebase. Use one Redis instance per environment for wake-ups. Start with one sender for the 100-user beta. Qualify capacity on the workstation before increasing concurrency.

**Done · implementation reviewed 28 November 2026.** PostgreSQL owns recipient intents, device claims and eligibility. Redis accelerates wake-up through Pub/Sub. The sender tests cover competing workers, mixed provider outcomes, token rotation, expired claims, Redis loss and logical restore. A signed Android phone received real notifications and opened the authorized ballot from background and cold starts. [Queue integration tests](../../../notification-service/src/test/java/app/howuliking/notifications/PushQueueTest.java) · [Handset results](../../archive/device-sessions.md#results-and-exit)

External delivery stays disabled in the first public beta. The invited site has its own [sender mode](../../runbooks/README.md#firebase-alerts-and-moderation).

- **Capacity.** On 29 November both worker counts passed all 24 immediate, delayed and degraded-cache trials. Each trial recorded at least 1,000 warm full batches. The highest local P96 was 258.215 ms. [ADR 0001 workload](../in-progress/0001-workstation-beta-and-performance-testing.md#push-sender-qualification)
- **Devices.** Record secure-lock arrival, delivery to two physical installations, same-install rotation, push-binding cleanup after offline account switching and signed iPhone APNs. The Local Android phone passed offline sign-out, relaunch and account isolation with push disabled. [Android device evidence](../../archive/device-sessions.md#fedora-continuation--30-november-2026) · [ADR 0008 facilitator matrix](../todo/0008-beta-user-testing-and-release-evidence.md#device-checks-that-need-a-facilitator)
- **Hosted operation.** Verify target-host authenticated scrapes, trace links, staffed alert delivery and recovery. Use fixture delivery for isolated bulk rehearsals. On the invited workstation verify one ready Firebase sender, API enqueue and authenticated metrics. Check Activity independently of device opt-in. [ADR 0013 commissioning](0013-workstation-acceptance-and-store-review.md)

## Architecture

The diagram shows Firebase mode. In subscriptions-only mode the sender exposes health and metrics without claiming deliveries. [Check sender mode](../../runbooks/README.md#firebase-alerts-and-moderation)

```mermaid
flowchart LR
    Phone["Opted-in phone"] -->|Register FCM token or change settings| API["Spring API"]
    API -->|Commit business change, Activity and intent| PG[("PostgreSQL primary")]
    API -.->|After commit · batch ID| Redis[("Redis · Pub/Sub")]
    Redis -.->|Wake sender| Worker["Notification service"]
    Worker -->|Poll, claim and recheck access| PG
    Worker -->|Up to 25 personalized messages| FCM["Firebase Cloud Messaging"]
    FCM -->|Android or APNs| Phone
    Worker -->|Commit per-device outcomes in batches| PG
    Phone -->|Tap · fetch current authorized state| API
    Prom[Prometheus] -->|Scrape queue age and wake-ups| API
    Prom -->|Scrape batch time, provider wait and outcomes| Worker
    Exporter[Private Redis exporter] -->|Read server statistics| Redis
    Prom -->|Scrape| Exporter
    Worker -->|Structured logs and linked spans| Alloy[Alloy]
    Alloy --> Loki[Loki]
    Alloy --> Tempo[Tempo]
    Grafana[Grafana] --> Prom
    Grafana --> Loki
    Grafana --> Tempo
```

| Module | Owns |
| --- | --- |
| `backend` | Authentication, consent and registration APIs, domain changes, Activity, schema migrations and the after-commit publisher |
| `notification-events` | Shared, versioned wake-up contract and supported notification kinds. Both applications compile against the same Java type. |
| `notification-service` | Redis listener, durable intent expansion, delivery claims, eligibility checks, provider configuration and acknowledgements |

The Maven reactor builds all three projects with Java 25 and a common Spring Boot parent. The sender has no public HTTP endpoint. Its Firebase client is a singleton. Only the deployed sender needs Firebase credentials. [Maven build](../../../pom.xml) · [Event contract](../../../notification-events/src/main/java/app/howuliking/events/NotificationEvent.java) · [Local Compose](../../../compose.yaml)

## Subscriptions-only worker hardening

The [sender chart](../../../config/benchmarks/workstation/chart/templates/notification-service.yaml) runs the worker as non-root with all capabilities dropped, privilege escalation disabled and the runtime-default seccomp filter. Subscriptions-only egress permits cluster DNS, PgDog, Redis and optionally Alloy. Firebase has a separate policy. Verify the selected mode and readiness before testing delivery. [Original isolation test](https://github.com/lumx/howuliking-/blob/3d6a930a3177f7632196e9161021f1110ad711e8/docs/adr/done/0005-push-notification-service.md#subscriptions-only-worker-hardening)

## Event lifecycle

1. An opted-in installation obtains an FCM registration token after OS permission and registers it through the authenticated API. Each account can have several installations. The API owns registration, token rotation, session revocation and account deletion. Binding expiry is capped at the signed provider session end and 30 days after registration. Both fan-out and dispatch enforce expiry. Renewing an expired binding starts a new audience and discards queued deliveries for the old one. Device tokens stay on the primary. Private friend and round messages target individual registrations.
2. The API commits each distinct recipient's Activity and, when push and its category are enabled, one intent in the domain transaction. A broadcast to 100 recipients creates at most 100 intents regardless of device count. A duplicate mutation that creates no Activity creates no intent. Rollback discards the domain change, Activity and intent together. Activity remains available with push disabled.
3. After commit, Spring schedules a small Redis publication off the request thread. The channel is `howuliking.notification.ready.v1` and its UTF-8 payload is a batch UUID. The primary stores recipient, kind and entity through the Activity reference. The message carries no token, names or round content. Incompatible changes get a new channel version. A crash before publish, a disconnected listener or a full publisher buffer leaves the committed intent recoverable. Redis Pub/Sub delivers a signal only to connected subscribers. [Activity writer](../../../backend/src/main/java/app/howuliking/activity/ActivityWriter.java) · [Publisher](../../../backend/src/main/java/app/howuliking/activity/NotificationPublisher.java) · [Redis delivery semantics](https://redis.io/docs/latest/develop/pubsub/#delivery-semantics)
4. A signal wakes the sender. An indexed poll scans pending work at most 15 seconds after the last poll finishes by default. It wakes earlier for queued deadlines and observes the shared project cooldown. A disconnected subscription or failed Redis ping requests an extra scan every two seconds by default. A single primary statement locks up to 100 intents, resolves current preferences and eligible installations, inserts unique `(activity_id, device_id)` jobs and removes the consumed intents. A competing worker skips already locked intents. Hints coalesced during a batch schedule a follow-up scan.
5. The worker claims up to 25 due jobs with a two-minute lease, fetches current eligibility and tokens in one query and releases the connection. It constructs the messages, calls the provider and matches each ordered result to its own job. The worker first acknowledges accepted, skipped, permanently rejected and exhausted jobs in one claim-guarded delete. It schedules transient failures together in one update and then handles confirmed unregistrations individually. Each retry gets its own jitter. Six recorded transient responses exhaust a delivery. A crash before recording an outcome leaves the attempt count unchanged and the lease available for recovery until the event expires. A worker can process up to eight batches per wake. It yields when both pages are partial or a project cooldown is required. Independent retries leave other deliveries moving. The recovery poll also resumes deliveries created by the previous API version. [Intent expansion](../../../notification-service/src/main/java/app/howuliking/notifications/IntentFanout.java) · [Claim and eligibility queries](../../../notification-service/src/main/java/app/howuliking/notifications/PushQueue.java)

## Settings and event-time audience

Fan-out reads preferences and active bindings on the PostgreSQL primary. Device deletes cover opt-out, revoked sessions, invalid tokens and account cleanup. Settings local to a phone stay on that phone. The existing subscription revision table and triggers support rolling back to a cache-enabled release. [Schema and triggers](../../../db-migrations/src/main/resources/db/migration/V26__notification_intents.sql)

A phone must have a registration visible to the transaction snapshot captured when the API wrote the intent. Each registration carries its creating PostgreSQL transaction ID. Rebinding an installation to another account or session starts a new registration lifetime and clears pending deliveries for the previous binding. Rotation within the same binding preserves eligibility and uses the current token. A registration from before session binding stays eligible until rebound or removed. On session revocation, the API also withdraws that account's unbound legacy registrations, because their originating session cannot be identified. Other session-bound phones keep their subscriptions. This rule also handles a registration transaction that started before the event and committed afterwards. [PostgreSQL snapshot visibility](https://www.postgresql.org/docs/17/functions-info.html#FUNCTIONS-PG-SNAPSHOT)

Immediately before provider handoff, the primary checks the current owner, subscription, category, visible Activity, pending invitation or friend request as applicable, and expiry. Moderation, blocks and deleted accounts flow through Activity visibility. A device can change state after the handoff. Tapping always opens an authenticated route that reads the current state. The payload contains generic copy, kind, opaque destination ID and logical dispatch ID.

## Firebase batching, expiry and retries

| Kind | Copy or audience | Deadline |
| --- | --- | --- |
| `ROUND_INVITE` | Generic invite for each eligible invitee installation | Earlier of round close and seven days after creation |
| `FIRST_BALLOT` | First vote on the host's round while votes remain | 24 hours |
| `ALL_VOTES_IN` | First committed ballot that brings the host's nonempty audience to full participation | 24 hours |
| `ROUND_CLOSED` | Voting ended on the host's round | 24 hours |
| `FRIEND_REQUEST`, `FRIEND_ACCEPTED` | Generic friendship update | 24 hours |

Use one copy template per kind and personalize routing and dispatch data per installation. Java Admin SDK `sendEach` accepts up to 500 different messages and makes an HTTP call for each. It preserves input order in its responses. Grouping 25 messages amortizes our claim, eligibility read, acknowledgement and client overhead. FCM topics suit a common message for a subscriber group. Direct targeting preserves private eligibility, per-installation retries and individual routing data. At handoff, drop messages with less than one millisecond remaining and preserve the original result positions for retries. Set Android TTL to the remaining lifetime and APNs expiration to the original absolute deadline on every attempt. [Zero TTL permits immediate delivery](https://firebase.google.com/docs/cloud-messaging/customize-messages/setting-message-lifespan). [Firebase Java Admin SDK](https://firebase.google.com/docs/reference/admin/java/reference/com/google/firebase/messaging/FirebaseMessaging#sendEach(java.util.List%3Ccom.google.firebase.messaging.Message%3E)) · [Message lifespan](https://firebase.google.com/docs/cloud-messaging/customize-messages/setting-message-lifespan) · [Firebase gateway](../../../notification-service/src/main/java/app/howuliking/notifications/FirebasePushGateway.java)

FCM `UNREGISTERED` retires a registration only while the device, account, sent token and delivery claim still match. If the same installation rotated its token during the call, release the job and request a new drain after settlement. The sender rechecks eligibility and the shared cooldown before retrying with the current token. `INVALID_ARGUMENT` ends that message. `SENDER_ID_MISMATCH` preserves the registration and uses bounded backoff. The worker logs an aggregate count for that error so an operator can check the sender credentials and the Firebase project embedded in the build. [Firebase error codes](https://firebase.google.com/docs/cloud-messaging/error-codes)

A retryable FCM response with `Retry-After` delays its job until at least that deadline and keeps the existing exponential backoff with jitter. A project quota error, a quota error with unknown scope, or a batch-wide provider outage sets a cooldown of at least one minute, extended by a later provider deadline. Explicit device and topic quotas delay only the affected jobs. Every sender for the same Firebase project checks `push_firebase_cooldowns` on the shared PostgreSQL primary before claiming and again when loading claimed jobs for delivery. Cooldown extensions can move the deadline only forward. Already in-flight sends may finish. Senders resume on the next poll or wake-up once the deadline expires. Workers on separate databases do not share cooldowns. [FCM retry guidance](https://firebase.google.com/docs/cloud-messaging/scale-fcm#handling_retries)

Logical dispatch IDs are deterministic per Activity and installation. Duplicate hints, simultaneous claims and stale acknowledgements cannot create a second queue identity. If the worker dies after FCM accepts a message and before acknowledgement commits, the lease eventually expires and a retry can produce a second visible alert. The Android notification tag and APNs collapse identifier reuse the dispatch ID to coalesce replaceable alerts where supported. FCM acceptance and handset presentation are separate events. Provider retries and timeouts must fit the lease budget under load.

The API inserts `ALL_VOTES_IN` in the same transaction as the qualifying ballot. The unique Activity row limits it to one per round, including after the host invites more people. A ballot that is both the first and final vote creates the completion event. Both events use the Round updates preference. The foreground app checks authenticated host results before celebrating and shares a device-local claim with the results screen. An Activity client can request the new kind with `includeAllVotesIn=true`. Older clients omit the event from the feed and unread count.

## Analytics and sender performance

With product measurement enabled, the worker prepares a receipt for each consented dispatch. A successful provider response and matching claim acknowledge the job and mark the receipt accepted in one database statement. Retries keep the dispatch ID. The exporter runs outside delivery. Both services use the same collection flag, off by default. The authenticated tap and matching-ballot path use the same API-issued Umami analytics ID as other product actions. [Beta implementation and rollout plan](../todo/0006-beta-product-analytics.md#4-add-push-attribution-for-a-qualified-cohort) · [Attribution examples](../../research/beta-analytics.md#push-notification-analytics) · [Firebase reporting coverage](https://firebase.google.com/docs/cloud-messaging/understand-delivery)

Target **P96 ≤ 500 ms of local sender processing per full 25-device batch**. Start the monotonic clock before intent expansion and stop after committing outcomes. Subtract the timed provider call and report that duration separately. Workstation debug logging emits the batch size, eligible and accepted counts and the two durations in microseconds. Also measure API write latency, queue age, accepted devices per second, pool wait, CPU and memory for Redis and the worker together. The Linux fixture passed this target in all 24 measured trials on 29 November. [Workload and pass criteria](../in-progress/0001-workstation-beta-and-performance-testing.md#push-sender-qualification)

## Operating the sender

| Sender environment variable | Default | Effect |
| --- | ---: | --- |
| `NOTIFICATION_CONCURRENT_BATCHES` | 1 | Allow 1–4 in-flight batches per replica. Each batch claims up to 25 jobs only when it has capacity. Parallel dispatch uses virtual threads. |
| `NOTIFICATION_POLL_MS` | 15000 | Maximum idle delay after each recovery poll. The next queued deadline can shorten the delay. |
| `NOTIFICATION_OUTAGE_POLL_MS` | 2000 | Interval between subscription checks. When Redis is unavailable, each check requests a recovery scan. |

The Helm value `sender.concurrentBatches` controls the per-replica limit. Keep one batch until isolated fixture runs at two and four show acceptable queue age, database wait, provider throttling and settlement within the lease. A cooldown stops new claims across replicas. Already dispatched batches finish settlement. Revert to one batch to restore serial dispatch.

The [fixture dashboard](../../../config/observability/dashboards/push-delivery.json) and the [Firebase-enabled workstation dashboard](../../../config/benchmarks/workstation/chart/live-observability/dashboards.yaml) show P50, P95 and P99 from Activity creation to observed batch acceptance, active batches at scrape time, expired jobs and the share of retry attempts accepted. Expired jobs also count as skipped. Retries here mean attempts after a recorded transient failure. The timing includes queue wait and retries. The fixture gateway simulates acceptance.

For a synthetic project with an authorized [Firebase messaging export](https://firebase.google.com/docs/cloud-messaging/understand-delivery), run the [delivery comparison](../../../config/observability/push-delivery.sql) with a UTC `DATE` parameter `cohort_day` after the four partition days have loaded. It matches acceptance to SDK delivery within 24 hours by app, platform, message and installation. Rows missing either identifier are excluded. Report only platform totals. Missing SDK events can reflect export gaps. SDK delivery does not establish that the phone displayed the alert or the recipient opened it. The sender does not enable device export.

Prometheus scrapes each configured replica every 15 seconds. The API measures the oldest unexpanded intent and most overdue claimable device job on the primary once per minute. An active lease or scheduled retry becomes overdue only after its due time. The API also counts Redis hints delivered to a subscriber, sent without subscribers, discarded when the publisher is full, or lost when Redis is unavailable. These signals explain when delivery has fallen back to polling. [Push notification delivery dashboard](../../../config/observability/dashboards/push-delivery.json)

The sender records completed local batch duration by full or partial size, provider wait, attempted device outcomes and failures by stage. A failed settlement increments a failure counter and leaves the lease recoverable. It contributes no successful batch timing. An accepted send can count again after a crash before acknowledgement. For low-volume beta traffic, read the completed batch count alongside the latency estimate. The exact 500 ms histogram bucket gives the share within budget across replicas. [Prometheus histograms](https://prometheus.io/docs/practices/histograms/)

Use the linked **Redis health and capacity** dashboard to compare server reachability, allocator memory and its eviction limit, RSS, CPU, clients, command and network throughput, keyspace hits, misses, expirations and evictions. These are instance-wide statistics. Pub/Sub clients include every subscribed application sharing Redis. Prometheus stores aggregate series from one private exporter per monitored instance. The exporter runs with key inspection and the arbitrary-target scrape endpoint disabled. [Redis dashboard](../../../config/observability/dashboards/redis-health.json) · [Redis INFO fields](https://redis.io/docs/latest/commands/info/) · [Pinned exporter](https://github.com/oliver006/redis_exporter/blob/v1.96.0/README.md)

On **Push notification delivery**, a wake-up records its source (`hint` or `poll`) and whether it consumed work, found an empty queue, coalesced while busy, or failed. A full hint callback buffer also counts as coalesced and requests a follow-up scan. Expansion counts durable recipient intents consumed, including those with zero eligible installations. Claims count leased device jobs, including retries. After eight batches with more work possible, the worker yields and schedules an immediate follow-up. Both follow-ups and periodic recovery use the `poll` label. During a Redis outage, rising poll claims and a steady queue age show that the primary is keeping delivery moving.

Check Loki’s `Push provider failure` counts alongside provider wait and overdue work. For a cooldown, inspect `select project_id, blocked_until from push_firebase_cooldowns where blocked_until > now()` on the primary. Confirm actual arrival and tap destination in a [device rehearsal](../../runbooks/android-push-release-check.md#run-and-record).

The API writes its current server-generated trace and span IDs alongside the intent. Fan-out copies them to each device job and retries keep them. A nonempty claim starts a fresh consumer trace linked to the distinct valid origins in that batch. A provider child span covers the send. Pre-V27 jobs and work created without a trace still dispatch. Redis wake-ups and handset payloads keep their existing format. Queue rows release the diagnostic fields when settled. API and worker traces can be sampled independently. [OpenTelemetry span links](https://opentelemetry.io/docs/specs/otel/trace/api/#link)

To investigate a reported action, copy the API response’s `X-Trace-ID` into the Loki Explore query below. Expand a matching batch or failure and follow **Trace** to its worker trace in Tempo. Compare the provider child with the local duration in the log. One API request can appear in several batches or retries. For a round published after photo processing, the immediate producer is the photo publication span. Follow the worker’s origin link to the photo trace and its link to the original upload reservation. Alloy retains errors and traces of at least 750 ms, then samples 10% of healthy traces. Local Loki keeps the operational records for 14 days. The invited workstation keeps them for 90 days. Tempo retains traces for 72 hours.

```logql
{job="notifications"} |= "<API trace ID>"
```

| Signal | Operator action |
| --- | --- |
| Redis or exporter unavailable for two minutes | Check both reachability series. An exporter scrape failure leaves server health unknown. If the exporter is reachable and reports Redis down, check its Redis endpoint, authentication and server health, then confirm poll claims and primary queue age. |
| Redis above 90% of configured maxmemory with recent evictions for five minutes | Compare evictions with expirations and Redis server load. Use sender wake-ups to check delivery recovery. This warning requires a positive memory cap. A high RSS alone does not trigger it. |
| Configured sender scrape down for two minutes | Check the process, private target and bearer token. Probe liveness and readiness from the service network. Readiness requires a writable primary with migration V52. Redis and Firebase have independent failure signals. |
| Work more than two minutes overdue for two minutes | Check API KPI availability, worker failures and pool wait. Rising intent age points to expansion. Rising delivery age points to claims or dispatch. Check provider time, retries and worker capacity before adding a replica. |
| Repeated worker exceptions, provider retries or terminal rejections | The early retry warning requires five retry outcomes in five minutes and a retry share above 20%. Inspect the matching trace and structured failure fields. For `SENDER_ID_MISMATCH`, check the credential project against the app build. For sustained provider trouble, pause the senders and let the primary retain pending work until expiry. |
| Fewer than 96% of full batches within 500 ms | The beta warning requires at least 25 estimated full batches over 15 minutes and a two-minute sustained breach. Inspect queue work, CPU, heap and database contention. Use the workstation’s 1,000 warm batches per condition for release qualification. |

Before enabling a hosted sender, verify the private probes, every replica’s scrape target, a retained fixture trace and the operator’s alert destination. The local alert receiver is a test sink. Verify signed Android and iOS delivery for the beta. Use ADRs 0001, 0008 and 0013 above to qualify the rollout. [Signed Android release check](../../runbooks/android-push-release-check.md) · [Enable monitoring locally](../../development.md#notification-service-monitoring) · [Alert rules](../../../config/observability/alerts.yaml)

## Deployment, recovery and scaling

Verify the [installed sender mode](../../runbooks/README.md#existing-persistent-k3d-beta). The invited base values select `subscriptions-only`. Use the fixture for bulk tests and a [separate Firebase rehearsal](0013-workstation-acceptance-and-store-review.md#4-qualify-android-notifications-on-the-workstation) for provider checks.

Apply the candidate’s pending Flyway migrations on the direct primary and refresh sender grants. Keep worker reads and writes on the primary. Stop any older delivery process before transferring ownership. Start the compatible sender before enabling new API events. Confirm existing jobs drain.

Local Compose uses the fixture profile and rejects non-synthetic tokens. Hosted delivery requires the matching deployed profile, worker enablement and Firebase credentials. Keep Redis private and bounded. Poll PostgreSQL for recovery after missed hints.

On a normal stop the sender stops claiming new pages and waits up to 45 seconds for its active page to acknowledge outcomes before Spring closes callbacks and the database pool. Compose grants 60 seconds to exit. Configure the same grace period on hosted instances. An interrupted or timed-out shutdown emits `Push shutdown incomplete`. An unsettled lease remains available for recovery, with the same duplicate-delivery window as a crash.

For rollback, stop the new producers first. Let the new worker expand remaining intents and settle in-flight sends before returning delivery ownership to the old sender. Keep the additive schema in place. To pause all external delivery, stop sender instances. Disabling API push prevents new intents and some registration operations. Pending jobs retain their deadlines while workers are stopped.

For a logical database restore, keep producers and senders stopped. Restore the full schema and data, then run the recovery SQL on the restored primary before admitting any new application writes. The script accepts schemas from V26 onward. On V28 and later it first removes expired bindings and their dependent jobs. It expands pending intents against the two source-cluster values, preserves surviving device jobs and retry state, and marks surviving registrations as predating the first new event. On V57 and later, it expands round send receipts and reminders only for installations that support those events. These steps apply when moving data with `pg_dump` and `pg_restore`. Physical recovery preserves the cluster transaction history. A backup can also contain a job accepted after the backup was taken. Reconcile consent withdrawals, session revocations and account deletions since the backup and review replay before resuming sends. [Restore procedure](../../runbooks/releases.md#backup-retention) · [Recovery SQL](../../../scripts/restore-push-audience.sql)

An in-process PostgreSQL-only worker costs one fewer JVM and one fewer Redis process. The separate service adds a deployment and gives us independent sender concurrency and failure isolation during beta. A Redis-only queue would require handling the gap between business commit and enqueue. The durable intent already closes that gap. Start with a three-connection worker pool, one provider batch in flight and a bounded drain. Add a second worker when measured queue age rises under sustained load and primary and provider capacity allow it. Pub/Sub wakes every replica, so compare fan-out and claim queries as replicas grow. Revisit Redis Streams or a competing-consumer broker when that overhead or replay requirements justify the operational cost. [Workstation plan](../in-progress/0001-workstation-beta-and-performance-testing.md#push-sender-qualification)
