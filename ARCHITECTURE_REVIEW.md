# Architecture

The Linux workstation hosts disposable development services and the persistent invited site. They have separate data and credentials. [Client setup](README.md#run-locally) · [Operator guide](docs/runbooks/README.md) · [Diagram sources](docs/diagrams/README.md) · [Earlier reviews](https://github.com/lumx/howuliking-/blob/3d6a930a3177f7632196e9161021f1110ad711e8/docs/archive/architecture-reviews.md)

## Mobile data ownership

[Friends](apps/mobile/src/features/friends/screen.tsx), [friend links](apps/mobile/app/friend/[token].tsx), the [group editor](apps/mobile/src/features/groups/group-editor.tsx) and [notification settings](apps/mobile/app/notifications.tsx) call generated clients with the current session. [Transport](apps/mobile/src/api-transport.ts) enforces origin, credentials and deadlines. A group creation records its retry key before sending. Only a matching receipt can be cleared by a completed request.

[Session state](apps/mobile/src/session-state.tsx) shares one in-flight token exchange per session. A screen visit owns its [feed requests](apps/mobile/src/use-home-feed.ts). The [upload provider](apps/mobile/src/round-upload.tsx) outlives the composer. It checks the original publication key on a queued conflict and persists a receipt before clearing the draft and journal. Cancellation keeps an unpublished draft editable.

[Local writes](apps/mobile/src/serial-queue.ts) run in order within each store. Drafts and ballots order their operations per account so an erasure waits for outstanding writes. Notification settings track each category separately and merge only the category named by the request.

The [root layout](apps/mobile/app/_layout.tsx) keys analytics, uploads, activity and navigation together by account boundary. Local demo screens read the [demo store](apps/mobile/src/demo-runtime.ts) directly. Only round views schedule demo deadlines. Those views check the clock again on foregrounding.

## Isolated backend rewrite

The [primary backend](docs/runbooks/workstation-postgres.md#template-interaction-reads) runs on the existing PostgreSQL database. The 60 application tables store ordered prompts on each template, one interaction per account and edition, and one revocable set of export link hashes. PostgreSQL owns authorization, leases, delivery intents and replay receipts. Redis wakeups remain optional. The API, moderation, notification and privacy processes retain their existing trust boundaries. [Request and storage diagram](docs/diagrams/README.md#local-rewrite)

[V92 scoring](docs/runbooks/workstation-postgres.md#batched-round-summaries-and-read-replicas) gives reads and refreshes one database calculation. Spring still checks access and applies voter visibility thresholds. A zero contributes one answer to the denominator. An unanswered question contributes none. The queue retains its existing transaction and worker locks.

The first members-only friends page returns the owner’s group summary with the roster. Older servers still support the full group read. The privacy worker expands prompts from the template array in stored order. The compatibility view remains available to older workers.

Mobile moderation and export screens use route-local TanStack Query caches. The moderation screen clears its pages on blur or background. Export status checks retain a previous success through transient failures and erase it on access denial. These caches never persist to device storage.

Both Spring profiles register the same 96 OpenAPI operations. Mobile uses V2 for group edits, template visibility and template interactions. Other operations retain their V1 paths. Clients using the [retired operations](docs/runbooks/application-chart.md#v2-api-cutover) require an update. The [isolated profile](docs/runbooks/workstation-benchmarks.md#isolated-rewrite) keeps its own migration history for synthetic tests.

Keep the separate preference table so delivery workers can read preferences without accessing profile fields. Retain distinct text rule revisions, starter rules, image and template observation records and appeal evidence. The checks before store publication and the asynchronous review after public publication have different timing and retention requirements. Keep both. The [measured comparison](docs/runbooks/workstation-benchmarks.md#rewrite-measurements) also supports keeping queued summaries, striped counters and materialized rankings.

## Public beta assessment · 16 December 2026

**Keep registration invite-only until the candidate passes the [public admission checks](docs/runbooks/releases.md#public-admission).** The service boundaries fit a staged beta. The remaining risks are recovery from host loss, the switch in moderation policy and capacity on the exact release. This assessment covers the repository at `303e5f3` and local backend changes. It does not certify the running site.

| Decision | Evidence and remaining work |
| --- | --- |
| Keep one Spring API with separate workers | Each ballot commits with its summary work. Invitations commit with Activity and notification intent. Splitting those writes across services complicates retries and revocation. Keep provider calls outside transactions and monitor the age of pending work in each worker. |
| Keep authorization and consistent reads on the primary | [PrimarySnapshot](privacy-jobs/src/main/java/app/howuliking/PrimarySnapshot.java) sets repeatable read for one transaction on rounds, results, moderation pages and exports. A pooled connection can then serve ordinary writers. Include a paused standby in the [recovery test](docs/adr/in-progress/0001-workstation-beta-and-performance-testing.md#public-beta-release-gate). |
| Qualify recovery independently | Both connectors and API replicas share power, disk and internet. The persistent primary has no standby or WAL archive. [Restore an independent copy](docs/runbooks/production-secrets.md#verify-an-off-host-recovery-set) with delivery disabled, measure downtime and lost writes, then reconcile withdrawals, revocations and erasures. If those losses exceed the agreed budget, add off-host recovery capacity before expanding. |
| Rehearse the public moderation policy | Store checks finish before publication. The [public profile](config/benchmarks/workstation/chart/templates/production.yaml) requires asynchronous review and automatic removal. Content can be visible before review. Verify that behavior is acceptable, exercise outages, holds and appeals, and confirm a staffed reviewer receives the alert and needs MFA. |
| Size the candidate as deployed | The [November trial](docs/adr/in-progress/0001-workstation-beta-and-performance-testing.md#thirty-minutes-with-eight-stalled-uploads) met the target. Its synthetic database and the [December mixed test](docs/runbooks/workstation-resource-budget.md) differ from the persistent installation. Repeat the 30-minute test with the candidate pool limits, two API replicas, stalled uploads and the public worker settings. Include cold starts and queue drain. |

A local synthetic V81 restore on 16 December retained a session revocation and excluded raw analytics and consent from the archive. Replaying current choices retained an active grant and a withdrawal and excluded the deleted account’s grant. This same-host database test leaves independent recovery of the site unverified. The [release preflight](docs/runbooks/releases.md#rehearsal-evidence) now checks measured recovery against approved budgets, moderation results and the candidate’s sustained fault report.

### Public beta reviewer boundary

The [reviewer hostname](apps/moderation/README.md#public-beta-reviewers) carries the moderation and GDPR consoles and their administrative APIs. The connector checks the Access application. Spring validates its signed assertion, maps the reviewer to an allowlisted account and checks account status on the primary. Administrative mutations require CSRF protection. Public admission requires the Access application and evidence of MFA, denial and revocation. The invited single-owner profile stays separate.

The app and identity hosts remain outside this Access policy. Public routing preserves application authentication, including user reports, personal appeals and GDPR self-service. [Origin diagram](docs/diagrams/README.md#cloudflare-origins) · [Running candidate checks](docs/runbooks/releases.md#running-candidate-checks)

### API and query review

The five obsolete GET operations for friends, friend requests, blocks, groups and templates have been removed. The [mobile directory](apps/mobile/src/use-directory.tsx) already uses the corresponding `/page` routes. Read `items` and follow `nextCursor` with the original filters. Fetch `GET /v1/groups/{id}` for ordered member IDs. Older clients need an update before this API rolls out. Keep the ballot summary projection, private media checks before and after storage reads, and durable notification claims. Each protects a specific consistency or access guarantee.

Include a slow analytics destination in the load rehearsal. [ProductAnalyticsExport](backend/src/main/java/app/howuliking/ProductAnalyticsExport.java) releases the primary connection before sending the final batch to Umami. Runs of up to 256 rows return the connection before any batch write. Larger exports stream earlier batches under one snapshot and can still wait on the destination. The destination lock prevents concurrent runs, but each API replica schedules its own hourly full reconciliation. Measure primary pool waits and export duration across a replica restart. If full scans repeat under load, coordinate the last successful reconciliation across replicas. Preserve the revision check after the destination commits so that withdrawals during a run stay queued.

The [audience query](backend/src/main/java/app/howuliking/rounds/RoundService.java) now starts from selected friends and members of groups owned by the sender. It checks friendship, profile, account group, blocks and prior invitations, and counts the eligible set once. Publication checks eligibility again under relationship locks.

| Preview selection | Previous SQL | Revised SQL |
| --- | ---: | ---: |
| One friend | 299.19 ms | 1.05 ms |
| 50 friends | 282.63 ms | 2.98 ms |
| 20-member group plus two overlapping friends | 278.93 ms | 1.81 ms |
| 500-member group over capacity | 337.52 ms | 15.33 ms |

Medians from six warm `EXPLAIN (ANALYZE, BUFFERS, TIMING OFF)` executions per case after two warm-ups. The isolated PostgreSQL 17.12 fixture used V81, one CPU, 768 MiB, JIT off, one owner and 10,000 synthetic friends. The previous over-capacity path includes its second count query. The single-friend plan fell from 77,639 to 98 shared buffer hits. These measurements exclude planning, network, authorization middleware and serialization. They cover this fixture only.

## Development

![Mobile clients and the Linux Compose backend](docs/diagrams/local.png)

Android runs on any supported test host and the iOS Simulator runs on Mac. Both reach the same [Compose stack](compose.yaml). Kratos issues signed sessions and Nginx adds `Cache-Control: no-store` to identity responses. Mailpit catches email. S3Mock stores synthetic media. The fixture sender keeps external delivery disabled.

[OpenAPI](backend/openapi/openapi.yaml) generates the Spring interfaces and Expo client. Use Spring Security for JWT validation, JDBC transactions and PostgreSQL constraints for state changes, and existing MapStruct mappings where they fit. [Contract workflow](docs/development.md#api-contract-and-code-generation)

## Persistent workstation for invited and public releases

![Request paths from the phone and moderator console through Cloudflare to private services](docs/diagrams/cloud.png)

The invited beta runs in k3d on Fedora. The public API and identity hostnames reach Nginx through Cloudflare Tunnel. The moderator console and dashboards require private access. Check the [installed release](docs/runbooks/README.md#existing-persistent-k3d-beta) for replica counts, admission and sender mode.

Two connectors on Fedora serve the same named tunnel. Both use verified HTTPS to reach the Kubernetes ingress and the standalone Umami dashboard proxy. The workstation and its network connection are shared dependencies. [Connector operation](docs/runbooks/README.md#workstation-tunnel-replica) · [Umami dashboard](docs/runbooks/umami.md#owner-dashboard-through-cloudflare)

Both connectors also route a dedicated owner SSH hostname to Fedora’s SSH service through the k3d bridge gateway. Cloudflare Access checks the owner’s identity and the connector validates the application token before forwarding. Fedora handles SSH login separately. [Workstation SSH](docs/runbooks/README.md#workstation-ssh-through-cloudflare)

The [beta signal timer](docs/runbooks/umami.md#existing-beta-k3d-node) reduces standalone Umami logs and container health to fixed service signals on Fedora. Alloy reads the dedicated directory through the k3d storage mount and sends the signals to Loki. Umami retains product analytics separately.

The [infrastructure collector](docs/runbooks/workstation-observability.md#infrastructure-on-the-existing-beta) records host, Docker, Kubernetes and Helm measurements on Fedora. A loopback-only sidecar serves the read-only snapshot to Prometheus. The cluster gains no access to the Docker socket.

### Follow a photo

1. Kratos authenticates the user. Spring validates the session and authorizes the reservation on the primary.
2. The phone sends crop metadata and uploads the detail JPEG through a signed Nginx route. The [photo worker](docs/adr/done/0002-private-beta-photo-storage.md#write-moderate-and-publish) claims the job. The store beta scans each verified upload with private ClamAV before decoding, including legacy thumbnails. It also scans the generated thumbnail. Only the separate FreshClam updater can write to the shared definitions volume.
3. In the [store beta](docs/diagrams/README.md#store-beta-photo-publication), the API upload worker runs OpenModerate, OCR and SingGuard concurrently for each private variant. Only approved images can reach the transaction that commits the round, invitations and Activity. The separate [observation profile](docs/adr/done/0015-private-beta-moderation.md) can publish before review.
4. Spring checks current access for every private read. A push can bring the user back to an item. The app fetches its current state.

### Where the object-storage traffic goes

Keep the signed host, path and headers intact. The invited site accepts staging uploads and [signed Android release downloads](docs/runbooks/android-push-release-check.md#share-the-verified-android-apk) on the API hostname. SeaweedFS validates download signatures and expiry. Photo reads remain private. Workers use a private TLS path to SSD-backed SeaweedFS. The isolated load cluster uses Nginx on 18443 and a separate worker path on 8445 so tests can stall storage independently. A Hetzner move requires separate provider qualification. [Media contract](docs/media.md) · [Storage configuration](backend/src/main/java/app/howuliking/media/MediaStorageConfiguration.java)

With [storage callbacks](docs/runbooks/application-chart.md#internal-upload-webhook) enabled, SeaweedFS sends staging events directly to the API pod on an isolated port. A free worker claims the reservation in PostgreSQL. Busy workers drain due rows after releasing capacity. The durable sweep covers lost notifications. Redis remains outside the upload dispatch path.

### Database ownership and recovery

| Store | Responsibility |
| --- | --- |
| Application PostgreSQL | Flyway migrates the direct primary. The API and workers use separate pools through PgDog. Business writes, Activity and notification intent commit together. [Senders](docs/adr/done/0005-push-notification-service.md#event-lifecycle) claim work and recheck authorization. Redis wakes Firebase delivery and review workers. Polling covers missed signals. The subscriptions-only sender has no Redis route. |
| Identity | Kratos owns sessions, credentials and migrations. [Store review](docs/diagrams/README.md#store-reviewer-sign-in) uses a separate admin-only identity schema in the same deployment. The API binds review groups to primary account records. On [sign-out recovery](docs/diagrams/README.md#previous-session-revocation), Spring checks ownership via private ingress and commits API denial on the primary before disabling the provider session. It uses a separate database on the shared primary. Local Compose uses SQLite for identity. |
| Crash reports | [GlitchTip](docs/runbooks/application-chart.md#glitchtip-crash-reporting) has a separate database on the shared primary and a retained symbol volume. Public ingress accepts opted-in envelopes. Dashboard and symbol upload stay private. |
| Product measurement | [Umami](docs/runbooks/umami.md#live-beta-export) has an independent PostgreSQL instance, volume and backups. The API reconciles consented events over private TLS. Keep synthetic and live collectors separate. |

The persistent [application primary](docs/runbooks/workstation-postgres.md) has no standby or WAL archiving. Restore matching identity, app, keys and media together. Reconcile later revocations, deletions and consent changes before delivery resumes. [Recovery procedures](docs/runbooks/production-secrets.md)

### Privacy job ownership

The API authorizes and records requests. The archive worker builds ZIPs under a lease. The maintenance worker erases accounts, delivers mail and removes expired archives. [Worker rollout and monitoring](docs/runbooks/gdpr-requests.md#gdpr-workers)

## Deployment and capacity

![Helm values, secret synchronization, direct migration and rollout](docs/diagrams/beta-deployment.svg)

The application chart manages workloads. With production observability enabled, the moderation worker sends sampled review spans to Alloy over OTLP/HTTP on port 4318. Alloy filters attributes and samples traces before forwarding them to Tempo. Grafana Live uses the authenticated Nginx route at `/api/live/ws`. The data namespace, connector, mounts and host GPU service have independent lifecycles. [Chart inputs](docs/runbooks/application-chart.md) · [Secrets and rollback](docs/runbooks/production-secrets.md)

The single OpenBao member stores encrypted Raft data on a retained claim. ESO reads its normal Service and updates Kubernetes Secrets every five minutes. Running workloads can continue with cached credentials across a seal. The [health checks](docs/runbooks/workstation-observability.md#openbao-and-credential-health) distinguish the client path, member response and downstream readiness. [Restart recovery](docs/runbooks/production-secrets.md#restart-recovery) retains manual key custody.

Redis TLS can use a separate credential bundle managed by External Secrets Operator. The chart can synchronize it before switching the listener and clients. The legacy Redis Secret remains available for rollback. [Workstation Redis](docs/configuration.md#workstation-redis)

![Host resources shared by the two clusters and host services](docs/diagrams/beta-capacity.svg)

The 10 December snapshot shows two API replicas and 22.345 CPUs requested across both clusters on one machine. Account for their combined requests and host workloads. Use the [dated resource inventory](docs/runbooks/workstation-resource-budget.md) and [monitoring guide](docs/runbooks/workstation-observability.md) to compare reservations with usage.

## Capacity tests

![One or two application pods in the isolated Linux cluster](docs/diagrams/kubernetes.png)

Compare one and two Linux API pods under identical load. Test replica lag, primary recovery and worker takeover only in the [disposable environment](docs/runbooks/workstation-benchmarks.md).

### Optional comparison with native Java on the MacBook

Leave `nativeHost` empty unless the user specifically requests the [split-host experiment](docs/archive/split-host-rehearsal.md).

[Archived Mac comparison](docs/diagrams/workstation.png)
