# Architecture

The Linux workstation hosts two separate environments. Development uses disposable Docker Compose services and synthetic data. The invited site runs persistent workloads in k3d. [Setup](README.md#run-locally) · [Operator guide](docs/runbooks/README.md) · [Diagram sources](docs/diagrams/README.md) · [Earlier reviews](docs/archive/architecture-reviews.md)

## Current architecture

### Development

![Mobile clients and the Linux Compose backend](docs/diagrams/local.png)

Android can run on any test host. The iOS Simulator runs on Mac. Connect to the workstation through existing private access. ADB reverse maps ports on the Android host. [Client routing](README.md#connect-a-local-client)

Nginx adds `Cache-Control: no-store` to Kratos responses. Spring verifies the signed token and checks resource access. Flyway connects directly to the primary. PostgreSQL owns ballots, Activity, device bindings and delivery state. Redis wakes workers. Development uses S3Mock, Mailpit and a fixture sender. [Media processing](docs/media.md) · [Notification service](docs/adr/done/0005-push-notification-service.md)

### Persistent workstation for invited and public releases

The production chart supports one to three Spring API replicas and one notification-service replica on the single-node Fedora K3s cluster. It defaults to one replica of each. The persistent beta has enabled Firebase delivery for opted-in devices. Its disposable rehearsal occupies a second cluster on the same host. Read the installed revision and sender mode before operating either environment. [Operator flows](docs/runbooks/README.md) · [Application chart](docs/runbooks/application-chart.md)

![Request paths from mobile and the moderator desktop through Cloudflare, the tunnel and NGINX to identity, API, storage and model services](docs/diagrams/cloud.png)

With `production.crashReporting.enabled`, iOS and Android can send opted-in crash reports through the Cloudflare API hostname. Nginx passes envelope POSTs to the private GlitchTip service. GlitchTip uses a dedicated PostgreSQL database and retained debug-symbol volume. The owner opens the issue dashboard through Cloudflare Access and OIDC. Symbol uploads also have a private workstation path. [GlitchTip Helm and edge configuration](docs/runbooks/application-chart.md#glitchtip-crash-reporting)

**Follow a photo from the phone to publication.**

1. The app signs in through `howuliking-auth.zhaveli.com`. Cloudflare forwards the request through the workstation’s outbound tunnel. The connector verifies the certificate on the NGINX origin. Kratos uses its own database on the PostgreSQL primary. Spring validates the resulting signed token on API requests.
2. Spring authorizes the upload. The app supplies crop metadata and uploads the detail JPEG through a signed Nginx route to private SeaweedFS. The backend generates the thumbnail. Older clients can send both variants. Spring checks the viewer’s current access on every read.
3. A worker claims the job on the primary. Storage operations happen outside the transaction. Publication commits the round, invitations, Activity and a pending observation. A separate worker records OpenModerate, OCR and SingGuard results for owner review. The invited site keeps validated content available while review is pending. [Moderation decision](docs/adr/done/0015-private-beta-moderation.md)

**Helm deployment and ownership**

![Helm values, service secret synchronization, direct Flyway migration and application rollout](docs/diagrams/beta-deployment.svg)

The values chain supplies the deployment profile, invited-site policy and private site overrides. On a fresh site, `production.secretsOnly=true` installs the credential infrastructure first. The deployment script waits for eight baseline credential bundles, applies the image digest overlays, and runs Flyway against the direct primary before workload rollout. It then waits for the ExternalSecrets selected by the release, including the provider credential in Firebase mode. Kratos runs its identity migration separately. PostgreSQL in `howuliking-beta-data`, the host connector, mounts and GPU service have their own lifecycles. The API commits Activity in PostgreSQL and serves the mobile inbox. In Firebase mode the separate notification service uses the primary to resolve subscriptions and claim queued work, and uses Redis for wake-ups. The subscriptions-only mode serves private health and metrics with external delivery disabled. [Editable deployment graph](docs/diagrams/beta-deployment.dot) · [Deployment command](scripts/workstation-deploy) · [Chart and site settings](docs/runbooks/application-chart.md)

**Host capacity and storage**

![Fedora host resources divided between OS, shared Kubernetes schedulers, CPU models, host GPU and durable disks](docs/diagrams/beta-capacity.svg)

Both nodes advertise 32 logical CPUs and 62.7 GiB RAM each. Their shared CPU mask allows 28 logical CPUs. Effective scheduled requests, including init containers, total **21.045 CPUs and 16.59 GiB RAM**. The remaining 6.955 CPUs are scheduling headroom at those requests. Pods can burst above CPU requests and the host GPU service shares the same CPU set. The diagram lists the largest beta reservations and key data services. The inventory lists every workload. [Editable capacity graph](docs/diagrams/beta-capacity.dot) · [Full CPU, memory and storage inventory](docs/runbooks/workstation-resource-budget.md)

Private Grafana queries Prometheus for metrics, Loki for logs and Tempo for traces. Alloy forwards filtered logs and sampled traces. The HDD backs those services’ retained volumes, node logs and the OpenBao audit path. Photo objects live in the SSD-backed filesystem. Cloudflare Access admits the owner to Grafana, the Alertmanager inbox and a read-only Umami dashboard. The tunnel reaches Umami’s dashboard proxy over an internal Docker network. The API reconciles consented product events over a separate private TLS link to Umami’s PostgreSQL database and dedicated volume. The live application PostgreSQL primary has no standby or WAL archiving. [Observability runbook](docs/runbooks/workstation-observability.md#cloudflare-access) · [Live analytics export](docs/runbooks/umami.md#live-beta-export) · [Database profile and recovery scope](docs/runbooks/workstation-postgres.md)

### Privacy job ownership

The API authorizes requests and commits their state to PostgreSQL. A private archive worker builds ZIPs under a shared lease. A separate maintenance worker completes erasures, delivers email and cleans expired archives. Each worker has a single scheduler and two database connections. The API can roll independently. The workers expose authenticated queue metrics, redacted job logs and operation traces. [Worker setup and monitoring](docs/runbooks/gdpr-requests.md#gdpr-workers)

### Where the object-storage traffic goes

| Caller | Synthetic workstation | First live beta |
| --- | --- | --- |
| Phone or runner | Signed PUT goes through Nginx on 18443 to SeaweedFS. Approved reads go through Nginx to Spring. | Use the public API hostname for signed staging uploads on the workstation or the provider hostname after a Hetzner move. Read through the authenticated API. |
| Spring photo worker | Private HTTPS on 8445 reaches SeaweedFS directly. Fault mode routes only this worker connection through the delay fixture. The presigner uses the client-facing origin. | On the invited workstation Spring uses the private Nginx TLS listener and SSD-backed SeaweedFS. On Hetzner it uses the qualified managed endpoint. |

Both placements preserve the signed hostname, path and headers. Verify publication and authorized access to both image sizes. [Storage client and presigner](backend/src/main/java/app/howuliking/media/MediaStorageConfiguration.java) · [Chart endpoints](config/benchmarks/workstation/chart/templates/api.yaml) · [Storage decision](docs/adr/done/0002-private-beta-photo-storage.md)

### Database ownership and recovery

| Database | Owner and connection for the rehearsal |
| --- | --- |
| `kratos` | Kratos owns identities, credentials, sessions and its SQL migrations. Give it a dedicated database and login on the private primary. It can initially share the PostgreSQL server with the application. Use PostgreSQL in the production-like rehearsal and in production. Keep SQLite for local development. [Ory database support](https://www.ory.com/docs/oss/deployment) |
| `howuliking` | The API and notification sender each use their own connection pool through PgDog to the same primary. A business change, its Activity item and its notification intent commit together. Sender replicas claim committed work and check current subscription and access before dispatch. Nginx balances API replicas. Sender replicas compete for leased jobs and need no client-facing route. Budget the combined database connections. [Event lifecycle](docs/adr/done/0005-push-notification-service.md#event-lifecycle) |
| Umami | The optional analytics service owns a separate PostgreSQL instance, volume, credentials and backups. Keep synthetic and live analytics isolated. [Measurement decision](docs/adr/todo/0006-beta-product-analytics.md) |

That is **two logical databases on the core PostgreSQL primary, plus a third database on the Umami instance when analytics runs**. The standby is an additional server process holding replicated core data. For production, use an independent failure domain if standby failover must survive host loss. Replication propagates an accidental deletion, too. Keep encrypted off-host backups and rehearse restoring matching identities, app data, signing/encryption keys and media. Reconcile subsequent revocations, deletions and consent changes before restarting delivery. Respect the existing archive exclusions for raw analytics events and notification measurement receipts. [Backup and restore](docs/runbooks/releases.md#backup-retention) · [Analytics backup exclusions](docs/runbooks/umami.md#backup-and-restore-rehearsal) · [PostgreSQL recovery](https://www.postgresql.org/docs/17/continuous-archiving.html)

**Later notification database.** Provider attempts, retries and delivery history are candidates for sender ownership. The in-app Activity feed has its own access rules and must work when push is disabled. The current sender joins Activity, device bindings and consent on the application primary, and removes completed delivery jobs. To extract delivery state, keep a durable event in the business transaction, consume it idempotently into a notification-owned database and preserve event-time eligibility plus a current send-time authorization check. Give the new database its own PgDog pool and connection budget. If the bell history also moves, expose it as an authorized read model and verify it through the existing Activity API with push disabled. Prove replay, opt-out, session revocation, deletion and restore across both stores. Use queue age, database write I/O, PgDog wait time and vote/Activity p95 under push load to decide when a separate primary will pay off. [Sender claims and eligibility](notification-service/src/main/java/app/howuliking/notifications/PushQueue.java) · [Sender recovery](docs/adr/done/0005-push-notification-service.md#deployment-recovery-and-scaling)

## Capacity tests

![One or two application pods in the isolated Linux cluster](docs/diagrams/kubernetes.png)

Compare one and two Linux API pods with the same data, load, sender count and pool budget. Check replica lag, primary recovery and worker takeover in the disposable cluster. [Workstation benchmarks](docs/runbooks/workstation-benchmarks.md)

### Optional comparison with native Java on the MacBook

Only on request, set `nativeHost` to the Mac’s private address for a separate experiment. Leave it empty for Linux pods. [Split-host procedure](docs/archive/split-host-rehearsal.md)

![Optional native Mac comparison](docs/diagrams/workstation.png)
