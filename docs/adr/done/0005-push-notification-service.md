# 0005 — Push notification service and device fan-out

**Accepted on 23 November 2026.** The API produces durable recipient events. A separate Spring Boot service resolves subscriptions, prepares private device messages and sends them through Firebase. Use one Redis instance per environment for both wake-ups and subscription caching. Start with one sender for the 100-user beta. Qualify capacity on the workstation before increasing concurrency.

**Done · implementation reviewed 28 November 2026.** PostgreSQL owns recipient intents, device claims and eligibility. Redis accelerates wake-up and subscription lookup. The sender tests cover competing workers, mixed provider outcomes, token rotation, expired claims, Redis loss and logical restore. A signed Android phone received real notifications and opened the authorized ballot from background and cold starts. [Queue integration tests](../../../notification-service/src/test/java/app/howuliking/notifications/PushQueueTest.java) · [Handset results](../../runbooks/extended-device-rehearsal.md#results-and-exit)

External delivery stays disabled in the first public beta. Capacity, device and hosted checks are tracked below.

- **Capacity.** On 29 November both worker counts passed all 24 immediate, delayed and degraded-cache trials. Each trial recorded at least 1,000 warm full batches. The highest local P96 was 258.215 ms. [ADR 0001 workload](../in-progress/0001-workstation-beta-and-performance-testing.md#push-sender-qualification)
- **Devices.** Record secure-lock arrival, delivery to two physical installations, same-install rotation, fully offline sign-out and signed iPhone APNs. [ADR 0008 facilitator matrix](../todo/0008-beta-user-testing-and-release-evidence.md#device-checks-that-need-a-facilitator)
- **Hosted operation.** Verify target-host authenticated scrapes, trace links, staffed alert delivery and recovery. Run the isolated Android rehearsal and restore the zero-sender baseline. [ADR 0013 commissioning](0013-workstation-acceptance-and-store-review.md)

## Architecture

```mermaid
flowchart LR
    Phone["Opted-in phone"] -->|Register FCM token or change settings| API["Spring API"]
    API -->|Commit business change, Activity and intent| PG[("PostgreSQL primary")]
    API -.->|After commit · batch ID| Redis[("Redis · Pub/Sub and subscription cache")]
    Redis -.->|Wake sender| Worker["Notification service"]
    Worker -->|Resolve cached installation IDs| Redis
    Worker -->|Recover intents, refill cache, claim and authorize| PG
    Worker -->|Up to 25 personalized messages| FCM["Firebase Cloud Messaging"]
    FCM -->|Android or APNs| Phone
    Worker -->|Commit per-device outcomes in batches| PG
    Phone -->|Tap · fetch current authorized state| API
    API -->|Primary queue age and Redis hint counters| Prom[Prometheus]
    Worker -->|Private scrape · local time, provider wait and outcomes| Prom
    Redis -->|Server statistics| Exporter[Private Redis exporter]
    Exporter -->|30 s scrape| Prom
    Worker -->|Structured logs and linked spans| Alloy[Alloy]
    Alloy --> Loki[Loki]
    Alloy --> Tempo[Tempo]
    Prom --> Grafana[Grafana]
    Loki --> Grafana
    Tempo --> Grafana
```

| Module | Owns |
| --- | --- |
| `backend` | Authentication, consent and registration APIs, domain changes, Activity, schema migrations and the after-commit publisher |
| `notification-events` | Shared, versioned wake-up contract and supported notification kinds. Both applications compile against the same Java type. |
| `notification-service` | Redis listener and subscription cache, durable intent expansion, delivery claims, eligibility checks, provider configuration and acknowledgements |

The Maven reactor builds all three projects with Java 25 and a common Spring Boot parent. The sender has no public HTTP endpoint. Its Firebase client is a singleton. Only the deployed sender needs Firebase credentials. [Maven build](../../../pom.xml) · [Event contract](../../../notification-events/src/main/java/app/howuliking/events/NotificationEvent.java) · [Local Compose](../../../compose.yaml)

## Subscriptions-only worker hardening

Chart 0.15.3 runs the worker container as non-root with all Linux capabilities dropped, privilege escalation disabled and the runtime-default seccomp filter. The invited subscriptions-only pod may reach cluster DNS over UDP/TCP 53, same-namespace PgDog on TCP 6432, Redis on TCP 6379, and Alloy on TCP 4318 when production observability is enabled. The policy selects the subscriptions-only pod label so a separately configured Firebase sender keeps its provider connectivity.

On 29 November 2026, the labeled disposable workstation namespace ran a temporary pod with the rendered production controls, the subscriptions-only image (configuration `39529af394d40af0`), and synthetic connections. The process reported a nonzero UID, zero effective capabilities, no-new-privileges and an active seccomp filter. Readiness passed. A seeded dirty revision reached Redis with the expected value and cleared on the primary. Connections to PgDog, Redis and Alloy succeeded. Direct PostgreSQL, Kratos admin and PgDog metrics connections failed from the hardened pod and succeeded from the control worker. Earlier setup attempts used an older fixture binary and an unavailable local digest reference. The passing run used the verified release binary already imported into the disposable node.

The test pod, test policy, scratch schema and cache entry were removed. The packaged chart and its Firebase render passed verification. Applying the chart to the invited site remains a future rollout. [Dependency dispositions](../../public-beta-security-review.md#candidate-worker-and-dependency-triage--29-november-2026)

## Event lifecycle

1. An opted-in installation obtains an FCM registration token after OS permission and registers it through the authenticated API. Each account can have several installations. The API owns registration, token rotation, session revocation and account deletion. Binding expiry is capped at the signed provider session end and 30 days after registration. Both fan-out and dispatch enforce expiry. Renewing an expired binding starts a new audience and discards queued deliveries for the old one. Device tokens stay on the primary. Private friend and round messages target individual registrations.
2. The API commits each distinct recipient's Activity and, when push and its category are enabled, one intent in the domain transaction. A broadcast to 100 recipients creates at most 100 intents regardless of device count. A duplicate mutation that creates no Activity creates no intent. Rollback discards the domain change, Activity and intent together. Activity remains available with push disabled.
3. After commit, Spring schedules a small Redis publication off the request thread. The channel is `howuliking.notification.ready.v1` and its UTF-8 payload is a batch UUID. The primary stores recipient, kind and entity through the Activity reference. The message carries no token, names or round content. Incompatible changes get a new channel version. A crash before publish, a disconnected listener or a full publisher buffer leaves the committed intent recoverable. Redis Pub/Sub delivers a signal only to connected subscribers. [Activity writer](../../../backend/src/main/java/app/howuliking/activity/ActivityWriter.java) · [Publisher](../../../backend/src/main/java/app/howuliking/activity/NotificationPublisher.java) · [Redis delivery semantics](https://redis.io/docs/latest/develop/pubsub/#delivery-semantics)
4. A signal wakes the sender. An indexed poll also scans pending work every 15 seconds by default. The worker reads up to 100 recipient intents and their primary subscription revisions, performs one Redis multi-get and bulk-loads misses. It expands eligible installation IDs into unique `(activity_id, device_id)` jobs and removes the expanded intents in one SQL statement. A competing worker skips intents already locked. An intervening revision change leaves the affected intent for another pass.
5. The worker claims up to 25 due jobs with a two-minute lease, fetches current eligibility and tokens in one query and releases the connection. It constructs the messages, calls the provider and matches each ordered result to its own job. The worker first acknowledges accepted, skipped, permanently rejected and exhausted jobs in one claim-guarded delete. It schedules transient failures together in one update and then handles confirmed unregistrations individually. Each retry gets its own jitter. Six recorded transient responses exhaust a delivery. A crash before recording an outcome leaves the attempt count unchanged and the lease available for recovery until the event expires. A worker can process up to eight full batches per wake and yields when both pages are partial or a transient failure requires backoff. The recovery poll also resumes deliveries created by the previous API version. [Intent expansion](../../../notification-service/src/main/java/app/howuliking/notifications/IntentFanout.java) · [Claim and eligibility queries](../../../notification-service/src/main/java/app/howuliking/notifications/PushQueue.java)

## Settings and event-time audience

Redis stores a revision, category mask and installation IDs under a per-account key for 24 hours. It also caches empty lists. Multiple misses use one primary lookup and pipelined cache fills. A primary revision accompanies every intent lookup. A mismatched or malformed entry takes the miss path. A failed Redis call opens a short 15-second backoff during which the worker resolves subscriptions directly from PostgreSQL.

Database triggers rotate the affected account revision in the same transaction as a change to an account, its notification preferences, diagnostics settings or installation registration. Ownership transfers update both owners. Device deletes cover opt-out, revoked sessions, invalid tokens and account cleanup. Idempotent writes leave the revision in place. A bounded reconciliation pass refreshes dirty entries, including changes made while Redis or the sender was offline. Any reader encountering an older revision refreshes immediately. The cache contains only the fields needed to resolve push subscriptions. Settings local to a phone stay on that phone. [Schema and triggers](../../../db-migrations/src/main/resources/db/migration/V26__notification_intents.sql) · [Subscription cache](../../../notification-service/src/main/java/app/howuliking/notifications/SubscriptionCache.java)

A phone must have a registration visible to the transaction snapshot captured when the API wrote the intent. Each registration carries its creating PostgreSQL transaction ID. Rebinding an installation to another account or session starts a new registration lifetime and clears pending deliveries for the previous binding. Rotation within the same binding preserves eligibility and uses the current token. A registration from before session binding stays eligible until rebound or removed. On session revocation, the API also withdraws that account's unbound legacy registrations, because their originating session cannot be identified. Other session-bound phones keep their subscriptions. This rule also handles a registration transaction that started before the event and committed afterwards. [PostgreSQL snapshot visibility](https://www.postgresql.org/docs/17/functions-info.html#FUNCTIONS-PG-SNAPSHOT)

Immediately before provider handoff, the primary checks the current owner, subscription, category, visible Activity, pending invitation or friend request as applicable, and expiry. Moderation, blocks and deleted accounts flow through Activity visibility. A device can change state after the handoff. Tapping always opens an authenticated route that reads the current state. The payload contains generic copy, kind, opaque destination ID and logical dispatch ID.

## Firebase batching, expiry and retries

| Existing kind | Copy or audience | Deadline |
| --- | --- | --- |
| `ROUND_INVITE` | Generic invite for each eligible invitee installation | Earlier of round close and seven days after creation |
| `FIRST_BALLOT` | First vote on the host's round | 24 hours |
| `ROUND_CLOSED` | Voting ended on the host's round | 24 hours |
| `FRIEND_REQUEST`, `FRIEND_ACCEPTED` | Generic friendship update | 24 hours |

Use one copy template per kind and personalize routing and dispatch data per installation. Java Admin SDK `sendEach` accepts up to 500 different messages and makes an HTTP call for each. It preserves input order in its responses. Grouping 25 messages amortizes our claim, eligibility read, acknowledgement and client overhead. FCM topics suit a common message for a subscriber group. Direct targeting preserves private eligibility, per-installation retries and individual routing data. Set Android TTL to the remaining lifetime and APNs expiration to the original absolute deadline on every attempt. [Firebase Java Admin SDK](https://firebase.google.com/docs/reference/admin/java/reference/com/google/firebase/messaging/FirebaseMessaging#sendEach(java.util.List%3Ccom.google.firebase.messaging.Message%3E)) · [Message lifespan](https://firebase.google.com/docs/cloud-messaging/customize-messages/setting-message-lifespan) · [Firebase gateway](../../../notification-service/src/main/java/app/howuliking/notifications/FirebasePushGateway.java)

FCM `UNREGISTERED` retires a registration only while the device, account, sent token and delivery claim still match. If the same installation rotated its token during the call, release the job for immediate reauthorization and retry with its current token. `INVALID_ARGUMENT` ends that message. `SENDER_ID_MISMATCH` preserves the registration and uses bounded backoff. The worker logs an aggregate count for that error so an operator can check the sender credentials and the Firebase project embedded in the build. [Firebase error codes](https://firebase.google.com/docs/cloud-messaging/error-codes)

Logical dispatch IDs are deterministic per Activity and installation. Duplicate hints, simultaneous claims and stale acknowledgements cannot create a second queue identity. If the worker dies after FCM accepts a message and before acknowledgement commits, the lease eventually expires and a retry can produce a second visible alert. The Android notification tag and APNs collapse identifier reuse the dispatch ID to coalesce replaceable alerts where supported. FCM acceptance and handset presentation are separate events. Provider retries and timeouts must fit the lease budget under load.

The API currently emits the first ballot event. A phone observing those pushes cannot reconstruct every friend's vote count, especially after a missed push or a change in invitees. The authenticated results screen can derive completion from its latest authoritative counts using `votedCount == invitedCount`. If completion copy is wanted on a background alert in a future release, the server can select that copy from committed counts for a qualifying send. A last-vote trigger would be a product change. This rollout carries existing kinds only.

## Analytics and sender performance

With product measurement enabled, the worker prepares a receipt for each consented dispatch. A successful provider response and matching claim acknowledge the job and mark the receipt accepted in one database statement. Retries keep the dispatch ID. The exporter runs outside delivery. Both services use the same collection flag, off by default. The authenticated tap and matching-ballot path use the same API-issued Umami analytics ID as other product actions. [Beta implementation and rollout plan](../todo/0006-beta-product-analytics.md#4-add-push-attribution-for-a-qualified-cohort) · [Attribution examples](../../beta-analytics-research.md#push-notification-analytics) · [Firebase reporting coverage](https://firebase.google.com/docs/cloud-messaging/understand-delivery)

Target **P96 ≤ 500 ms of local sender processing per full 25-device batch**. Start the monotonic clock before intent expansion and stop after committing outcomes. Subtract the timed provider call and report that duration separately. Workstation debug logging emits the batch size, eligible and accepted counts and the two durations in microseconds. Also measure API write latency, queue age, accepted devices per second, pool wait, CPU and memory for Redis and the worker together. The Linux fixture passed this target in all 24 measured trials on 29 November. [Workload and pass criteria](../in-progress/0001-workstation-beta-and-performance-testing.md#push-sender-qualification)

## Operating the sender

Prometheus scrapes each configured replica every 15 seconds. The API measures the oldest unexpanded intent and most overdue claimable device job on the primary once per minute. An active lease or scheduled retry becomes overdue only after its due time. The API also counts Redis hints delivered to a subscriber, sent without subscribers, discarded when the publisher is full, or lost when Redis is unavailable. These signals explain when delivery has fallen back to polling. [Push notification delivery dashboard](../../../config/observability/dashboards/push-delivery.json)

The sender records completed local batch duration by full or partial size, provider wait, attempted device outcomes, cache lookup results and failures by stage. A failed settlement increments a failure counter and leaves the lease recoverable. It contributes no successful batch timing. An accepted send can count again after a crash before acknowledgement. For low-volume beta traffic, read the completed batch count alongside the latency estimate. The exact 500 ms histogram bucket gives the share within budget across replicas. [Prometheus histograms](https://prometheus.io/docs/practices/histograms/)

Use the linked **Redis health and capacity** dashboard to compare server reachability, allocator memory and its eviction limit, RSS, CPU, clients, command and network throughput, keyspace hits, misses, expirations and evictions. These are instance-wide statistics. Pub/Sub clients include every subscribed application sharing Redis. Prometheus stores aggregate series from one private exporter per monitored instance. The exporter runs with key inspection and the arbitrary-target scrape endpoint disabled. [Redis dashboard](../../../config/observability/dashboards/redis-health.json) · [Redis INFO fields](https://redis.io/docs/latest/commands/info/) · [Pinned exporter](https://github.com/oliver006/redis_exporter/blob/v1.96.0/README.md)

On **Push notification delivery**, a wake-up records its source (`hint` or `poll`) and whether it consumed work, found an empty queue, coalesced while busy, or failed. A full hint callback buffer also counts as coalesced. Expansion counts durable recipient intents consumed, including those with zero eligible installations. Claims count leased device jobs, including retries. The source identifies the trigger running the drain. One drain can pick up other pending batches. During a Redis outage, rising poll claims and a steady queue age show that the primary is keeping delivery moving.

The service times each batched subscription read and pipelined fill, including failed calls. Compare P96 with call volume, failures and `unavailable` account lookups. During the 15-second retry backoff, the service can resolve many accounts on the primary after one failed Redis call. Server keyspace hits include stale revisions that the sender treats as misses. These meters reuse existing operations and add no cache or database queries.

The API writes its current server-generated trace and span IDs alongside the intent. Fan-out copies them to each device job and retries keep them. A nonempty claim starts a fresh consumer trace linked to the distinct valid origins in that batch. A provider child span covers the send. Pre-V27 jobs and work created without a trace still dispatch. Redis wake-ups and handset payloads keep their existing format. Queue rows release the diagnostic fields when settled. API and worker traces can be sampled independently. [OpenTelemetry span links](https://opentelemetry.io/docs/specs/otel/trace/api/#link)

To investigate a reported action, copy the API response’s `X-Trace-ID` into the Loki Explore query below. Expand a matching batch or failure and follow **Trace** to its worker trace in Tempo. Compare the provider child with the local duration in the log. One API request can appear in several batches or retries. For a round published after photo processing, the immediate producer is the photo publication span. Follow the worker’s origin link to the photo trace and its link to the original upload reservation. Alloy retains errors and traces of at least 750 ms, then samples 10% of healthy traces. Local Loki keeps the operational records for 14 days. The invited workstation keeps them for 90 days. Tempo retains traces for 72 hours.

```logql
{job="notifications"} |= "<API trace ID>"
```

| Signal | Operator action |
| --- | --- |
| Redis or exporter unavailable for two minutes | Check both reachability series. An exporter scrape failure leaves server health unknown. If the exporter is reachable and reports Redis down, check its Redis endpoint, authentication and server health, then confirm poll claims and primary queue age. |
| Redis above 90% of configured maxmemory with recent evictions for five minutes | Compare evictions with expirations, sender cache misses, fill time and primary load. This warning requires a positive memory cap. A high RSS alone does not trigger it. |
| Configured sender scrape down for two minutes | Check the process, private target and bearer token. Probe liveness and readiness from the service network. Readiness requires a writable primary with V28. Redis and Firebase have independent failure signals. |
| Work more than two minutes overdue for two minutes | Check API KPI availability, worker failures and pool wait. Rising intent age points to expansion. Rising delivery age points to claims or dispatch. Check provider time, retries and worker capacity before adding a replica. |
| Repeated worker exceptions, provider retries or terminal rejections | The early retry warning requires five retry outcomes in five minutes and a retry share above 20%. Inspect the matching trace and structured failure fields. For `SENDER_ID_MISMATCH`, check the credential project against the app build. For sustained provider trouble, pause the senders and let the primary retain pending work until expiry. |
| Fewer than 96% of full batches within 500 ms | The beta warning requires at least 25 estimated full batches over 15 minutes and a two-minute sustained breach. Inspect queue/cache work, CPU, heap and database contention. Use the workstation’s 1,000 warm batches per condition for release qualification. |

Before enabling a hosted sender, verify the private probes, every replica’s scrape target, a retained fixture trace and the operator’s alert destination. The local alert receiver is a test sink. Keep external Firebase delivery disabled for the initial beta. Use ADRs 0001, 0008 and 0013 above to qualify a later rollout. [Signed Android release check](../../runbooks/android-push-release-check.md) · [Enable monitoring locally](../../../README.md#notification-service-monitoring) · [Alert rules](../../../config/observability/alerts.yaml)

## Deployment, recovery and scaling

On the workstation, qualify real FCM on the physical Android using one dedicated native MacBook sender and separate synthetic accounts. Use the iPhone Simulator as the second account. Synthetic bulk dispatch uses the fixture installation. The production profile starts with zero sender replicas. [Provider rehearsal](../../runbooks/workstation-benchmarks.md#physical-android-and-iphone-simulator)

The API and sender initially share the application database through PgDog. Kratos owns a separate database and login, and Umami owns its own PostgreSQL installation. Benchmark one and two sender processes with the API count fixed. If notification history and delivery writes begin to constrain the primary, move sender-owned delivery state and history to a separate database. Keep the transactional outbox with the API and use idempotent handoff and replay before cutting over. [Database ownership and recovery](../../../ARCHITECTURE_REVIEW.md#database-ownership-and-recovery)

Apply Flyway through V28 against the primary before starting the new API or worker. Pause older in-process Firebase workers during cutover. Select the sender profile explicitly. Local Compose sets `local` for the fixture. If an eligible token lacks the synthetic prefix, the fixture stops that batch before returning any provider outcomes and leaves the jobs recoverable. A hosted sender requires `dev` or `prod`, the worker enable flag and Firebase credentials. A missing or conflicting delivery profile fails startup before the worker can claim work. Start the new sender, then enable API enqueueing. Existing durable device jobs drain under the new worker. Keep one private Redis instance per environment with bounded memory and evictable keys. Cache data is reconstructible and Pub/Sub has no replay log. In hosted environments use restricted credentials, private network access and TLS where required. Route all worker reads and writes to the primary.

On a normal stop the sender stops claiming new pages and waits up to 45 seconds for its active page to acknowledge outcomes before Spring closes callbacks and the database pool. Compose grants 60 seconds to exit. Configure the same grace period on hosted instances. An interrupted or timed-out shutdown emits `Push shutdown incomplete`. An unsettled lease remains available for recovery, with the same duplicate-delivery window as a crash.

For rollback, stop the new producers first. Let the new worker expand remaining intents and settle in-flight sends before returning delivery ownership to the old sender. Keep the additive schema in place. To pause all external delivery, stop sender instances. Disabling API push prevents new intents and some registration operations. Pending jobs retain their deadlines while workers are stopped.

For a logical database restore, keep producers and senders stopped. Restore the full schema and data, then run the recovery SQL on the restored primary before admitting any new application writes. On V28 and later it first removes expired bindings and their dependent jobs. It expands pending intents against the two source-cluster values, preserves surviving device jobs and retry state, and marks surviving registrations as predating the first new event. These steps apply when moving data with `pg_dump` and `pg_restore`. Physical recovery preserves the cluster transaction history. A backup can also contain a job accepted after the backup was taken. Reconcile consent withdrawals, session revocations and account deletions since the backup and review replay before resuming sends. [Restore procedure](../../../README.md#backup-retention) · [Recovery SQL](../../../scripts/restore-push-audience.sql)

An in-process PostgreSQL-only worker costs one fewer JVM and one fewer Redis process. The separate service adds a deployment and a cache consistency check, and gives us independent sender concurrency and failure isolation during beta. A Redis-only queue would require handling the gap between business commit and enqueue. The durable intent already closes that gap. Start with a three-connection worker pool, one provider batch in flight and a bounded drain. Add a second worker when measured queue age rises under sustained load and primary and provider capacity allow it. Pub/Sub wakes every replica, so compare extra claim and cache reads as replicas grow. Revisit Redis Streams or a competing-consumer broker when that overhead or replay requirements justify the operational cost. [Workstation plan](../in-progress/0001-workstation-beta-and-performance-testing.md#push-sender-qualification)
