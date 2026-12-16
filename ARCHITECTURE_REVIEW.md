# Architecture

The Linux workstation hosts disposable development services and the persistent invited site. They have separate data and credentials. [Client setup](README.md#run-locally) · [Operator guide](docs/runbooks/README.md) · [Diagram sources](docs/diagrams/README.md) · [Earlier reviews](https://github.com/lumx/howuliking-/blob/3d6a930a3177f7632196e9161021f1110ad711e8/docs/archive/architecture-reviews.md)

## Development

![Mobile clients and the Linux Compose backend](docs/diagrams/local.png)

Android runs on any supported test host and the iOS Simulator runs on Mac. Both default to the [Cloudflare route](#persistent-workstation-for-invited-and-public-releases). The diagram above applies only to undeployed backend changes tested with `MOBILE_BACKEND=local` against the [Compose stack](compose.yaml). Kratos issues signed sessions and Nginx adds `Cache-Control: no-store` to identity responses. Mailpit catches email. S3Mock stores synthetic media. The fixture sender keeps external delivery disabled.

[OpenAPI](backend/openapi/openapi.yaml) generates the Spring interfaces and Expo client. Use Spring Security for JWT validation, JDBC transactions and PostgreSQL constraints for state changes, and existing MapStruct mappings where they fit. [Contract workflow](docs/development.md#api-contract-and-code-generation)

## Mobile state and recovery

Expo Router screens call feature hooks. The hooks use the [generated client and transport](apps/mobile/src/api.ts) for authenticated requests. When changing a flow, start with the owner of the state that must survive a retry.

| State | Owner | What a change must preserve |
| --- | --- | --- |
| Sign-in and renewal | [Session provider](apps/mobile/src/session-state.tsx) and [authentication lifecycle](apps/mobile/src/session-auth.ts) | A delayed restore or token refresh must never replace a newer sign-in. Switching accounts rebuilds the data provider. |
| Directories and template discovery | [Account-scoped TanStack Query client](apps/mobile/src/directory-query.ts) and [directory synchronization](apps/mobile/src/directory-sync.ts) | Readers of the same live query share a poll timer. Backgrounding pauses work, reconnect refreshes relationships, and the last focused reader releases the directory request. |
| Private feed and voting | [Feed expiry](apps/mobile/src/features/feed/use-feed-expiration.ts) and [round recovery](apps/mobile/src/features/rounds/detail/use-round-recovery.ts) | Recheck access before showing expired private data. Preserve zero as an answered ballot. |
| Publishing | [Upload journal](apps/mobile/src/features/rounds/round-upload-journal.ts), [view reducer](apps/mobile/src/features/rounds/round-upload-state.ts) and [execution hook](apps/mobile/src/features/rounds/use-round-upload-execution.ts) | Reconcile the original job after a lost response. Preserve the draft during audience review. Skip orphan cleanup when a durable record cannot be decoded. |

[Private image downloads](apps/mobile/src/media-download.ts) share an in-flight stream only when the session, asset, variant and share context match. The last reader releases the temporary file. A later mount checks access again. React Native Image displays the file and Skia renders the editor layers. A caption drag must leave unchanged ink and prepared text alive until their own previews are replaced or unmounted.

## Persistent workstation for invited and public releases

![Request paths from the phone and moderator console through Cloudflare to private services](docs/diagrams/cloud.png)

The invited beta runs in k3d on Fedora. The public API and identity hostnames reach Nginx through Cloudflare Tunnel. The moderator console and dashboards require private access. Check the [installed release](docs/runbooks/README.md#existing-persistent-k3d-beta) for replica counts, admission and sender mode.

Two connectors on Fedora serve the same named tunnel. Both use verified HTTPS to reach the Kubernetes ingress and the standalone Umami dashboard proxy. The workstation and its network connection are shared dependencies. [Connector operation](docs/runbooks/README.md#workstation-tunnel-replica) · [Umami dashboard](docs/runbooks/umami.md#owner-dashboard-through-cloudflare)

### Follow a photo

1. Kratos authenticates the user. Spring validates the session and authorizes the reservation on the primary.
2. The phone sends crop metadata and uploads the detail JPEG through a signed Nginx route. The [photo worker](docs/adr/done/0002-private-beta-photo-storage.md#write-moderate-and-publish) claims the job. The store beta scans each verified upload with private ClamAV before decoding, including legacy thumbnails. It also scans the generated thumbnail. Only the separate FreshClam updater can write to the shared definitions volume.
3. In the [store beta](docs/diagrams/README.md#store-beta-photo-publication), the API upload worker runs OpenModerate, OCR and SingGuard concurrently for each private variant. Only approved images can reach the transaction that commits the round, invitations and Activity. The separate [observation profile](docs/adr/done/0015-private-beta-moderation.md) can publish before review.
4. Spring checks current access for every private read. A push can bring the user back to an item. The app fetches its current state.

### Where the object-storage traffic goes

Keep the signed host, path and headers intact. The invited site accepts staging uploads on the API hostname. Workers use a private TLS path to SSD-backed SeaweedFS. The isolated load cluster uses Nginx on 18443 and a separate worker path on 8445 so tests can stall storage independently. A Hetzner move requires separate provider qualification. [Media contract](docs/media.md) · [Storage configuration](backend/src/main/java/app/howuliking/media/MediaStorageConfiguration.java)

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

Redis TLS can use a separate credential bundle managed by External Secrets Operator. The chart can synchronize it before switching the listener and clients. The legacy Redis Secret remains available for rollback. [Workstation Redis](docs/configuration.md#workstation-redis)

![Host resources shared by the two clusters and host services](docs/diagrams/beta-capacity.svg)

The 10 December snapshot shows two API replicas and 22.345 CPUs requested across both clusters on one machine. Account for their combined requests and host workloads. Use the [dated resource inventory](docs/runbooks/workstation-resource-budget.md) and [monitoring guide](docs/runbooks/workstation-observability.md) to compare reservations with usage.

## Capacity tests

![One or two application pods in the isolated Linux cluster](docs/diagrams/kubernetes.png)

Compare one and two Linux API pods under identical load. Test replica lag, primary recovery and worker takeover only in the [disposable environment](docs/runbooks/workstation-benchmarks.md).

### Optional comparison with native Java on the MacBook

Leave `nativeHost` empty unless the user specifically requests the [split-host experiment](docs/archive/split-host-rehearsal.md).

[Archived Mac comparison](docs/diagrams/workstation.png)
