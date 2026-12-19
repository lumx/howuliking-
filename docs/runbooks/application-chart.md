# Application Helm chart

See the [persistent beta deployment diagram](../diagrams/beta-deployment.svg) for values precedence, the separate External Secrets release and the Flyway hook.

Use the [backend operations index](README.md) to select the persistent k3d check, fresh native K3s install or isolated rehearsal. The release package and its candidate version do not show what is currently deployed; inspect the installed Helm release and effective values.

The [workstation tuning record](workstation-production-tuning.md) documents the invited beta’s database, cache, storage, identity, ingress and monitoring settings.

Use the same chart package and candidate images for the workstation and Hetzner. The workstation runs Java pods on Linux and stores media in private SeaweedFS. A future Hetzner deployment would use its own PostgreSQL and private Object Storage. The chart owns the API, sender, Nginx, Kratos, PgDog, Redis and OpenModerate in both environments. [Editable topology](../diagrams/architecture.drawio) · [Chart](../../config/benchmarks/workstation/chart)

Ordinary API rollouts allow eight seconds for endpoint withdrawal before shutdown. The subscriptions-only notification worker has restricted egress to DNS, PgDog, Redis and the configured trace collector. Inspect the installed release dynamically with `scripts/workstation-check cluster`; compare its chart, values and manifest to the selected candidate before promotion. [Worker policy and runtime checks](../adr/done/0005-push-notification-service.md#subscriptions-only-worker-hardening) · [Image qualification and rebuild command](../archive/public-beta-security-review.md#linux-release-candidates--1-december-2026)

## V2 API cutover

Deploy the matching mobile client for the [current contract](../../backend/openapi/openapi.yaml). Older builds that use any of the twelve retired operations need an update. Keep other V1 paths unchanged.

| Retired behavior | Current request |
| --- | --- |
| Save group or edit members | `PATCH /v2/groups/{id}` accepts a replacement or a delta and returns 204. Read the group separately when needed. |
| Publish, unpublish or change visibility | `PUT /v2/templates/{id}/visibility` with `expectedRevision` and `visibility` set to `PRIVATE`, `LINK` or `LISTED`. |
| Save, toggle favourite or set or clear a rating | `PATCH /v2/public/templates/{shareId}/interaction` accepts `saved: true`, boolean `favourite` and `stars` from 1 to 5. Null clears stars. Omitted fields stay unchanged. |
| Unpaged activity | `GET /v1/activity/feed?view=NOTIFICATIONS` returns a page with `items`. Use the notification filters below to include every supported kind. |
| Replace preferences | `PATCH /v1/notification-preferences` with one category and its enabled state. |
| Separate unpaged reviewer list | `GET /v1/moderation/reports/page` on the reviewer host with reviewer authorization. |

For the full mobile inbox, set `includeAllVotesIn`, `includeRoundDelivery`, `includeApprovals`, `includeModeration` and `includeDataExports` to `true`. They default to false. Use the same flags for opening the inbox and counting unread items. Keep the view, search and flags unchanged when passing `nextCursor` as `cursor` on the next feed request.

Confirm [V91](workstation-postgres.md#template-interaction-reads) before this API-only rollout. Check both replicas, anonymous denial, reviewer routing and admission metrics. On the workstation, revision 75 can restore the old handlers on V91 without a database restore. Keep the converted storage and workers in place.

## Workload security

Before rollout, render the invited and workstation fixtures with `python3 scripts/test-workstation-pod-hardening.py`. Check the installed admission policy in audit mode and exercise startup, volume writes, role changes, probes and graceful shutdown on the isolated Linux release. Verify that the chart-owned pods use RuntimeDefault seccomp and only live Alloy mounts an API token for log discovery. Review the OpenBao subchart separately.

The Nginx and Redis entrypoints need CHOWN, SETUID and SETGID. Nginx also needs KILL to signal workers. SeaweedFS needs CHOWN and DAC_OVERRIDE for volume ownership and SETUID and SETGID to drop privileges. The benchmark PostgreSQL entrypoints retain their image defaults for initialization. Check the effective image users of Alloy, Mailpit, PgDog and the database and Redis exporters. Keep these exceptions under review when changing images.

## Public beta moderation

Layer [the public overlay](../../config/workstation/values-public-beta.yaml) over the invited baseline and private site settings for the [public candidate](releases.md#public-admission). Omit the store overlay. Keep registration closed during qualification. Verify reviewer MFA and the staffed receiver before opening. The overlay contains no identities or provider credentials. It does not configure Cloudflare policies, send alerts or create the registration marker.

## Invited-workstation moderation

The [store beta](releases.md#store-beta-photo-checks) uses the packaged `values-store-beta.yaml` overlay. It enables `privateBetaModeration.prePublish` and `singleOwner`, with `privateBetaModeration.observeOnly` and both `asyncModeration` switches off. The API upload slots run [malware scans](#private-photo-scanner) and all three private content providers before publishing. The legacy `ppocr.observeOnly` setting enables the OCR client. In this profile the worker enforces its results. Supply `visualShadow.privateIP` and the API provider credentials. Keep the CPU OCR service and OpenModerate running. The chart rejects missing providers or competing modes.

The base invited overlay alone selects `privateBetaModeration.observeOnly=true` and `privateBetaModeration.singleOwner=true`. Keep `asyncModeration.autoRemove=false` even if you enable the separate review worker. Model flags are for owner review. A flag, timeout or exhausted retry leaves the item visible to its original audience. The owner can still remove content manually. This does not undo earlier removals or change ordinary upload and access checks.

In observation mode, publication commits validated photos and queues an observation on each new asset. OpenModerate, SingGuard and PP-OCRv5 use the main JPEG. The owner can inspect the SingGuard verdict and any available verdict score in the stored review evidence. The owner handles report triage in the Cloudflare Access console. A single report appears in the invited queue, and threats or photos shared without permission are prioritized. Rehearse report receipt and access revocation with the allowlisted owner before expanding the cohort. Set `ppocr.enabled=true`, `ppocr.observeOnly=true`, `ppocr.device=cpu` and `visualShadow.privateIP` to the private SingGuard listener. The image bundle supplies the CPU OCR image digest. Keep both contextual moderation switches off. The private `app-api.RATING_MODERATOR_IDS` field accepts one owner UUID or an empty allowlist. [Private beta follow-ups](../../TODO.md#private-beta-follow-ups) · [Workload CPU and memory settings](workstation-resource-budget.md)

Apply pending migrations and refresh API runtime grants. All API and photo worker replicas must support the main JPEG and crop format introduced with V62. Older clients finish both transfers. In the invited beta the worker generates their display thumbnail from the main JPEG using a center crop. Inventory accessible older rounds with separately submitted thumbnails before expanding beta. Their stored images and observations retain the earlier publication format.

The packaged `howuliking-visual-shadow.service` runs as a systemd user service. Install the benchmark llama.cpp binary and shared libraries under `~/.local/share/howuliking-beta/visual-shadow/bin/`. Set `RUNTIME`, `LD_LIBRARY_PATH` and `BRIDGE_IP` in `~/.config/howuliking/visual-shadow.env`. Place `model.gguf`, `projector.gguf` and `chat_template.jinja` in the parent of `bin/`. The selected 8B weights and projector are from inclusionAI/SingGuard-8b-GGUF revision `297536324d7d3a58bc851730ab9388d5b8eaadc0`. Store the same private bearer credential in the service’s mode-0600 `api-key` file and the OpenBao `app-api` field `RATING_VISUAL_SHADOW_KEY`. Keep port 19442 off the public tunnel. Enable the user service and lingering for restarts after reboot. [Benchmark runtime and template](https://github.com/lumx/howuliking-/blob/3d6a930a3177f7632196e9161021f1110ad711e8/docs/research/moderation-stock-image-benchmarks.md)

The SingGuard unit uses one CUDA slot with a 4,096-token context and a 1,024 image-token cap. It reuses the active slot's shared prompt prefix with the RAM prompt cache disabled. The CPU OCR worker uses two ONNX inference threads and one OpenCV thread and decodes each JPEG once. A local after-commit event wakes the API observation worker. It processes up to eight ready assets per dispatch with a 500 ms recovery poll by default. OpenModerate, OCR and SingGuard run concurrently. Transient failures get one delayed retry in observation mode. Successful checks and positive findings survive the retry. The dedicated asynchronous worker retains its eight-attempt limit and reuses completed checks for the same review and variant. [Isolated inference trials](workstation-benchmarks.md#compare-ocr-and-singguard) cover OCR threading and GPU settings.

In observation mode, to disable GPU and OCR collection independently, clear `visualShadow.privateIP` and disable `ppocr.enabled` and `ppocr.observeOnly`. CPU OpenModerate still records its observation when private-beta observation mode is enabled. Qualify automated publication enforcement against the model and recovery behavior before applying it to a persistent site. After enforcement is restored, reusing an observed asset requires OpenModerate clearance for each distinct image. If the thumbnail was derived and only the main JPEG was observed, upload the photo again to complete the checks. Switching off `privateBetaModeration.singleOwner` restores moderator MFA. Grafana exposes visual decisions, CPU OCR outcomes and private API logs. PostgreSQL holds per-item results and flags. [Review workflow](../../apps/moderation/README.md)

The owner can manage round and public-template phrase rules in the console in the single-owner observation and store beta profiles. The store beta runs built-in safety checks alongside every owner revision and checks Discover listings for targeted insults. The observation profile keeps its legacy default phrase list. Explicit `RATING_SCREENED_TERMS` and count-only English starters initialize the editable rules before the first activation. Check any existing saved revision for broad substring matches. Existing revisions can opt in through **Add starter rules**. Run **Evaluate filters** to compare active and draft results and see what would enter review. Restore the previous rules by opening that revision as a draft and activating it. Verify this using synthetic wording on the candidate and check the recorded rule revision in the owner's case view. [Text rules](../../apps/moderation/README.md#text-rules)

Each API caches the compiled rules for publication and checks the PostgreSQL primary on demand when the cache expires. A committed activation invalidates the local cache and broadcasts the new revision through the existing Redis service. Replicas that miss a notification refresh on demand after at most five seconds by default. `RATING_MODERATION_TEXT_RULES_REFRESH_MS=0` checks the primary for each publication. The owner’s active rules, preview, evaluation, and activation always read the primary.

To attach a photo to a new round or save it as an avatar, upload it again if it lacks a version 2 store approval. Existing publications remain subject to manual review.

### Private photo scanner

The store overlay adds one ClamAV scanner and one FreshClam updater on the same Linux node. The image bundle includes the digest-pinned official base image for both. Reserve 1 GiB for the definitions claim on the object SSD. The scanner requests 1536 MiB of RAM and the updater requests 128 MiB. Check headroom for their 3 GiB and 1536 MiB limits during initial loading and updates.

Only API pods may connect to the private `clamav:3310` service. Keep the port off public ingress and the host network. Verify NetworkPolicy enforcement. The scanner has no outbound network access, reads definitions from a read-only mount and uses a memory-backed temporary directory. FreshClam has no access to photo storage. It needs cluster DNS and outbound HTTPS to download definitions. The first start waits for that download. Confirm both workloads are ready and a synthetic clean upload succeeds before opening submissions.

The worker checks the scanner’s loaded UTC database timestamp before sending bytes. A missing, future or seven-day-old timestamp, a protocol error or a five-second timeout holds publication. If `rating.photo.malware` records `unavailable`, check the updater, free disk space, UTC clock and scanner readiness. The scanner checks for changes every five minutes. Confirm a fresh definition set and successful retries before resuming invitations. Never disable checks to clear a backlog.

## Deployment profiles

| Setting | Synthetic workstation | Persistent workstation beta and Hetzner |
| --- | --- | --- |
| Clients | Android on any supported host and iOS Simulator on Mac. Isolate the load runner from device tests. | Invited devices through Cloudflare DNS and Tunnel, with media caching deferred |
| Ingress and storage | Private Nginx for API, auth and signed PUTs. Java reaches SeaweedFS privately. | Connector to Nginx on 8443. API-only identity lookup and deletion on private 9443. Invited-workstation signed PUTs enter the API hostname and reach private SSD-backed SeaweedFS. The Hetzner profile signs against its provider. Reads require API authorization. |
| PostgreSQL | Primary and streaming standby. Separate logical databases for Kratos and app data. | External durable primary with separate app and identity databases and roles. Size the standby and rehearse restore and failover independently. |
| Telemetry and push | In-cluster Prometheus, Alloy, Loki, Tempo, Grafana and Mailpit. Fixture workers carry bulk load. | Site-configured monitoring. `subscriptions-only` serves worker readiness and metrics. `firebase` enables API enqueue and sender dispatch. App opt-in is separate, and Activity remains available when push is off or declined. |
| Credentials | The launcher generates Kubernetes Secrets for synthetic services. | The chart installs private OpenBao. A namespace-scoped External Secrets Operator syncs each service’s credentials before rollout. [Bootstrap, rotation and restore](production-secrets.md) |
| Analytics | Optional isolated upstream Umami release and its own PostgreSQL | [Separate live Umami store](umami.md#live-beta-export) with private access, independent backups and account opt-in |

## Workstation sizing

For **synthetic benchmarks only**, pass [values-workstation.yaml](../../config/benchmarks/workstation/chart/values-workstation.yaml) on install and every upgrade. Check free space and storage class behavior before seeding. Resizing existing StatefulSet claims needs its own migration. For the persistent beta, use the [site inputs](#production-site-inputs) and [combined resource budget](workstation-resource-budget.md).

Record installed requests, limits and actual usage. Keep PgDog’s upstream budget fixed when comparing one and two API pods. Count Hikari connections and photo workers per replica. Monitor process RSS separately from JVM heap. Reserve room for startup jobs, the load generator and the host. [Benchmark procedure](workstation-benchmarks.md) · [Runtime settings](workstation-production-tuning.md#runtime-settings)

Ordinary API replacement allows eight seconds for endpoints and upstream connections to drain before TERM, followed by a 30-second shutdown budget. Deliberate fault tests remove a lease holder abruptly.

### CPU clocks and optional RTX 3090 run

Keep firmware, power, cooling, CPU allocation and unrelated workloads stable. Record clock speed, temperatures, GPU utilization and generator drops. If the generator saturates, isolate it on complete physical cores or a separate wired host. [Original hardware notes and commands](https://github.com/lumx/howuliking-/blob/3d6a930a3177f7632196e9161021f1110ad711e8/docs/runbooks/application-chart.md#cpu-clocks-and-optional-rtx-3090-run)

For infrastructure qualification, compare the fast fixture with the real CPU model, then use the same candidate, JPEG corpus, model weights, offered rates and warm-up on the GPU. On Linux with a compatible NVIDIA driver, Container Toolkit, K3s NVIDIA runtime and device plugin, build the CUDA variant, import it and confirm the node advertises one GPU. [K3s NVIDIA runtime](https://docs.k3s.io/advanced#nvidia-container-runtime-support) · [OpenModerate device selection](https://github.com/karammm/openmoderate-image-moderation/blob/5c2c734fe5774726237eeb19d28cacb6f08b386f/src/openmoderate/server/app.py)

```sh
chart=config/benchmarks/workstation/chart
gpu=localhost/howuliking-openmoderate:1.1.6-cu132
docker --context default build --build-arg TORCH_WHEEL=cu132 -t "$gpu" -f config/openmoderate/Dockerfile .
docker --context default save "$gpu" | sudo k3s ctr images import -
kubectl --context "$BENCH_CONTEXT" get nodes -o 'custom-columns=NAME:.metadata.name,GPU:.status.allocatable.nvidia\.com/gpu'
scripts/workstation-bench install -f "$chart/values-workstation.yaml" -f "$chart/values-rtx3090.yaml"
kubectl --context "$BENCH_CONTEXT" -n howuliking-bench exec deploy/openmoderate -- python -c 'import torch; print(torch.cuda.get_device_name(), torch.ones(1,device="cuda").sum().item())'
nvidia-smi --query-gpu=timestamp,name,clocks.current.graphics,temperature.gpu,power.draw,utilization.gpu,memory.used --format=csv -l 5
```

The GPU overlay requests one GPU, selects the NVIDIA runtime and explicitly selects CUDA in OpenModerate. Verify a known image decision and watch the model process use GPU memory and compute during uploads. Record actual clocks, temperatures, driver, CUDA build, GPU utilization and errors during the sustained window. Keep one run with identical inputs on CPU. Report the change in both moderation latency and completed publications/s while the API stays within its targets. A cloud CPU deployment needs the CPU results for its capacity estimate. [NVIDIA telemetry](https://docs.nvidia.com/deploy/nvidia-smi/index.html)

For moderation changes, compare stored evidence on labeled synthetic uploads. Check handling of unavailable services and reviewer authorization. Keep experimental enforcement settings out of the invited site. [Moderation decision](../adr/done/0015-private-beta-moderation.md)

## Checking the existing Fedora private beta

Use the [backend operations index](README.md#existing-persistent-k3d-beta) for the read-only, dynamic cluster check. `scripts/workstation-check cluster` reads the installed Helm release and effective values, prints the current revision, and verifies the enabled workloads, synchronized credentials and readiness. Use its `--expect-revision` option only against a revision already recorded for qualification. Run the separate `public` mode when checking Cloudflare-facing behavior. For recovery, use the actual deployed release and site values; historical directory names and old candidate overlays are not live-state evidence.

## Production site inputs

Before running Flyway V50 on an existing primary or synthetic workstation database, connect as the database owner and check the schema of the Friends search extension.

```sql
SELECT n.nspname AS extension_schema,
       pg_opclass_is_visible(c.oid) AS gin_trgm_ops_visible
FROM pg_extension e JOIN pg_namespace n ON n.oid = e.extnamespace
JOIN pg_opclass c ON c.opcnamespace = n.oid AND c.opcname = 'gin_trgm_ops'
WHERE e.extname = 'pg_trgm';
```

If the query returns no row, install it with `CREATE EXTENSION pg_trgm WITH SCHEMA howuliking;`. Substitute the configured `RATING_DB_SCHEMA` for `howuliking` when it differs. If the extension is already in another schema, `CREATE EXTENSION IF NOT EXISTS` leaves it there. Move it with `ALTER EXTENSION pg_trgm SET SCHEMA howuliking;` after checking for other consumers of its current schema. If they need it to stay there, grant the migration role `USAGE` on that schema and include the schema in the Flyway connection's `search_path`.

Run the query again as the migration role with the effective Flyway search path, including the application schema first. Confirm `gin_trgm_ops_visible` is `true` before upgrading. Fresh synthetic databases install the extension in the application schema during initialization.

For V51 report index prerequisites and cleanup, see the [PostgreSQL index rollout](workstation-postgres.md#postgresql-index-rollout).

Use a dedicated namespace with a NetworkPolicy-enforcing CNI. Provision the private database, backups, DNS, TLS, connector and production telemetry before installation. Core services render as ClusterIP. The connector needs a stable private source address as observed by the ingress pod. Route the private admin hostname to the ingress Service and set the backend CIDR to the API pods' actual source range. Test the allowed and denied paths on the target CNI. Spring validates the public issuer and fetches its public signing keys through the private HTTPS listener on 9443. The origin serves the same JWKS on the public auth hostname. Configure HTTPS from the connector to Nginx and verify the origin hostname in the tunnel settings. [Tunnel and admission checks](application-chart.md#invite-only-https-origin). `workstation-deploy` is workstation-only; cloud installs follow the production secret bootstrap and this chart's site inputs.

The credential-only bootstrap can run with the production overlay and the site's OpenBao storage settings. Full application rollout requires a site values file with `production.origin.{apiHost,authHost,adminHost,connectorIP,backendCIDR}` and registry digest references for `images.{api,migrate,sender,nginx,kratos,pgdog,redis,model}`; include `storage` when `production.workstationMedia=true`. The checksummed release bundle supplies `release-values.yaml` with the trusted rehearsal signing fingerprint. The deployer applies production defaults, invited defaults, private site values and then the bundle’s signer settings. A site-specific fingerprint must match the bundle. `workstation-deploy` verifies that match before Helm. During backend bring-up, set `production.deferModeration=true` to omit the model Deployment and its image requirement. The API still requires the private model to approve a photo before publication. Enable the model with its pinned image and verify moderation before taking tester uploads. The production overlay starts the application and model with the workstation CPU requests, memory budgets and four inference threads. Size these requests for the target host and repeat the mixed run there.

The public origin denies `/v1/moderation/*`. Public admission requires a separate [reviewer Access host](../../apps/moderation/README.md#public-beta-reviewers) for the dashboards and administrative API. Set `production.moderationWeb.enabled=true`, configure its team and audience and provide the private reviewer mappings. The public policy keeps `privateBetaModeration.singleOwner=false`. For invited single-owner sites, `production.moderationWeb.enabled` adds the dedicated browser console hostname. Set `production.origin.moderationHost` and the Access team and audience. Add that hostname to `app-origin-tls` and keep `RATING_MODERATION_WEB_EMAIL` in the private `app-api` bundle. [Cloudflare setup](../../apps/moderation/README.md#cloudflare-setup)

For invited workstation media, `workstation-images build` derives the storage image from the chart-pinned SeaweedFS 4.55 image, upgrading only `libcrypto3` and `libssl3` to at least 3.5.9-r2 while preserving the upstream user and entrypoint. The Linux bundle's `images.json` pins that derivative; layer it after the private site values when rendering manually. The local Compose stack continues to use S3Mock.

The production chart supports **one to three API replicas and one notification-service replica** after bootstrap. The defaults for `production.apiReplicas` and `production.senderReplicas` are both `1`. Measure moderation throughput and the shared PgDog pool before choosing a larger API replica count. A fresh invited overlay defaults to `production.senderMode=subscriptions-only`; an existing site's effective mode comes from its installed Helm values. Select `production.senderMode=firebase` only when that site's backend should send external push, including during an isolated Firebase rehearsal. This does not enroll accounts or devices: delivery still requires explicit account opt-in and OS permission. [Private beta release procedure](android-push-release-check.md#private-beta-release)

Both Deployments use rolling updates with `maxUnavailable: 0` and `maxSurge: 1`. Kubernetes waits for a ready replacement before retiring the old pod. Budget for an extra pod of each service if they roll together. After rollout, `kubectl get deployment api notification-service -n "$APP_NAMESPACE"` should show the configured API replicas and one ready notification-service replica. A node outage can still interrupt both services.

Before a maintenance upgrade, verify [credential freshness and restart readiness](production-secrets.md#restart-recovery). A sealed member can disappear from the normal Service while consumers continue to use existing Secrets. Preserve the private headless service and certificate name for the [member probe](workstation-observability.md#openbao-and-credential-health).

Seed one OpenBao KV v2 object per Secret at `secret/<namespace>/<secret-name>`. The production chart syncs nine baseline Secrets including the notification-service bundle and a separate Firebase Secret only in delivery mode. Media and observability each have their own bundle. Provision the public ConfigMaps separately. All environment variable values are strings. Keep production credentials, JWKS private keys and the site file containing local infrastructure details outside Git.

| Object | Required contents and consumer |
| --- | --- |
| ConfigMap `app-db-ca` | Keep `root.crt` for the database / PgDog chain. Java, Flyway and Kratos mount it under `/run/db-tls`. Add `redis-ca.crt` for Redis TLS. Use a hostname that matches each certificate. |
| Secret `app-migrations` | `RATING_MIGRATION_JDBC_URL` for the **direct primary**, `RATING_MIGRATION_USER`, `RATING_MIGRATION_PASSWORD`. The Helm pre-install/pre-upgrade Job must succeed before workload rollout. Use compatible forward migrations. |
| Secret `app-pgdog` | `pgdog.toml`, `users.toml`, listener key/cert and upstream CA. Start with the hosted template, set actual upstream names, enable listener TLS and upstream verify-full, point TLS files at `/config/` and set the upstream pool budget. [PgDog template](../../config/pgdog/hosted.example.toml) |
| Secret `app-api` | `RATING_JDBC_URL` for PgDog with explicit primary routing, `RATING_DB_USER`, `RATING_DB_PASSWORD`, `RATING_REDIS_URL`, `RATING_SUPPORT_EMAIL`, `RATING_AUTH_ADMIN_TOKEN`, `RATING_MODERATION_API_KEY`, `RATING_SCRAPE_TOKEN`, and `RATING_STORAGE_{ENDPOINT,UPLOAD_ENDPOINT,REGION,BUCKET,ACCESS_KEY,SECRET_KEY}`. Enter the actual full variable names. Set mobile association and moderation allowlist settings for the release. The chart supplies the HTTPS URLs and JWT settings from the origin names. |
| Secret `app-redis` | Legacy invited mode uses `redis.conf` with `requirepass` and the matching `password` for probes. For `production.redisTls=true`, use [separate ACL credentials and certificates](../configuration.md#workstation-redis). Follow the [coordinated cutover](workstation-security-handover.md#3-rehearse-redis-before-the-owner-switches-the-beta). |
| Secret `app-identity` | PostgreSQL `DSN` for the dedicated identity database with TLS verification and query parameters `max_conns=8&max_idle_conns=8` for the single beta replica, `SECRETS_COOKIE`, `SECRETS_CIPHER`, `COURIER_SMTP_CONNECTION_URI` and `COURIER_SMTP_FROM_ADDRESS`. Kratos runs its own migrations. With workstation runtime admission, Nginx gates native registration and starts closed. |
| Origin / identity keys | TLS Secret `app-origin-tls` covering all three origin names. Secret `app-signer` with `signing.jwks.json`, ConfigMap `app-public-jwks` with matching `public.jwks.json` and Secret `app-origin-admin` with the matching `admin-authorization.conf`. |
| Invited workstation monitoring | `production.observability` installs the private Grafana stack. Seed `app-observability` and initialize the monitoring database role. [Service dashboards and settings](workstation-observability.md) |
| Notification service | Secret `app-sender` supplies `RATING_JDBC_URL`, `RATING_DB_USER`, `RATING_DB_PASSWORD`, `RATING_REDIS_URL` and a distinct `RATING_SCRAPE_TOKEN`. Firebase delivery additionally requires `RATING_FIREBASE_PROJECT_ID` and `app-firebase/credentials.json`. |

The fresh invited overlay sets `production.senderReplicas=1` and defaults `production.senderMode=subscriptions-only`. An existing site may override this in its private values; inspect the installed release before relying on the default. After V91, apply [the readiness grants](../../config/workstation/notification-subscriptions.sql) with `psql` on the application primary for new and existing subscriptions logins, including dormant logins on Firebase sites. For new logins set the password privately. Add `howuliking_subscriptions` to PgDog’s `users.toml` for the application database with `pool_size=6` and `min_pool_size=0` for the invited workstation. Synchronize the PgDog bundle and reload PgDog before starting the worker. The worker serves private health and metrics in this mode. Reapplying the script revokes the old cache reader’s account, preference and device identifier access. Verify that only device expiry and the two trace columns on each queue are readable and readiness stays healthy. The login cannot read device tokens or claim queued deliveries. In-app Activity is committed and served by the API whether or not external push is enabled.

For the app and sender, use a PgDog JDBC URL of the form `jdbc:postgresql://pgdog.<namespace>.svc.cluster.local:6432/howuliking?sslmode=verify-full&sslrootcert=/run/db-tls/root.crt&options=-c%20pgdog.role%3Dprimary`. Use the equivalent direct-primary TLS settings for Flyway. Keep a separate database login and DSN for Kratos. Enable PostgreSQL statement statistics and I/O timing on the hosted primary, match durable commit and pool settings to the workstation baseline, then repeat the mixed workload on the target disks.

```sh
chart=config/benchmarks/workstation/chart
release_values=${RELEASE_VALUES:?Set RELEASE_VALUES to the checksummed release-values.yaml}
values=(-f "$chart/values-production.yaml" -f config/workstation/values-invited.yaml -f "$SITE_VALUES" -f "$release_values")
# Use the dedicated site context with the release namespace as its default.
kubectl config set-context "$APP_CONTEXT" --namespace="$APP_NAMESPACE"
helm lint "$chart" -n "$APP_NAMESPACE" "${values[@]}"
helm template app "$chart" -n "$APP_NAMESPACE" "${values[@]}" |
  kubectl --context "$APP_CONTEXT" apply --dry-run=server -f -
```

Run the server-side preflight after installing the production ESO CRDs and webhook. At first installation bootstrap and unseal OpenBao, sync the credentials and then upgrade the same release to run the migration and start workloads. [Production deployment and existing-site upgrade](production-secrets.md)

The invited overlay provisions per-pod scrapes, filtered logs and OTLP in the application namespace. For sites with a separate monitoring stack, use private per-pod scrapes from Prometheus in the `monitoring` namespace with label `app.kubernetes.io/name=prometheus`, including the Spring bearer token. Configure redacted stdout collection, OTLP endpoint, trace export and an operator alert receiver at the site. Rotate mounted keys with a coordinated rollout, verify origin TLS/JWKS and private deletion after rotation, and confirm restore and mobile upload checks before admitting testers. [Hosted environment settings](../configuration.md) · [Operational alerts](../adr/done/0005-push-notification-service.md#operating-the-sender)

### GlitchTip crash reporting

Provision a dedicated PostgreSQL database and login role for GlitchTip, using the `rating_crash` section of [bootstrap.sql](../../config/observability/bootstrap.sql). Store `DATABASE_URL` with `sslmode=verify-full` and `sslrootcert=/run/db-tls/root.crt`, plus a randomly generated `SECRET_KEY`, in OpenBao at `secret/<namespace>/app-glitchtip`. Use the direct primary hostname on its TLS certificate.

Set `production.crashReporting.enabled=true` in the site values and pin `images.glitchtip` to the AMD64 image from `workstation-images build`. Set `production.crashReporting.databaseNamespace` to `howuliking-beta-data` on the persistent workstation. The chart adds a narrowly scoped PostgreSQL NetworkPolicy in that namespace. Set `uploadStorageClass` to a retained storage class for the `glitchtip-uploads` PVC. Set `production.crashReporting.projectIDs` to the numeric IDs in the shipped mobile DSNs before deploying the public upload route.

The Cloudflare API hostname routes `POST /api/<project>/envelope/` through the TLS tunnel and Nginx for the configured projects. GlitchTip validates the per-project DSN. The origin rejects non-POST requests and caps envelopes at 1 MiB. The rate limits per ingress instance are 12 requests per minute per client IP with a burst of 12, 60 per project with a burst of 15, and 120 across all projects with a burst of 30. Over-limit requests return HTTP 429. Create separate mobile projects for the workstation and store profiles and use the public API origin in each DSN. Crash reports expire after 14 days and debug files start with 365 days of retention. [Mobile release configuration](android-push-release-check.md#mobile-crash-reporting)

The owner reviews these reports on the [GlitchTip dashboard](https://howuliking-glitchtip.zhaveli.com). Configure the same owner in the self-hosted dashboard Access policy and the Cloudflare OIDC app. Register the GlitchTip provider with ID `workstation-cloudflare` and callback `/accounts/oidc/workstation-cloudflare/login/callback/` on the dashboard hostname. Keep registration disabled and use the existing owner account with the same verified email. Set `production.observabilityAccess.glitchtipHost` after validating OIDC discovery. The browser hostname serves the Cloudflare sign-in entry and GlitchTip UI. For private admin recovery and symbol uploads, use `kubectl -n "$APP_NAMESPACE" port-forward svc/glitchtip 8010:8000`. [Cloudflare OIDC setup](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/saas-apps/generic-oidc-saas/) · [GlitchTip configuration](https://glitchtip.com/documentation/install/)

After rollout, wait for the GlitchTip Deployment and check its private `/_health/` endpoint. Submit a synthetic crash envelope through Cloudflare and check that GlitchTip processes the event. On the public API host, confirm a GET to the envelope returns `405` and `/_health/` returns `404`.

The beta uses the Nginx limits as its crash-upload policy. An optional Cloudflare rule can absorb a sustained flood before the requests consume tunnel and ingress capacity shared with the app API. Cloudflare counts per data center, so keep Nginx's project and shared limits for traffic that reaches the workstation. If traffic warrants an edge rule, scope it to the API hostname and the configured envelope paths, including both trailing-slash forms. Match `POST` when the zone plan supports it, use a short HTTP 429 block and allow for phones sharing an IP and retrying after reconnect. Verify native reports from both shipped platforms and check Security Events for unexpected blocks. [Cloudflare rule settings](https://developers.cloudflare.com/waf/rate-limiting-rules/) · [Cloudflare rate calculation](https://developers.cloudflare.com/waf/rate-limiting-rules/request-rate/)

## Store reviewer access

Store review uses the existing invited release, API, database and Kratos instance. Leave `production.storeReview` false until the release is ready. This switch enables the patched Kratos password login and the API's matching claim check. Keep registration closed during review. Never add reviewer IDs to staff roles.

1. Rebuild the Kratos image from this checkout including `store-review.patch`. Pin it alongside the matching migration and API images. Apply V81 and refresh grants. Roll out the current API and identity configuration with review disabled first. Confirm no old API replicas remain. Set `production.storeReview: true` in the private site values and upgrade the same release. Keep the standard password method disabled in the shared configuration. Only the patched image recognizes `HOWULIKING_STORE_REVIEW_ENABLED`. The [pre-enrollment check](releases.md#check-the-private-beta-before-enrollment) compares the API and Kratos switches with the installed values. Verify actual sign-in separately to catch a stale image.
2. On the workstation, use the private Kratos admin connection on loopback, port 4434 or `KRATOS_ADMIN_PORT`. Verify it belongs to the same release as the two public zhaveli.com origins. Keep a private directory outside the checkout and extracted bundle. Use a different new file for each store. From the checkout or extracted bundle run the following with Node 22 or later.

```sh
umask 077
mkdir -p "$HOME/.howuliking-review"
node scripts/store-review.mjs create "$HOME/.howuliking-review/apple.jsonl"
node scripts/store-review.mjs check "$HOME/.howuliking-review/apple.jsonl"
```

The owner-only file contains four credentials and the sample round links. The script uses the real moderation and upload pipeline, submits one ballot, checks outsider denial for the rounds and photos, and logs out. The check signs in again and verifies the profile for each credential. Respect the sign-in rate limit when repeating checks. A failed operation can leave partial records. Keep the file, reconcile the private identity records and disable that set before trying a new file.

3. On a clean signed install, sign in with the supplied synthetic address, tap **Continue**, paste its password, and tap **Sign in**. Check restart, sign-out, repeated access, voting, reporting, blocking, unauthorized links and a fresh-password deletion on a rehearsal set. Confirm ordinary email codes still work. Check cross-group searches, direct requests and shared links in both directions. Use a fresh set for submission so the pending ballot and disposable account are intact.
4. Put the credentials and round links only into the private store access forms. Explain that these accounts share a synthetic group, email changes are locked and email downloads require a deliverable address. Reviewers should use synthetic content. Anyone holding a role's password shares its profile and history. Keep each submitted set accessible for subsequent reviews. Replace consumed or compromised sets and update the private forms.

To retire one set, run `node scripts/store-review.mjs disable "$HOME/.howuliking-review/apple.jsonl"` with the matching owner file. This deactivates the synthetic identities and clears Kratos sessions. Already-issued API tokens can survive for their remaining 15-minute lifetime plus clock skew. For immediate denial suspend the affected accounts on the primary or turn off `production.storeReview` and confirm all API replicas have rolled. Retire the synthetic data through the normal account cleanup process. Keep the group boundary in place on rollback while synthetic accounts exist.

## Authentication email delivery

Kratos sends sign-in codes, sign-up codes while registration is open, and verification codes for confirming an email address. Round invites, reminders, and friend requests appear in Activity and can use push notifications. Cloudflare Access sends the owner’s PIN for the moderation console. [App notifications](../adr/done/0005-push-notification-service.md) · [Moderation sign-in](../../apps/moderation/README.md)

A new Courier HTML body can call `{{ template "email.layout" (dict "Title" "Your title" "Instruction" "Your message") }}`. Add `Code` and `ExpiresInMinutes` for a verification message, or `LinkURL` and `LinkText` for a link. A custom layout can include `{{ template "email.styles" . }}` in its head and `{{ template "email.code" . }}` in its body with the same code fields. Keep the six digits together in both MIME parts and label the plain-text line `Verification code: 123456`. Kratos caches parsed templates in the Courier process. Restart that process when applying template changes.

The Java project owns the packaged Courier resources under `privacy-jobs/src/main/resources/courier`. Kratos renders authentication email and keeps the parsed templates in its own process. Java renders the worker’s three plain-text messages from `PrivacyEmailTemplate`, initialized once per JVM.

Each flow supplies its copy and fields in `email.body.gotmpl` and links the shared theme into the same directory so Courier loads both files. Compose and Helm load the same templates, and the release check verifies each mounted copy. [Shared HTML theme](../../privacy-jobs/src/main/resources/courier/shared/email.body.theme.gotmpl)

### Changing email and notification copy

| Surface | Edit | Verify |
| --- | --- | --- |
| Authentication email | Edit the flow's subject and both body formats in `privacy-jobs/src/main/resources/courier`. Put shared typography, background and code styles in `shared/email.body.theme.gotmpl`. | Run the local Kratos/Mailpit code flows. Check expiry, the six contiguous digits and the optional verification link in both formats. On a device, check the logo, code contrast and keyboard suggestion in the affected mail app. |
| Privacy email | Edit `PrivacyEmailTemplate.java` in `privacy-jobs`. Its numbered placeholders follow Java MessageFormat rules. Pass values in the declared order and double a literal ASCII apostrophe. | Run `DataExportFlowTest`. A resent link shows the original archive expiry in UTC. The deletion receipt links to the configured public privacy page. |
| Phone push | Edit the event wording in `FirebasePushGateway.java`. Keep recipient-specific details in authenticated Activity. | Run `PushQueueTest` and `ActivityAndPushApiTest`. Check preferences, expired device bindings and queued events before dispatch. |
| Activity and settings | Keep the event label in `feed-cards.tsx` aligned with its search text in `ActivityController.java`. Describe the category in `apps/mobile/app/notifications.tsx`. | Run the mobile UI tests. Check a signed-in round creator and an invited voter. |

Vote alerts go to the creator at the first vote and when all votes are in. A single-voter round sends only the completion milestone. Only the creator can send a voting reminder, once per round, to eligible invitees. Moderation removals and appeal outcomes notify creators. Successful routine reviews finish silently.

The sender claims up to 25 deliveries at a time and calls Firebase `sendEach` with a per-device payload. Copy can vary within a batch. For a throughput investigation, compare queue age, provider time and throttling before changing the batch size. Cache the template definition and render each recipient's code, expiry and link at delivery.

Ship the Courier assets in the application chart and deploy the Java worker image for privacy copy. The chart checksum restarts Kratos to reload its in-memory templates. Activity and settings copy reach installed phones in the new mobile build.

Run `node scripts/test-local-auth.mjs` with local Kratos, Mailpit and Spring. Verify both message formats, expiry, code submission and delivery timing. [Courier configuration](../../config/auth/kratos.yaml)

In Gmail for Android, open a synthetic message in light and dark mode. Check yellow digits (`#FFE600`) on the dark badge (`#211D13`). Keep all six digits in one text node and verify they copy together. Test keyboard suggestions separately on the target device.

For delayed mail, check Loki with `{job="kratos"} |= "Unable to"`. The filter preserves known Courier template, SMTP connection and SMTP send failures as fixed messages. Investigate template errors in the deployed revision and use the private relay's acceptance, deferral and bounce records for transport failures. A template body error can fall back to plain text. Check the recipient inbox separately after SMTP acceptance. Record only timings and outcomes in shared evidence. [Kratos SMTP behavior](https://github.com/ory/kratos/blob/v26.2.0/courier/smtp_channel.go#L89-L149)

After restoring mail delivery, verify the queued message arrives and its code still works.

## Invited workstation media

The private gateway accepts signed staging PUTs on port 8333. Its single SeaweedFS pod also needs its own volume RPC on port 9340 via its service name. Verify a signed staging PUT, byte-identical private read and unsigned-write denial after deployment. TCP readiness and bucket lifecycle can succeed while the volume write path is broken.

Helm installs a private SeaweedFS gateway and creates its `photos` bucket. The 40 GiB request binds to the live SSD volume. Spring signs path-style URLs for the existing public API hostname. The public listener forwards signed staging JPEG PUTs and signed GETs for [Android APKs and checksums](android-push-release-check.md#share-the-verified-android-apk). Photo reads, listing, publication and deletion use the private TLS listener on 9443 and bucket-scoped credentials. NetworkPolicy admits the Nginx origin and an optional TCP health probe to the S3 port. [Storage design](../adr/done/0002-private-beta-photo-storage.md) · [SeaweedFS S3 configuration](https://github.com/seaweedfs/seaweedfs/wiki/Amazon-S3-API)

1. On Fedora run `./workstation-media "$PRIVATE_INPUT_DIR/media"` once for a fresh instance. Merge the two fields in `media/api-storage-fields.json` into the protected `app-api.json`. Store `media/app-storage.json` at `secret/$APP_NAMESPACE/app-storage` using the same OpenBao procedure as the other bundles. Helm supplies the bucket, region, public and private endpoints. Preserve the gateway identities across upgrades and coordinate rotation with both deployments.
2. After `./workstation-deploy backend`, set `MEDIA_OPERATOR_FILE="$PRIVATE_INPUT_DIR/media/operator.credentials"` and export it. `./workstation-media-lifecycle` uses the local cluster and a loopback port-forward to set the two-day `staging/` rule on a fresh bucket. It reads it back and stops on conflicting rules. The tunnel connection command runs this check before activation.
3. To take a consistent local backup, quiesce photo writers, capture the matching PostgreSQL backup and export the `approved/` prefix with S3 object keys intact. Apply the 30-day backup retention and deletion replay procedure. At cloud rollout, encrypt before transferring off-host and keep the decryption key separately. On an isolated instance, restore approved objects under the same keys, confirm the two-day staging rule, verify an authorized read and deny a second account. Record the restore duration and backup age before inviting testers. Use a private port-forward and the protected operator credentials for backup tooling. [Restore checklist](../adr/done/0013-workstation-acceptance-and-store-review.md)

### Internal upload webhook

The default is off. This option is for the single-workstation production profile with `production.workstationMedia=true`. SeaweedFS sends create and update notifications under `/buckets/photos/staging/` to `http://upload-webhook:8082/internal/storage/upload`. The ClusterIP selects the existing API pods. Only storage pods in the same namespace may connect to this port. Keep the public origin and the API service on their existing routes. The bearer travels over HTTP inside the cluster. Use this only on a trusted host with enforced NetworkPolicy.

1. For a fresh install, `workstation-media` creates `upload-webhook-token` in the protected `app-storage` bundle. For an existing site, merge a new random 32-byte hex token into that bundle without replacing `identities.json`. Follow the [secret procedure](production-secrets.md) and wait for the projected key before enabling. Keep credentials out of Helm values and logs.
2. On an isolated release, set `production.uploadWebhook=true`. Allow for a storage restart with the single-replica Recreate strategy. The API reads the token from the same Secret as SeaweedFS. Restart both deployments together on rotation. SeaweedFS reads the projected configuration only at startup.
3. Check that the normal API port and public origin deny the callback path. Verify denial from a non-storage pod, then use a synthetic signed staging PUT and check successful status and the [callback counters](workstation-observability.md). The listener returns 204 for handled and stale events, 403 for denied requests, 400 for invalid events and 503 for processing errors. Never record request bodies, keys or bearer headers.
4. To roll back, set `production.uploadWebhook=false` and roll out both services. Keep the existing Secret fields. Pending uploads stay in PostgreSQL. With the default sweep, a missing notification normally becomes eligible five seconds after reservation and is picked up on the next sweep subject to capacity. The sender retries three times with backoff. A prolonged outage can fill its buffer and slow writes. Protect raw storage logs because delivery errors can include object metadata.

## Invite-only HTTPS origin

The benchmark ingress belongs to the synthetic cluster. For tester traffic, run the [Nginx origin template](../../config/workstation/beta-ingress.conf.template) in the separate persistent beta environment. Use the candidate Nginx image with its standard template entrypoint.

1. Mount the template as the only file in `/etc/nginx/templates`. Set `NGINX_ENTRYPOINT_LOCAL_RESOLVERS=1`. Set `BETA_API_HOST` and `BETA_AUTH_HOST` to distinct public names in the tester’s Cloudflare zone. Set `BETA_ADMIN_HOST` to a third name resolved only on the private network. Set `BETA_API_UPSTREAM`, `BETA_KRATOS_PUBLIC` and `BETA_KRATOS_ADMIN` to the private service names and ports. Bind Kratos admin and the upstream API to the private network.
2. Mount the certificate chain and key for the origin names at `/run/beta-tls/fullchain.pem` and `/run/beta-tls/private.key`. Mount only the exported public signing keys at `/run/beta-keys/public.jwks.json`. Mount these directories read-only. Configure the mobile API and identity URLs, Kratos public URL, JWT issuer and backend verification URLs consistently with the tester hostnames.
3. Configure the named tunnel with an API hostname rule and an identity hostname rule, each targeting the private HTTPS origin on port 8443. Set each origin's TLS server name to its respective hostname and verify the certificate against a trusted CA. End the tunnel rules with a 404 catch-all. Restrict network access to 8443 to the dedicated connector. Set `BETA_TUNNEL_ADDRESS` to the connector's exact private socket peer address. Nginx trusts `CF-Connecting-IP` only from that peer, then replaces forwarded client headers before proxying. Login, verification and settings share a 30-request-per-minute limit per client with a burst of 12, covering flow creation and code submission. Allow only the V2 group edit, template visibility and public template interaction paths through the app origin. Keep unknown V2 paths and reviewer routes closed. Force `Cache-Control: private, no-store` on these edits, `/v1/` and `/r`, `/f`, and `/t` deep-link responses, plus unlisted-path denials. Identity responses, including JWKS, use `private, no-store`. Leave the root, legal pages, and public association files on their existing origin cache policy. Keep the Cloudflare cache bypass rule scoped to these two hostnames and confirm responses report `BYPASS` or `DYNAMIC`. Run `python3 scripts/test-workstation-edge.py` to exercise the Helm-rendered Nginx with loopback-only cacheable API, identity, and storage fixtures. The separate signed-storage HTTPS origin must preserve the signed host, path, query and headers.
   For a second connector, set `production.origin.connectorReplicaIP` to its exact private address as seen by Nginx. The chart adds that peer to port 8443, the API and identity forwarding trust, and the dashboard proxy allowlists. [Workstation tunnel replica](README.md#workstation-tunnel-replica)
4. Set `RATING_AUTH_ADMIN_URL` to the private admin HTTPS origin on port 9443. Point `RATING_JWT_JWKS` to its `/.well-known/jwks.json` and keep the public auth URL as the JWT issuer. Allow only the API's private address or isolated backend subnet through the firewall and `BETA_BACKEND_CIDR`. Keep 9443 outside the tunnel. Set `RATING_AUTH_ADMIN_TOKEN` to a dedicated random 64-character hex value. Provision `/run/beta-secrets/admin-authorization.conf` read-only, using a private file generated by the secret manager with the line `if ($http_authorization != "Bearer <token>") { return 403; }`. Replace the placeholder during provisioning. On the admin listener allow GET and DELETE for a single identity UUID without a query. For session recovery allow only `GET /admin/sessions/{uuid}?expand=identity` and `DELETE /admin/sessions/{uuid}` without a query on DELETE. Require the same backend credential, disable caching and omit request bodies, headers and identifiers from logs. Deny these routes on both public origins. Keep the bearer and rendered file outside source control.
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
