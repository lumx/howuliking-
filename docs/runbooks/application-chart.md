# Application Helm chart

See the [persistent beta deployment diagram](../diagrams/beta-deployment.svg) for values precedence, the separate External Secrets release and the Flyway hook.

The [workstation tuning record](workstation-production-tuning.md) documents the invited beta’s database, cache, storage, identity, ingress and monitoring settings.

Use the same chart package and candidate images for the workstation and Hetzner. Workstation values place infrastructure on Linux and optionally run Java on the Mac. Production runs Java pods and connects them to independently backed-up PostgreSQL and private Hetzner Object Storage. The chart owns the API, sender, Nginx, Kratos, PgDog, Redis and OpenModerate in both environments. [Editable topology](../diagrams/architecture.drawio) · [Chart](../../config/benchmarks/workstation/chart)

Chart 0.15.3 passed Helm lint and release-package rendering on 30 November. Ordinary API rollouts allow eight seconds for endpoint withdrawal before shutdown. The subscriptions-only notification worker has restricted egress to DNS, PgDog, Redis and the configured trace collector. The last recorded live release is revision 14, chart 0.15.1. The Kratos and OpenBao candidate sign-in and restore checks ran against the disposable stack. [Worker policy and runtime checks](../adr/done/0005-push-notification-service.md#subscriptions-only-worker-hardening) · [Image qualification and rebuild command](../public-beta-security-review.md#identity-and-secrets-image-candidates--30-november-2026)

## Invited-workstation moderation

The invited site selects `privateBetaModeration.observeOnly=true` and `privateBetaModeration.singleOwner=true`. Publication commits validated photos and queues an observation on each new asset. OpenModerate and SingGuard screen each distinct JPEG independently. Set `ppocr.enabled=true`, `ppocr.observeOnly=true`, `ppocr.device=cpu` and `visualShadow.privateIP` to the private SingGuard listener. The image bundle supplies the CPU OCR image digest. Keep both contextual moderation switches off. The private `app-api.RATING_MODERATOR_IDS` field accepts one owner UUID or an empty allowlist. [Workload CPU and memory settings](workstation-resource-budget.md)

The packaged `howuliking-visual-shadow.service` runs as a systemd user service. Install the benchmark llama.cpp binary and shared libraries under `~/.local/share/howuliking-beta/visual-shadow/bin/`. Set `RUNTIME`, `LD_LIBRARY_PATH` and `BRIDGE_IP` in `~/.config/howuliking/visual-shadow.env`. Place `model.gguf`, `projector.gguf` and `chat_template.jinja` in the parent of `bin/`. The selected 8B weights and projector are from inclusionAI/SingGuard-8b-GGUF revision `297536324d7d3a58bc851730ab9388d5b8eaadc0`. Store the same private bearer credential in the service’s mode-0600 `api-key` file and the OpenBao `app-api` field `RATING_VISUAL_SHADOW_KEY`. Keep port 19442 off the public tunnel. Enable the user service and lingering for restarts after reboot. [Benchmark runtime and template](moderation-stock-image-benchmarks.md)

To disable GPU and OCR collection independently, clear `visualShadow.privateIP` and disable `ppocr.enabled` and `ppocr.observeOnly`. CPU OpenModerate still records its observation when private-beta observation mode is enabled. To restore the enforced publication path, switch off `privateBetaModeration.observeOnly` and upgrade. Switching off `privateBetaModeration.singleOwner` restores moderator MFA. Grafana exposes visual decisions, CPU OCR outcomes and private API logs. PostgreSQL holds per-item results and flags. [Review workflow](../../apps/moderation/README.md)

A future enforcement cutover needs a decision about already-published items and previously observed avatars. Existing avatars can still be attached through the account flow. On the current image, attaching an observed round photo to a new round in enforcement mode requires complete OpenModerate allows on its distinct files. A previous release binary predates those evidence checks. Existing publications remain subject to manual review.

## Deployment profiles

| Setting | Synthetic workstation | Persistent workstation beta and Hetzner |
| --- | --- | --- |
| Clients | Physical Android and iPhone Simulator in the isolated device run. Load runner in a separate fixture installation. | Invited devices through Cloudflare DNS and Tunnel, with media caching deferred |
| Ingress and storage | Private Nginx for API, auth and signed PUTs. Java reaches SeaweedFS privately. | Connector to Nginx on 8443. API-only identity deletion on private 9443. Invited-workstation signed PUTs enter the API hostname and reach private SSD-backed SeaweedFS. The Hetzner profile signs against its provider. Reads require API authorization. |
| PostgreSQL | Primary and streaming standby. Separate logical databases for Kratos and app data. | External durable primary with separate app and identity databases and roles. Size the standby and rehearse restore and failover independently. |
| Telemetry and push | In-cluster Prometheus, Alloy, Loki, Tempo, Grafana and Mailpit. Native JVM logs stay on Mac. Fixture workers carry bulk load. | Site monitoring and paging. The invited beta has one notification-service replica for subscription-cache reconciliation. External push and API enqueue are disabled. |
| Credentials | The launcher generates Kubernetes Secrets for synthetic services. | The chart installs private OpenBao. A namespace-scoped External Secrets Operator syncs each service’s credentials before rollout. [Bootstrap, rotation and restore](production-secrets.md) |
| Analytics | Optional isolated upstream Umami release and its own PostgreSQL | Separate live Umami store, access and backup policy when consented analytics launches |

## Workstation sizing

Start a **fresh** workstation installation with `-f config/benchmarks/workstation/chart/values-workstation.yaml` and pass that file on every upgrade. The smaller defaults still serve disposable Mac checks. The workstation overlay requests 32 Gi PVCs for the primary, standby and S3 fixture. Check real free space and storage class behavior before seeding. The telemetry claims use the base 4 Gi size each. Record the volume medium, filesystem, free space and competing I/O. StatefulSet claim size changes on an existing installation need a separate storage migration.

| Workload | Starting budget for the 5950X | Measurement that would justify changing it |
| --- | --- | --- |
| API and sender | Each JVM sees 2 processors and targets a 55% maximum heap. Pod memory limits are 768 Mi and 512 Mi respectively. Hikari maxima are 8 per API and 3 per sender. Each API has 4 photo workers. Native JVMs use the same heap calculation. | JFR CPU, allocations, live heap after GC, resident memory, Hikari acquisition and photo queue age |
| PostgreSQL | Each server requests 1 CPU / 2 Gi, with a 4 Gi memory limit, 1 Gi shared buffers and 3 Gi planner cache estimate. Memory-backed shared memory is capped at 256 Mi within that limit. Durable commits, LZ4 WAL compression, I/O timing and statement statistics are enabled. | Checkpoint duration, WAL rate, temp spills, lock and I/O waits and replay lag under mixed traffic |
| PgDog and Redis | PgDog requests 250m CPU and starts with 8 shared primary connections per configured pool. Redis has a 48 MB eviction budget and a 96 Mi container limit. PostgreSQL owns durable work. | Checkout wait, active backends per role, Redis eviction rate, cache miss cost and oldest due work |
| Moderation and S3 | CPU OpenModerate requests 4 CPUs / 2 Gi, with 4 inference threads and a 6 Gi limit. SeaweedFS requests 500m / 512 Mi, with a 2 Gi limit. | Per-image latency, moderation throughput, final PUT to publication, volume latency and object bytes/s |
| Observability and host | Individual resources are specified for every collector, exporter and init container. Prometheus can use up to 1 Gi. Record real host and generator utilisation alongside the pods. | Missed scrapes, telemetry drops, memory pressure, CPU throttling, runner drops and disk contention |

With the CPU model, monitoring and tracing enabled, the steady Linux containers in the native split request a combined 7.75 CPUs and 7.63 GiB of memory. Their combined memory limits are 19.55 GiB. Moving one API and one sender onto Linux brings requests to 9.25 CPUs and 8.38 GiB. A second API adds 1 CPU and 512 MiB of requests. These sums exclude startup jobs, Kubernetes, the generator, page cache outside the containers and optional Umami. On this 64 GB host, keep the remaining capacity available during the baseline and measure how much the database, model and runner actually use.

Both Nginx profiles start with two workers, 4,096 worker connections, a 64-connection upstream API keepalive cache per worker and a two-second proxy connect timeout. Nginx closes an idle upstream connection after three seconds and retires a reused connection after a request once its age reaches three seconds. During an ordinary API pod replacement, Kubernetes waits eight seconds for endpoint removal and connection turnover before sending TERM. The application then has its 30-second shutdown budget. The deliberate fault profile still removes a lease holder abruptly.

CPU requests set scheduling and contention weights. The workstation profile permits CPU bursts. `ActiveProcessorCount` controls JVM ergonomics, and a native heap budget does not cap the process RSS. Count both Hikari pools and both sets of photo workers for two APIs. Keep the PgDog upstream pool fixed for the first comparison. Record requests and limits from the installed release, including host metrics, on every run. [Kubernetes resource management](https://kubernetes.io/docs/concepts/configuration/manage-resources-containers/) · [PostgreSQL resource settings](https://www.postgresql.org/docs/17/runtime-config-resource.html)

### CPU clocks and optional RTX 3090 run

The workstation has 16 physical Ryzen 9 5950X cores, 32 hardware threads and 64 GB RAM. The owner reports aggressive PBO with 4.4–4.6 GHz boost and a stable RTX 3090 configured at 1800 MHz. Keep the existing firmware, PBO, GPU, governor and cooling settings fixed across A/B runs. Record BIOS, kernel, governor, ambient conditions if available, and CPU frequency and temperature under sustained load. Keep gaming, rendering and unrelated compiles out of the measurement window. Reserve runner capacity or move the generator if it drops iterations. Record Mac power mode, CPU use and simulator activity separately.

On the Linux host, capture the CPU/SMT layout and identify any telemetry counters available on this kernel. Start sampling before warm-up and keep the timestamps with the request and queue series.

```sh
lscpu -e=CPU,CORE,SOCKET,NODE
cat /sys/devices/system/cpu/cpu0/cpufreq/scaling_governor
lsblk -o NAME,MODEL,ROTA,SIZE,FSTYPE,MOUNTPOINTS
sensors
# Where the AMD MSR counters are available, sample busy-core MHz over each interval.
sudo turbostat --quiet --interval 5 --show Busy%,Bzy_MHz
```

If the generator is the bottleneck, select two complete physical cores and their SMT siblings from the actual topology for a controlled runner trial, or use a separate wired generator. Keep the CPU allocation identical across placements. Report a run curtailed by runner drops as a lower bound.

Use the RTX 3090 immediately for synthetic moderation prototypes. The [context moderation prototype](../../scripts/moderation-prototype.py) compares a local model’s decisions with and without the image on the same examples. For infrastructure qualification, compare the fast fixture with the real CPU model, then use the same candidate, JPEG corpus, model weights, offered rates and warm-up on the GPU. On Linux with a compatible NVIDIA driver, Container Toolkit, K3s NVIDIA runtime and device plugin, build the CUDA variant, import it and confirm the node advertises one GPU. [K3s NVIDIA runtime](https://docs.k3s.io/advanced#nvidia-container-runtime-support) · [OpenModerate device selection](https://github.com/karammm/openmoderate-image-moderation/blob/5c2c734fe5774726237eeb19d28cacb6f08b386f/src/openmoderate/server/app.py)

```sh
chart=config/benchmarks/workstation/chart
gpu=localhost/howuliking-openmoderate:1.1.6-cu132
podman build --build-arg TORCH_WHEEL=cu132 -t "$gpu" config/openmoderate
podman save --format docker-archive "$gpu" | sudo k3s ctr images import -
kubectl --context "$BENCH_CONTEXT" get nodes -o 'custom-columns=NAME:.metadata.name,GPU:.status.allocatable.nvidia\.com/gpu'
scripts/workstation-bench install -f "$chart/values-workstation.yaml" -f "$chart/values-rtx3090.yaml" --set-string nativeHost="$BENCH_MAC_IP"
kubectl --context "$BENCH_CONTEXT" -n howuliking-bench exec deploy/openmoderate -- python -c 'import torch; print(torch.cuda.get_device_name(), torch.ones(1,device="cuda").sum().item())'
nvidia-smi --query-gpu=timestamp,name,clocks.current.graphics,temperature.gpu,power.draw,utilization.gpu,memory.used --format=csv -l 5
```

The GPU overlay requests one GPU, selects the NVIDIA runtime and explicitly selects CUDA in OpenModerate. Verify a known image decision and watch the model process use GPU memory and compute during uploads. Record actual clocks, temperatures, driver, CUDA build, GPU utilization and errors during the sustained window. Keep one run with identical inputs on CPU. Report the change in both moderation latency and completed publications/s while the API stays within its targets. A cloud CPU deployment needs the CPU results for its capacity estimate. [NVIDIA telemetry](https://docs.nvidia.com/deploy/nvidia-smi/index.html)

### Inspect moderation decisions before changing the policy

For a synthetic **publication** rehearsal on one RTX 3090, layer `values-moderation-enforcement.yaml` over the workstation values and supply the private IP and matching text URL. It starts with one API replica, one photo worker, a CPU image endpoint and a GPU text endpoint. The observation-only overlay below exercises a different experiment. [Exact model, commands and Grafana checks](moderation-model-selection.md)


For the Java upload and shared-template trial, including Helm values and queries for comparing actual rejections with shadow reasons, use the [moderation prototype runbook](moderation-prototype.md).

Start a local Ollama server with the cached `gemma3:4b` model (use `ollama pull gemma3:4b` on first use). The prototype uses Python 3.10+, Pillow and Tesseract with English language data. It sends the fixtures to loopback and writes synthetic results under `.data/moderation-prototype/`. Run it from the repository root.

```sh
python3 scripts/moderation-prototype.py
```

Open the printed run directory. Start with `review.md` for the items that would be blocked, the policy reason, which checks flagged them and where the model disagreed with the fixture label. `decisions.jsonl` records each completed case as it finishes. `run.json` records the model digest, policy, enabled checks and run status. A failed check leaves the item undecided unless a successful check already supplied a block reason. A failed run exits nonzero.

Edit a copy of the [trial policy](../../scripts/fixtures/moderation-prototype-policy.json), give it a new version and vary one rule at a time. Rerun with `--policy path/to/policy.json --compare path/to/prior-run` to see changed decisions and reasons. Keep good-faith discussion, family activities and generic teasing in the comparison alongside the harmful examples. Use `--cases path/to/cases.json` for a fresh labelled set. Each case takes a synthetic ID, title, question, expected reason and an optional sign (`card`) or local fixture image (`image`, relative to the case file). Use synthetic or appropriately licensed fixtures. Child-exploitation examples in this trial use harmless text or approved benign fixtures. Visual detection of sexual imagery and child exploitation requires separate qualification. These experiments are independent of real-user publication and reporting.

## Checking the existing Fedora private beta

On the existing k3d installation, select its private kubeconfig and use the workstation tools on `PATH`. Read the expected rehearsal fingerprint from the signed APK with `apksigner verify --print-certs`. Supply it in uppercase, colon-separated SHA-256 form. Set `production.rehearsalSigningSha256` in the private site values if the commissioning APK uses a site-specific signer. The chart uses that fingerprint alongside the Play certificate when serving both associations.

```sh
export KUBECONFIG="$HOME/.local/share/howuliking-beta/kubernetes/kubeconfig"
export PATH="$PWD/.data/workstation-bench/tools:$PATH"
scripts/workstation-check cluster --context k3d-howuliking-beta --namespace howuliking-beta \
    --connector-container howuliking-beta-cloudflared
scripts/workstation-check public --admission closed --rehearsal-cert "$APK_SHA256_FINGERPRINT"
```

Revision 14 (chart 0.15.1) was verified with one desired, ready and available pod for each service. For recovery, use `charts/howuliking-workstation-0.15.1.tgz` and `notifications-r13/site-values.yaml` beside the kubeconfig.

For revision 13, the private `notifications-r13/` recovery directory contains the deployed chart and site values, the moderation image archive, the separate sender image archive, and operator files. Restore the pinned sender image as well as the earlier backend images.

For the earlier backend-only release, the durable site overlay is `backend-site-values.yaml` beside that kubeconfig. Its sibling directory `moderation-0.11.2-r4/` contains the packaged chart, private site overlay, image mapping and checksum-verified API, migration and CPU model archive. Use it with the original backend image set when recovering the same release. Apply it after `values-production.yaml` for upgrades. Add the invited media and observability settings when their volumes and credentials are ready. In the native K3s bundle, the deployer waits for baseline credentials before the upgrade, then waits for newly created storage and monitoring ExternalSecrets after Helm installs them. [Workstation results and remaining gates](../adr/done/workstation-release-evidence.md#fedora-workstation-evidence-28-november-2026)

## Production site inputs

Use a dedicated namespace with a NetworkPolicy-enforcing CNI. Provision the private database, backups, DNS, TLS, connector and production telemetry before installation. Core services render as ClusterIP. The connector needs a stable private source address as observed by the ingress pod. Route the private admin hostname to the ingress Service and set the backend CIDR to the API pods' actual source range. Test the allowed and denied paths on the target CNI. Spring validates the public issuer and fetches its public signing keys through the private HTTPS listener on 9443. The origin serves the same JWKS on the public auth hostname. Configure HTTPS from the connector to Nginx and verify the origin hostname in the tunnel settings. [Tunnel and admission checks](workstation-benchmarks.md#invite-only-https-origin)

The credential-only bootstrap can run with the production overlay and the site's OpenBao storage settings. Full application rollout requires a site values file with `production.origin.{apiHost,authHost,adminHost,connectorIP,backendCIDR}` and registry digest references for `images.{api,migrate,sender,nginx,kratos,pgdog,redis,model}`. During backend bring-up, set `production.deferModeration=true` to omit the model Deployment and its image requirement. The API still requires the private model to approve a photo before publication. Enable the model with its pinned image and verify moderation before taking tester uploads. The production overlay starts the application and model with the workstation CPU requests, memory budgets and four inference threads. Size these requests for the target host and repeat the mixed run there.

The production chart requires exactly **one API replica and one notification-service replica** after bootstrap. Set both `production.apiReplicas` and `production.senderReplicas` to `1`. Use `production.senderMode=subscriptions-only` while external push is off. A legacy site file with a zero sender count must be updated and its worker credentials provisioned before upgrading. Sites running a Firebase rehearsal must explicitly select `production.senderMode=firebase`.

Both Deployments use rolling updates with `maxUnavailable: 0` and `maxSurge: 1`. Kubernetes waits for a ready replacement before retiring the old pod. Budget for an extra pod of each service if they roll together. After rollout, `kubectl get deployment api notification-service -n "$APP_NAMESPACE"` should show `1/1` ready for both. A node outage can still interrupt both services.

Seed one OpenBao KV v2 object per Secret at `secret/<namespace>/<secret-name>`. The production chart syncs nine baseline Secrets including the notification-service bundle and a separate Firebase Secret only in delivery mode. Media and observability each have their own bundle. Provision the public ConfigMaps separately. All environment variable values are strings. Keep production credentials, JWKS private keys and the site file containing local infrastructure details outside Git.

| Object | Required contents and consumer |
| --- | --- |
| ConfigMap `app-db-ca` | `root.crt` for the database / PgDog chain. Java, Flyway and Kratos mount it under `/run/db-tls`. Use a hostname that matches each certificate. |
| Secret `app-migrations` | `RATING_MIGRATION_JDBC_URL` for the **direct primary**, `RATING_MIGRATION_USER`, `RATING_MIGRATION_PASSWORD`. The Helm pre-install/pre-upgrade Job must succeed before workload rollout. Use compatible forward migrations. |
| Secret `app-pgdog` | `pgdog.toml`, `users.toml`, listener key/cert and upstream CA. Start with the hosted template, set actual upstream names, enable listener TLS and upstream verify-full, point TLS files at `/config/` and set the upstream pool budget. [PgDog template](../../config/pgdog/hosted.example.toml) |
| Secret `app-api` | `RATING_JDBC_URL` for PgDog with explicit primary routing, `RATING_DB_USER`, `RATING_DB_PASSWORD`, `RATING_REDIS_URL`, `RATING_SUPPORT_EMAIL`, `RATING_AUTH_ADMIN_TOKEN`, `RATING_MODERATION_API_KEY`, `RATING_SCRAPE_TOKEN`, and `RATING_STORAGE_{ENDPOINT,UPLOAD_ENDPOINT,REGION,BUCKET,ACCESS_KEY,SECRET_KEY}`. Enter the actual full variable names. Set mobile association and moderation allowlist settings for the release. The chart supplies the HTTPS URLs and JWT settings from the origin names. |
| Secret `app-redis` | `redis.conf` with `requirepass` and `password` with the matching value for authenticated probes. API and sender use the corresponding private Redis URL. |
| Secret `app-identity` | PostgreSQL `DSN` for the dedicated identity database with TLS verification and query parameters `max_conns=8&max_idle_conns=8` for the single beta replica, `SECRETS_COOKIE`, `SECRETS_CIPHER`, `COURIER_SMTP_CONNECTION_URI` and `COURIER_SMTP_FROM_ADDRESS`. Kratos runs its own migrations. With workstation runtime admission, Nginx gates native registration and starts closed. |
| Origin / identity keys | TLS Secret `app-origin-tls` covering all three origin names. Secret `app-signer` with `signing.jwks.json`, ConfigMap `app-public-jwks` with matching `public.jwks.json` and Secret `app-origin-admin` with the matching `admin-authorization.conf`. |
| Invited workstation monitoring | `production.observability` installs the private Grafana stack. Seed `app-observability` and initialize the monitoring database role. [Service dashboards and settings](workstation-observability.md) |
| Notification service | Secret `app-sender` supplies `RATING_JDBC_URL`, `RATING_DB_USER`, `RATING_DB_PASSWORD`, `RATING_REDIS_URL` and a distinct `RATING_SCRAPE_TOKEN`. Firebase delivery additionally requires `RATING_FIREBASE_PROJECT_ID` and `app-firebase/credentials.json`. |

The invited overlay sets `production.senderReplicas=1` and `production.senderMode=subscriptions-only`. Apply [the subscription-worker grants](../../config/workstation/notification-subscriptions.sql) to the migrated app primary with `psql`, then set the login password privately. Add `howuliking_subscriptions` to PgDog’s `users.toml` for the application database with `pool_size=3` and `min_pool_size=0`. Synchronize the PgDog bundle and reload PgDog before starting the worker. The service polls every 15 seconds and clears a dirty revision after successfully refreshing Redis. Its login cannot read device tokens or claim queued deliveries. In-app Activity is committed and served by the API.

For the app and sender, use a PgDog JDBC URL of the form `jdbc:postgresql://pgdog.<namespace>.svc.cluster.local:6432/howuliking?sslmode=verify-full&sslrootcert=/run/db-tls/root.crt&options=-c%20pgdog.role%3Dprimary`. Use the equivalent direct-primary TLS settings for Flyway. Keep a separate database login and DSN for Kratos. Enable PostgreSQL statement statistics and I/O timing on the hosted primary, match durable commit and pool settings to the workstation baseline, then repeat the mixed workload on the target disks.

```sh
chart=config/benchmarks/workstation/chart
# Use the dedicated site context with the release namespace as its default.
kubectl config set-context "$APP_CONTEXT" --namespace="$APP_NAMESPACE"
helm lint "$chart" -n "$APP_NAMESPACE" -f "$chart/values-production.yaml" -f "$SITE_VALUES"
helm template app "$chart" -n "$APP_NAMESPACE" -f "$chart/values-production.yaml" -f "$SITE_VALUES" |
  kubectl --context "$APP_CONTEXT" apply --dry-run=server -f -
```

Run the server-side preflight after installing the production ESO CRDs and webhook. At first installation bootstrap and unseal OpenBao, sync the credentials and then upgrade the same release to run the migration and start workloads. [Production deployment and existing-site upgrade](production-secrets.md)

The invited overlay provisions per-pod scrapes, filtered logs and OTLP in the application namespace. For sites with a separate monitoring stack, use private per-pod scrapes from Prometheus in the `monitoring` namespace with label `app.kubernetes.io/name=prometheus`, including the Spring bearer token. Configure redacted stdout collection, OTLP endpoint, trace export and an operator alert receiver at the site. Rotate mounted keys with a coordinated rollout, verify origin TLS/JWKS and private deletion after rotation, and confirm restore and mobile upload checks before admitting testers. [Hosted environment settings](../configuration.md) · [Operational alerts](../adr/done/0005-push-notification-service.md#operating-the-sender)

## Invited workstation media

The private gateway accepts signed staging PUTs on port 8333. Its single SeaweedFS pod also needs its own volume RPC on port 9340 via its service name. Verify a signed staging PUT, byte-identical private read and unsigned-write denial after deployment. TCP readiness and bucket lifecycle can succeed while the volume write path is broken.

Helm installs a private SeaweedFS gateway and creates its `photos` bucket. The 40 GiB request binds to the live SSD volume. Spring signs path-style URLs for the existing public API hostname. Only signed PUTs to the expected staging JPEG keys reach storage through the public listener. Reads, list, publish and delete use the private TLS listener on 9443 and bucket-scoped credentials. NetworkPolicy admits the Nginx origin and an optional TCP health probe to the S3 port. [Storage design](../adr/done/0002-private-beta-photo-storage.md) · [SeaweedFS S3 configuration](https://github.com/seaweedfs/seaweedfs/wiki/Amazon-S3-API)

1. On Fedora run `./workstation-media "$PRIVATE_INPUT_DIR/media"` once for a fresh instance. Merge the two fields in `media/api-storage-fields.json` into the protected `app-api.json`. Store `media/app-storage.json` at `secret/$APP_NAMESPACE/app-storage` using the same OpenBao procedure as the other bundles. Helm supplies the bucket, region, public and private endpoints. Preserve the gateway identities across upgrades and coordinate rotation with both deployments.
2. After `./workstation-deploy backend`, set `MEDIA_OPERATOR_FILE="$PRIVATE_INPUT_DIR/media/operator.credentials"` and export it. `./workstation-media-lifecycle` uses the local cluster and a loopback port-forward to set the two-day `staging/` rule on a fresh bucket. It reads it back and stops on conflicting rules. The tunnel connection command runs this check before activation.
3. For off-host backups, quiesce photo writers, capture the matching PostgreSQL backup and export the `approved/` prefix with S3 object keys intact. Encrypt before transferring off the workstation, keep the decryption key separately and apply the 30-day backup retention and deletion replay procedure. On an isolated instance, restore approved objects under the same keys, confirm the two-day staging rule, verify an authorized read and deny a second account. Record the restore duration and backup age before inviting testers. Use a private port-forward and the protected operator credentials for backup tooling. [Restore checklist](../adr/done/0013-workstation-acceptance-and-store-review.md)
