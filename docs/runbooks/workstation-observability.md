# Observability on the invited workstation

## Cloudflare Access

Open the **How u liking? Observability** application from the [Cloudflare Access launcher](https://zhaveli.cloudflareaccess.com) or use a direct link. Cloudflare sends a one-time PIN to the allowlisted owner email. The Access session lasts one hour and covers all four dashboard hostnames.

| Dashboard | What to open |
| --- | --- |
| [Grafana](https://howuliking-grafana.zhaveli.com) | **Operations → Service overview** for metrics. Use **Operations → Service logs** or **Explore → Loki** for logs, and **Explore → Tempo** or a log record’s **Trace** link for sampled traces. |
| [Alertmanager](https://howuliking-alertmanager.zhaveli.com) | Firing alerts, labels and silences. |
| [Umami](https://howuliking-umami.zhaveli.com) | Read-only **Overview** and **Events** for the separate beta website. [Analytics collection and local administration](umami.md#owner-dashboard-through-cloudflare) |
| [GlitchTip](https://howuliking-glitchtip.zhaveli.com) | Mobile crash issues. Select **Continue with Cloudflare Access** if GlitchTip needs to start its app session. [Crash reporting](application-chart.md#glitchtip-crash-reporting) |

Create the self-hosted application for the four complete hostnames and verify its single exact-email Allow policy before creating proxied DNS records. Each tunnel ingress rule requires the same Access audience and team. Route Grafana, Alertmanager and GlitchTip through the verified TLS ingress and use the covered API hostname as the origin TLS server name. Keep the corresponding dashboard HTTP hostnames for Nginx routing. Grafana also verifies the Access token’s signature, issuer and audience. Its browser user can query data in Explore. The local Grafana checker can continue using its existing service credential. [Access token validation](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/application-token/) · [Grafana JWT authentication](https://grafana.com/docs/grafana/latest/setup-grafana/configure-access/configure-authentication/jwt/)

Carry the private `production.observabilityAccess` values into the next Helm render. Confirm the three dashboard origin routes, `GF_AUTH_JWT_ENABLED`, and the two ingress-to-dashboard network policy entries before applying the candidate. Keep Prometheus, Loki, Tempo, Alloy, telemetry ingestion and storage on their private paths. To withdraw dashboard access, revoke the owner’s Access sessions and remove the Allow policy or the corresponding tunnel rules. Check each published hostname signed out and verify the owner’s dashboard view after authenticating.

A signed-out redirect verifies the Cloudflare Access entry point. To check for a missing origin virtual host, send an unsigned request from the connector network using the dashboard HTTP Host and the configured API TLS server name. The dashboard virtual host should return HTTP 403. A 404 calls for checking `server_name` in the running Nginx configuration. Umami uses its own Compose proxy and tunnel route. Verify its private heartbeat and dashboard proxy separately. [Umami dashboard verification](umami.md#owner-dashboard-through-cloudflare)

On repeat visits, the browser can reuse fingerprinted Grafana JavaScript and CSS under `/public/build/` for one day. Verify that only successful bundle requests without a response cookie receive `private, max-age=86400, immutable`. Dashboard pages, queries, logs and errors retain `private, no-store`. No shared cache is needed.

The Grafana home page opens **Operations → Service overview**. Choose a dashboard in the directory above the health graphs. The links carry the selected time range. On a detail page, use **Overview** to return, a neighboring dashboard link to stay in the same folder, or **All dashboards** to switch topics. Only enabled dashboards appear. Existing dashboard URLs still work, but individual panel IDs may have changed.

The firing-alerts graph shows zero when the site rules are evaluating and no alerts are firing. A gap means the evaluation signal is stale. Dashed orange lines mark thresholds. Check **Firing alerts** for rules that have met their duration and volume requirements.

| Folder | Dashboards | When to use them |
| --- | --- | --- |
| API | [Traffic and admission](https://howuliking-grafana.zhaveli.com/d/site-api) · [API latency and errors](https://howuliking-grafana.zhaveli.com/d/site-endpoints) · [Nginx traffic and limits](https://howuliking-grafana.zhaveli.com/d/site-nginx) | Compare slow routes with admission waits and Nginx timing. |
| Runtime | [Application and services](https://howuliking-grafana.zhaveli.com/d/site-services) · [Spring Boot](https://howuliking-grafana.zhaveli.com/d/site-spring) · [JVM by service and instance](https://howuliking-grafana.zhaveli.com/d/site-jvm) | Find a busy replica and isolate its JVM. |
| Data | [PostgreSQL performance](https://howuliking-grafana.zhaveli.com/d/site-database) · [PostgreSQL maintenance and pools](https://howuliking-grafana.zhaveli.com/d/site-postgres) · [Redis health](https://howuliking-grafana.zhaveli.com/d/site-redis) | Compare slow statement IDs and database CPU with connection waits, checkpoints and Redis pressure. |
| Infrastructure | [Deployments and collectors](https://howuliking-grafana.zhaveli.com/d/site-infrastructure) · [Workstation hardware](https://howuliking-grafana.zhaveli.com/d/site-host) · [Docker containers](https://howuliking-grafana.zhaveli.com/d/site-docker) · [Kubernetes workloads and pods](https://howuliking-grafana.zhaveli.com/d/site-kubernetes) | Check pod restarts, CPU limits, host capacity and release history. Requires the k3d beta collector. |
| Moderation | [Moderation and appeals](https://howuliking-grafana.zhaveli.com/d/site-moderation) · [Photo processing](https://howuliking-grafana.zhaveli.com/d/site-photos) | Compare queue delay, review duration, decisions and appeals. |
| Notifications | [Push notifications](https://howuliking-grafana.zhaveli.com/d/push-delivery) · [Firebase Cloud Messaging](https://howuliking-grafana.zhaveli.com/d/site-firebase) | Follow local processing and provider calls. Firebase appears only with active Firebase senders. |
| Workers | [Analytics export](https://howuliking-grafana.zhaveli.com/d/site-analytics) · [GDPR workers](https://howuliking-grafana.zhaveli.com/d/site-privacy) | Inspect enabled export and privacy jobs. |
| Operations | [Service overview](https://howuliking-grafana.zhaveli.com/d/site-overview) · [Telemetry pipeline](https://howuliking-grafana.zhaveli.com/d/site-telemetry) · [Service logs](https://howuliking-grafana.zhaveli.com/d/site-logs) | Check probes, alerts, scrape health, trace delivery and service logs. |

The invited profile provisions nine monitoring deployments and six retained HDD claims. Loki stores logs, Prometheus stores metrics, Tempo stores traces, Grafana stores its database, Alertmanager stores silences and notification state, and Alloy stores collection positions. Grafana queries Prometheus, Loki and Tempo. Alertmanager receives firing alerts privately. The invited beta uses a receiver with zero notification integrations. On an upgrade, the file provider retires obsolete dashboards it owned. Grafana may retain an empty legacy folder named **Workstation services**. Empty folders from an older release can remain visible.

### Photo upload timing

On **Moderation → Photo processing**, compare **Reservation to successful upload** with **Upload dispatch delay**. Completion covers the client transfer, scheduled backoff and processing through the final database update. Only committed successes contribute. Dispatch covers the interval after a worker attempt becomes due. A high completion time with short dispatch delays can reflect a slow transfer or a retry. Check the backlog and rejection counts before drawing conclusions from successful uploads alone.

With the [internal upload webhook](application-chart.md#internal-upload-webhook) enabled, **Storage callbacks in 15 minutes** shows `rating_photo_webhook_total` by outcome. A `ready` event claimed or queued work. An `ignored` event found no eligible reservation. Compare `denied` with credential rotation, `invalid` with the bucket and filters, and `error` with database availability. The dispatch timer measures the claim round trip for immediate callbacks. It excludes network delivery and moderation.

`StorageWebhookDeliveryFailed` fires after one minute with at least three failures in five minutes, or at least three successful uploads in fifteen minutes without accepted callbacks. For a silent receiver, verify storage DNS, port 8082 policy, service endpoints and the notification mount. Inspect aggregate signals only. Verify a fresh scrape and successful synthetic upload after recovery.

Use `sum by (outcome) (rate(rating_photo_jobs_total{outcome=~"waiting_for_transfer|retry"}[5m]))` to distinguish missing staging objects from processing retries. These are attempts per second. One slow transfer can cause several checks. Compare with staging GETs before changing the recovery interval, which does not control the short transfer checks.

In the store beta, **Pre-publication content checks** measures both variants together. Check **Pre-publication checks in 15 minutes** for incomplete attempts and **Malware scans in 15 minutes** for unavailable scans. A completed timer can still represent an incomplete check. `BetaPhotoChecksIncomplete` warns when at least three incomplete attempts or unavailable scans occur across replicas in five minutes and the condition lasts a minute. It does not count flagged content. An idle interval can have no p95 value.

### OpenBao and credential health

Start on **Operations → Service overview**. The client probe follows the same Kubernetes Service as External Secrets Operator (ESO). When a sealed pod leaves the ready endpoints the client probe can fail without receiving an HTTP status. The chart also probes `openbao-internal`, the headless Service that publishes unready members. Both checks use HTTPS, the site CA and the certificate name `openbao.<namespace>.svc`. Neither requires a token, follows redirects or exposes a public endpoint.

On releases with only the client probe, including beta revision 71, use the [member status check](production-secrets.md#restart-recovery) directly. Check for **OpenBao member HTTP status** to identify the new dashboard configuration.

| Member status | Interpretation and next step |
| --- | --- |
| 200 | The member answered normally. If the client probe fails, check Service endpoints, DNS and policy. If only synchronization fails, inspect the store and ESO. |
| 503 | The member normally reports a seal. Confirm with `bao status` and verify the reason for the seal before recovery. |
| 501 | The member reports an uninitialized store. Check the namespace and persistent volumes before taking any action. |
| 0 or no sample | Check the probe scrape, DNS, CA, certificate name and member reachability. This alone does not establish a seal. |

**Credentials needing attention** counts failed resources in the namespace. Open **Telemetry pipeline → Credential readiness by resource** to find affected names. A Ready condition can outlive a stopped controller. The cluster check separately verifies refresh timestamps. It rejects missing timestamps, ages above 15 minutes and clock skew more than one minute into the future.

The updated rules combine failures from the two OpenBao probes into one critical alert after two minutes. While the client probe explicitly fails, the same namespace’s credential failures stay visible in Grafana without generating a cascade of alerts. Missing probe data alone does not suppress credential failures. After the client path recovers, persistent failures raise one critical alert per namespace after two minutes. Verify fresh synchronization before closing the incident. [December recovery evidence](../adr/done/workstation-release-evidence.md#openbao-recovery-on-17-december-2026)

### Infrastructure on the existing beta

Keep `monitoring.betaInfrastructure=true` only for `howuliking-beta`. The user timer publishes a snapshot every 30 seconds. A small Nginx container beside Prometheus serves exactly one file on pod loopback. The monitoring pod mounts only the dedicated snapshot directory from the host, read-only. It receives no Docker socket, host credentials or Kubernetes API token. The host collector uses the existing workstation tools, Python with psutil, Docker default context, curl, NVIDIA tools and the private site kubeconfig. It reads beta container statistics, pod and workload state, the Kubernetes metrics API and the last ten app releases. Only selected resource names, versions, state and numeric measurements enter the snapshot.

On upgrade, replace the host collector as well as the chart. The eighth source reads PodMetrics for `postgres-0` in `howuliking-beta-data`. Verify that the existing collector identity can get that named resource in `metrics.k8s.io`. Confirm `beta_source_up{source="postgres"}` is one and both resource series are present. An unavailable database sample leaves a gap and does not interrupt application pod collection.

From the checkout on the existing machine, install the collector before enabling the chart input.

```sh
root="$HOME/.local/share/howuliking-beta/kubernetes"
install -d -m 755 "$root/volumes/beta-infrastructure"
install -m 700 scripts/beta-infrastructure "$root/collect-infrastructure"
install -m 600 config/workstation/howuliking-beta-infrastructure.{service,timer} "$HOME/.config/systemd/user/"
systemctl --user daemon-reload
systemctl --user enable --now howuliking-beta-infrastructure.timer
systemctl --user start howuliking-beta-infrastructure.service
```

Check the timer’s last run and **Collector health** before acting on resource graphs. The snapshot can remain readable if the producer stops. The stale snapshot alert checks its timestamp. Allow at least two distinct snapshots and scrapes for rates. A GPU runtime mismatch can occur after a host update. The collector can use a matching installed Flatpak NVML runtime for its own NVIDIA process. It leaves the host driver unchanged.

The Docker node includes the nested pods. Do not sum those two layers. CPU and memory ratios appear only where a container has that limit. The OOM panel shows the most recent termination reason and can miss intermediate restarts. A Helm annotation marks a revision observed within two minutes of deployment. Check the history for status and rollbacks. To withdraw, remove the chart input first, then disable the user timer.

### Compare JVM instances

Choose **Application and services**, then **JVM by service and instance**. Set **Service** to `spring` for the API and leave **JVM instance** on All. Each line identifies one scrape target. Select the outlier and a healthy peer over the same time range. Check uptime and scrape gaps before interpreting resets. Compare the heap baseline after GC with allocation rate and pause time. If CPU is low during slow requests, compare blocked threads, executor queues and database pool waiters. An address can change on pod replacement. Use **Kubernetes workloads and pods** to check restarts and memory limits.

Runtime links preserve the service and instance. Use **Spring Boot** to check startup, readiness time, Logback warnings and Hikari pool waits. Startup values describe the current process. The ready timer measures startup through application runners. Check probes for current readiness. Logback counts include events filtered out of Loki.

### Investigate moderation and notifications

On **Moderation and appeals**, compare dispatch delay with review P95. Growing delay with stable processing time points to a backlog. Compare incomplete attempts with exhausted jobs and provider timings. Open **Review failures and retries** for the fixed worker event and use **Trace** to inspect a retained attempt. Automatic takedown latency appears only when removal is enabled.

On **Push notifications**, compare overdue work with wakeups, claims, local batch time and worker failures. Open **Firebase Cloud Messaging** for provider wait, response codes, cooldowns and retries. Acceptance latency includes time in the queue. An accepted response cannot confirm handset receipt. Use panel links to find sampled dispatch and provider spans in Tempo. Dispatch starts a new trace linked to its originating requests.

The production profile defaults to 10% sampling before Alloy. A trace ID in Loki can therefore have no corresponding trace in Tempo, even on failure. Check **Telemetry pipeline** for export failures and dropped data. Before relying on the dashboards during incidents, verify a synthetic retry, log-to-trace lookup and reverse lookup in an isolated installation, and confirm who receives alerts. The invited receiver has no outbound integrations.

### Follow a slow request

Open **API latency and errors** for the expanded view. Prometheus evaluates five-minute bucket rates every minute and records per-route percentiles. Select one status class or All. All pools observations before calculating percentiles. The first samples appear after two scrapes and a rule evaluation. There is no backfill for older ranges. If a graph is empty, check the `api-latency` rule group and route volume. The Grafana checker exercises a 24-hour range at four-minute steps. Keep the two-million-sample query limit in place.

On **PostgreSQL performance**, CPU and memory cover the shared primary on the existing beta. The database filter applies to SQL metrics. The exporter samples up to 100 statements from `pg_stat_statements`. It retains call counts and execution seconds by statement ID without SQL text. Slowest statements ranks 15-minute means at the range end. A rare statement can miss the shortlist, and IDs need two samples and new calls to appear. Verify the extension in the exporter database and metrics role access before rollout. Check exporter scrape duration and memory after enabling collection.

Use P50, P95 and P99 with route volume to distinguish common delays from a long tail. Latency panel links open server spans lasting at least 750 ms for the selected time range. Expand a slow request log to open its own sampled trace. Status filtering affects the latency charts. Error shares always use all statuses. UNKNOWN can include pre-handler failures.

Open **API → Nginx traffic and limits** to compare upstream time with request duration. Active connections are sampled at request completion. Bandwidth excludes Grafana requests. A missing limiter series can mean no request used a limit zone. **Runtime → JVM by service and instance** shows heap, garbage collection, blocked threads, executor occupancy and queued work. On **Data → PostgreSQL maintenance and pools**, compare mean PgDog query time with Hikari connection acquisition time. The query average covers only traffic through PgDog.

### Diagnose an empty graph

Start with **Service overview → Telemetry pipeline** and check the affected job, scrape duration and related counters. A zero is a measurement. An empty query can mean no matching traffic, an absent metric or an unavailable data source. For a query error, compare the response status in the panel inspector with a retry before changing instrumentation.

The provisioning check compares Grafana panel IDs and expressions with the installed ConfigMap. It reports dashboard and panel IDs for queries that returned no finite sample or no matching logs under at least one filter. Check the All selection and a longer range before investigating a missing event. The full check requires fresh application scrapes and continuously exported worker and API metrics on each discovered replica. It can pass during an idle period without generating requests or sending a notification.

For **Photo moderation time · P95**, check **OpenModerate results in 15 minutes** and worker health together. Asynchronous mode measures calls in the moderation worker. Other enabled profiles use the API. Retries can call the provider again and reused evidence does not make a new call. A quiet window has no latency percentile. Check the product snapshot gauge before interpreting photo backlog, urgent reports or overdue push work.

For trace gaps compare Alloy exports with Tempo intake and look for early sampling drops, refused spans and Tempo discards. Short differences can reflect batching. With production observability enabled, search Tempo for `{ resource.service.name = "moderation-worker" && name = "moderation.review" }` after review activity. Each claimed attempt starts a trace. A fresh image check adds a `photo.moderate` child span. Idle polls produce no review spans. Both the worker sampling probability and Alloy tail sampling affect the results.

After an upgrade, compare the installed chart and the API and sender image digests with the same release bundle. The moderation worker runs the API image. Check the Prometheus filters for PostgreSQL and Redis if exporter samples disappear. The full cluster check requires samples less than 90 seconds old for each target, including WAL, both checkpoint counters, temporary bytes per configured database, Redis client memory and evictions, moderation queue ages and pre-registered outcomes. Firebase mode also requires active batches, expiry, retry counters and acceptance latency buckets. A healthy target alone cannot confirm that these metrics arrived.

### Investigate a Grafana timeout

Record the UTC time and HTTP status. In **Service overview → Telemetry pipeline**, compare **Grafana origin responses** and **Grafana time to response headers · P95**. In Explore, select Loki and use `{job="nginx"} |= " service=grafana " |= "status=504 "`. Compare the total duration, upstream status, connection time and time to response headers in seconds. A dash indicates a missing upstream measurement. The timing record excludes paths, queries, addresses and credentials.

If no matching origin record appears, check log intake and the tunnel and Access routes for that interval. Compare Grafana's own request and data source timings before changing timeout settings. For repeated Live reconnections, verify an authenticated HTTP 101 upgrade on `/api/live/ws`. The [Grafana reverse proxy guide](https://grafana.com/tutorials/run-grafana-behind-a-proxy/) describes the [WebSocket headers](https://nginx.org/en/docs/http/websocket.html).

### Monitoring upgrades and pressure signals

The first upgrade to chart 0.17.2 changes pod annotations across the monitoring stack. Plan a collection gap for the single-replica services. Subsequent changes to replica-count rules or the database allowlist restart only Prometheus. Grafana reads live dashboard files through its file provider. Restart Alertmanager after changing the contents of its external route secret.

With `monitoring.hostTargets`, enable the node exporter filesystem and meminfo collectors. Only the configured data mountpoints and available and total memory are retained. The live checker verifies these samples and the enabled worker scrapes. When asynchronous moderation is enabled, Prometheus and OpenModerate read their respective keys from the configured moderation secret. Keep the model key identical across the API and worker during the transition.

A two-minute connection wait warning identifies Hikari or PgDog by job. Check request latency and active connections before increasing a limit. Redis client pressure warns after five minutes at 115 clients or above 8% of maxmemory in client buffers. Investigate client evictions, rejected connections and sustained failed wake-ups alongside PostgreSQL queue age. Redis carries hints and PostgreSQL retains the work. Check WAL disk usage separately from the write rate in `pg_stat_wal`.

The existing beta uses `monitoring.postgresDatabases: [howuliking, kratos]`. Fresh installations use `[howuliking_live, howuliking_identity_live]`. This site value supplies both the Prometheus database-label allowlist and the Grafana database selector. The live check requires session-count and temporary-byte series for each configured database, including idle databases.

Metrics-server reports current per-pod CPU and memory through `kubectl top pods --containers`. The beta Prometheus scrape configuration collects application and service metrics. The beta snapshot collector supplies historical per-pod CPU and memory. The optional private host disk exporter is absent on this installation. Use the read-only filesystem check below for current free capacity. The budget lists every workload’s requests, limits and measured working set. [Workstation resource budget](workstation-resource-budget.md)

Umami keeps product events in its own database and dashboard. **Workers → Analytics export → Umami export age** measures time since the latest successful reconciliation, including an idle check. A healthy heartbeat alone does not confirm export. Compare failures and primary pool wait before investigating the destination. For service health, set `production.umamiHealthURL` to a private, reachable `/api/heartbeat` URL. A Compose instance bound to loopback needs a private access-controlled route for the probe. Leave the value empty until available. Check **Notifications → Push notifications → External phone delivery** for the configured sender mode. Sender health is visible even without deliveries. Provider timing needs dispatch traffic. A gap in the 5xx share or full-batch ratio can mean no matching traffic or missing samples. Check **Telemetry pipeline** before interpreting gaps.

## Private alert inbox

Open **Grafana → Operations → Service overview → Firing alerts** for current and recent firing rules. **Service overview → Telemetry pipeline** shows alert counts held by Alertmanager and Prometheus handoff failures. For an alert’s labels, start time and silences, open [Alertmanager](https://howuliking-alertmanager.zhaveli.com) through Cloudflare Access. The loopback connection is available for workstation recovery.

```sh
kubectl --context k3d-howuliking-beta -n howuliking-beta port-forward --address 127.0.0.1 svc/alertmanager 9093:9093
```

Visit [the private inbox](http://127.0.0.1:9093) while that command runs. A rule first becomes pending in Prometheus. If its condition persists for the configured interval, Prometheus marks it firing and sends it to Alertmanager. On recovery the alert clears from the inbox. Grafana can show the prior firing period within Prometheus retention. A silence suppresses notifications for matching labels while Prometheus continues evaluating the rule.

| Signal to start with | When it triggers | First check |
| --- | --- | --- |
| Public API, auth or private service probe | Probe fails for 2 minutes, or either required Cloudflare target disappears for 2 minutes | Find the failed service under **Operations → Service overview**. For a public endpoint check the tunnel and origin. |
| OpenBao service or member unavailable | A check fails or its result disappears for two minutes | Compare [client and member health](#openbao-and-credential-health) before investigating individual credentials. |
| Credential synchronization failed | At least one failure persists in the namespace for two minutes without a confirmed client outage | Inspect resource readiness and refresh timestamps, then the SecretStore and ESO. |
| PostgreSQL or Redis unreachable | Exporter reports it cannot reach the service for 2 minutes | Open the database or Redis dashboard and check exporter health and database readiness. |
| Photo jobs not progressing | More than 8 processing for 10 minutes, or dispatch overdue by more than 120 seconds for 2 minutes | Check the worker, storage and model timings under **Moderation → Photo processing** and **Moderation and appeals**. |
| Prometheus cannot hand off alerts | No discovered Alertmanager for 2 minutes, or delivery errors or queue drops in a 5-minute window that stays positive for 2 minutes | Check **Service overview → Telemetry pipeline**, then the Alertmanager Service and pod. A handoff failure can be visible only on the Prometheus side. |
| Rule evaluation failure | A rule group’s failure counter increases within 5 minutes and the condition holds for 1 minute | Port-forward `svc/prometheus 9090:9090` in the same context and inspect the group on `/rules`. |

The live workstation defaults to a dashboard-only receiver. The `app-observability` OpenBao bundle supplies the mounted `alertmanager.yaml` configuration. Keep `production.alertmanagerRoute=dashboard` for the private beta and leave its receiver free of notification integrations.

```yaml
route:
  receiver: private-dashboard
receivers:
  - name: private-dashboard
```

Chart 0.15.6 checks the public association and signing-key JSON through Cloudflare. A fallback HTML page, an empty key set or the wrong app association fails the corresponding probe. The public certificate panel shows the TLS chain presented at the edge.

For free off-host delivery, create a Telegram bot, start a private chat with it and record the chat’s numeric ID. Use this receiver in the private OpenBao configuration described below. Replace both example values there and keep paid broadcasts disabled. Only the alert name, severity and firing or resolved status are sent. [Telegram bot limits](https://core.telegram.org/bots/faq) · [Alertmanager Telegram receiver](https://prometheus.io/docs/alerting/latest/configuration/#telegram_config)

```yaml
route:
  receiver: operator
  group_by: [alertname, severity]
receivers:
  - name: operator
    telegram_configs:
      - bot_token: "REPLACE_IN_OPENBAO"
        chat_id: 123456789 # Replace with the operator chat ID.
        send_resolved: true
        parse_mode: ""
        message: '{{ .Status }} {{ .GroupLabels.alertname }} ({{ .GroupLabels.severity }})'
```

A staffed destination is an optional site change. Set `production.alertmanagerRoute=staffed` only after placing a complete, validated `alertmanager-staffed.yaml` under the same `app-observability` OpenBao object. The chart mounts that key as Alertmanager's active configuration; store any provider URL, credential or recipient inside OpenBao, never in the site values file or release archive. The default dashboard receiver remains available as a separate key for rollback. The post-deploy checker confirms which Secret key the pod mounts and that Alertmanager loaded a configuration. It does not send a test notification. Validate a future receiver with `amtool check-config` in a `--network=none` container, then verify firing and recovery against a local fake receiver before enabling a staffed destination. Keep the current workstation route local until that operator arrangement is explicitly ready.

Private monitoring shares the workstation’s failure domain. If the host is off, its dashboards and alert evaluator are offline too. [Site rules](../../config/benchmarks/workstation/chart/live-observability/site-alerts.yaml) · [Application and Redis rules](../../config/observability/alerts.yaml) · [Alertmanager routing configuration](https://prometheus.io/docs/alerting/latest/configuration/)

## Origin certificate expiry

The public probe measures the certificate presented by Cloudflare. The operator check reads the public certificate chain mounted by the workstation ingress and checks each expiry against a 30-day lead time. Supply the public CA bundle used by the connector to check its expiry at the same time. The cluster and store checks also check the mounted origin certificate.

```sh
scripts/workstation-check origin-tls --context k3d-howuliking-beta --namespace howuliking-beta \
  --origin-ca-file "$TUNNEL_PUBLIC_CA"
```

Renew the leaf with the API, auth and private admin names covered, using the existing CA when it remains valid. Update the origin TLS material in OpenBao, wait for the refreshed ExternalSecret, and reload the ingress through a controlled rollout. For a CA rotation, install overlapping trust on the connector and API before switching the leaf. Recheck both public HTTPS routes and the API's private identity connection after the rollout. [Secret rotation](production-secrets.md#rotation-and-recovery) · [Tunnel CA settings](https://developers.cloudflare.com/tunnel/reference/origin-parameters/)

## Monitoring limits on the invited workstation

The production chart sizes query work and recovery for one Grafana operator and a shared 5400 RPM disk. Before tuning, nine monitoring pods used 676 MiB in one Metrics API sample. They requested 944 MiB in total and had 2,992 MiB of combined limits. Rehearsal runs its own monitoring stack with a separate Prometheus budget.

| Component | RAM request / limit | Runtime settings |
| --- | --- | --- |
| Prometheus | 128 / 384 MiB | Four simultaneous queries, 2 million samples per query, 30-second scrape and rule intervals. A query exceeding the sample limit fails. Narrow its selector or increase the range step. [Query flags](https://prometheus.io/docs/prometheus/latest/command-line/prometheus/) |
| Loki | 128 / 384 MiB | WAL replay flushes at a 128 MB ceiling. The candidate limits background chunk flushes, retention deletion workers and concurrent query work to two each. Check replay time, compactor progress and free space after a long outage. [WAL recovery](https://grafana.com/docs/loki/latest/operations/storage/wal/) · [Compactor settings](https://grafana.com/docs/loki/latest/configure/#compactor) |
| Tempo | 256 / 1,024 MiB | Two Go execution threads, four concurrent querier jobs, up to eight search or metrics jobs per incoming query, and eight backend reader workers. Excess work queues. Check search latency and queue errors before increasing parallelism. [Tempo 2.10 configuration](https://grafana.com/docs/tempo/v2.10.x/configuration/) |
| Alloy | 128 / 320 MiB | 4 MiB HTTP input limit, 224 MiB collector memory limit with 48 MiB spike allowance. The invited collector holds up to 12,000 traces for a 30-second tail sampling decision window. The sampler retains errors, slow traces and a sample of healthy traffic. The log sender batches up to 1 MiB or five seconds. |
| Grafana | 192 / 512 MiB | SQLite uses write-ahead logging. The file provider checks dashboard definitions every 30 seconds. The Prometheus data source takes its minimum interval from the scrape configuration. Loki graphs use a 30-second minimum interval. |
| Alertmanager | 32 / 128 MiB | A single instance uses the retained claim with cluster gossip disabled. |
| PostgreSQL exporter | 32 / 96 MiB | Tracks statement calls and execution seconds, database size, sessions, deadlocks, transactions, block reads/hits, temporary writes, retained WAL bytes, PostgreSQL 17 checkpoints and active vacuum phases. Vacuum samples appear only during a vacuum. [Exporter collectors](https://github.com/prometheus-community/postgres_exporter#flags) |
| Redis exporter | 16 / 48 MiB | Two-second connection timeout. The scrape excludes key values, key scans and command-latency histograms. |
| Blackbox exporter | 32 / 96 MiB | TCP, model and OpenBao probes time out after four seconds, HTTP after five and HTTPS after seven. |

For a quick performance check, select the last hour and open **Inspect → Stats** on **Endpoint availability**. With 30-second scrapes, expect about 121 rows per continuously reporting endpoint. Compare request time at the same range and endpoint selection. The certificate panel fetches one remaining lifetime per HTTPS endpoint at the end of the range.

Verify dashboard queries over the full retention window under representative load. In isolation, test sample limits, Loki recovery after an abrupt stop, trace retrieval and exporter coverage. [Earlier monitoring trials](https://github.com/lumx/howuliking-/blob/3d6a930a3177f7632196e9161021f1110ad711e8/docs/runbooks/workstation-observability.md#monitoring-limits-on-the-invited-workstation)

## Read an API burst in Grafana

Open **API → Traffic and admission** on the invited workstation or **API and infrastructure** in the synthetic stack. On the invited dashboard, match admission refusals to in-flight requests using the instance and traffic labels. Compare the same instance in **Hikari waiters by replica**. Each gauge reports the value at scrape time. The `lane_limit` reason identifies a saturated read, ballot or ordinary-write lane. The `total_limit` reason identifies the shared per-replica limit. Use **Application → Databases and connection pools** to compare Hikari waiters with PgDog clients waiting. When asynchronous moderation is enabled, **Oldest pending moderation review** shows whether review work is building up. The **Telemetry pipeline** job selector includes the enabled moderation and privacy workers. The admission panels begin showing data when the API publishes the metrics. The production Helm profile samples 10% of API traces through `tracing.sampleRate`, while the synthetic chart defaults to full sampling when trace export is enabled. Sampling does not affect request logs.

Both v1 and v2 use the same admission metrics. An admission refusal marks the recorded span as an error but skips the completion log to limit noise during overload. Use **API admission refusals** for the rate and reason. A 503 may have no corresponding Loki record. Only traces that pass head sampling reach Alloy.

## Find an event in Loki

Open **Operations → Service logs**, select one or more log sources, and narrow the time around the incident. **Contains any** filters both panels. The default searches the last hour across configured sources for warning and failure terms or HTTP 5xx. These are text matches. Select **All** under **Contains any** to include successes, routine lifecycle messages and other statuses. A failure and completion can describe the same request. Use the API metrics for request counts. **Matching records** previews the newest 200 matches. The volume graph covers the selected time range. To see more records or search for an exact phrase, a numeric field, or a known request ID, open Grafana Explore, choose Loki, and use LogQL. Narrow the stream and time first, apply a literal line filter next, then parse the remaining records. Request and trace IDs stay in the record body. For a sampled trace still in retention, expand the API or sender record and follow its **Trace** link. From a Tempo span, open its logs to search API and sender records for the trace ID from two minutes before the span through two minutes after it. Widen the time range for delayed batches. A matching ID can be a sender origin link. Head sampling happens before Alloy, so a missing trace does not rule out an error. [Loki query practices](https://grafana.com/docs/loki/latest/query/bp-query/)

| Investigation | Explore query |
| --- | --- |
| API completions over 750 ms | `{job="spring"} \|= "API request completed" \| json \| line_format "{{.message}}" \| regexp "durationMs=(?P<ms>[0-9]+)" \| ms > 750 \| __error__=""` |
| API retention failures | `{job="spring"} \|= "API retention failed"` |
| Photo retries | `{job="spring"} \|= "will retry"` |
| Push provider failures | `{job="notifications"} \|= "Push provider failure"` |
| API failures | `{job="spring"} \|= "API request failed"` |
| One known request | `{job="spring"} \|= "REQUEST_ID" \| json \| requestId="REQUEST_ID"` (replace both placeholders) |
| Upstream errors at Nginx | `{job="nginx"} \|= "status=5" \| logfmt \| status=~"5[0-9]{2}"` |
| OpenBao or ESO warnings and failures | `{job=~"openbao\|external-secrets"} \|~ "(?i)warn\|err\|fail"` |

For a retention failure, check the table and exception class, then compare the same time window with database and connection pool health. These cleanup tasks run in the API, separate from the privacy workers. The event excludes SQL, row data and exception messages. A later successful cleanup emits no event, so silence alone cannot confirm recovery.

Alloy reads allowlisted containers in the application namespace and the scoped ESO release. Nginx emits response codes, timings, connection and byte counts and a fixed rate limiter state. It excludes paths and client addresses. API and sender records pass structured allowlists. API completions retain the method, route template, response status and elapsed milliseconds. Retry messages identify the failed operation and exception class. Sender durations ending in `_us` are microseconds. A Firebase cooldown records the pause deadline in `blockedUntil`. Zero counts are retained when present. Other collected containers emit a severity or lifecycle word, with fixed phrases for recognized privacy queue and Kratos mail failures. No recipient or queue record is needed to identify the failed step. The [beta signal timer](umami.md#existing-beta-k3d-node) reports Umami service state and fixed log signals. Native Fedora can use the separate journal input. The private OpenBao audit file, general host journal, application PostgreSQL server log and Umami product events remain outside Grafana log search. Cloudflare is monitored with HTTPS probes from the cluster. Use the private host journal for connector troubleshooting.

## Retention and disk placement

| Data | Placement and policy |
| --- | --- |
| All invited-workstation Loki streams | 90 days on the HDD, including redacted API and sender records, Nginx timings, reduced infrastructure logs and optional Umami service signals. Choose a custom time range in Grafana to compare releases. |
| Umami product events | 90-day window in the instance’s own PostgreSQL database. The hourly sweep starts at 89 days 23 hours. [Expiry and erasure](umami.md#raw-event-expiry) |
| Original pod output and persistent system journal | The invited node’s pod files are on the HDD. The Fedora host journal still resolved to NVMe in the 7 December workstation mount audit. Verify `/var/log/journal` separately before applying the bundled journal policy, which rotates daily with a 90-day age limit and an 8 GiB shared budget. These raw, operator-only sources can contain more information than Loki. |
| Standalone Docker stdout and stderr | Docker JSON logs stay under the NVMe-backed data root. [Deferred placement work](../../TODO.md#verify-public-beta-observability) |
| OpenBao audit file | Separate private HDD claim, initially 2 GiB. Set and test restricted file rotation and `SIGHUP` per the secrets runbook. Loki retention applies only to Loki. |
| Prometheus and Tempo | Separate HDD claims, up to 14 days or 1 GB for metrics and 72 hours for sampled traces. |
| SeaweedFS media | Invited and synthetic media use separate credentials, buckets in separate instances, and separate retained SSD volumes. The invited claim requests 40 GiB and the synthetic claim requests 16 GiB. Both share the hard filesystem ceiling with the other SSD-backed Helm claims. |

Loki places chunks, the write-ahead log, TSDB active index/cache and compactor state under `/loki` on the HDD. Its 24-hour index and persistent compactor enforce the 90-day workstation policy. Loki uses day-long query splits with up to two parallel TSDB subqueries per query to limit concurrent reads on the 5400 RPM disk. Deletion runs asynchronously. Retention changes apply to newly ingested logs. The initial 64 GiB claim is a sizing assumption. Local PV capacity describes scheduling and does not enforce a filesystem quota. Measure on-disk growth daily during the first week, including the audit file, journal and runtime. Reserve at least 20% free and allow for compaction and image imports. Loki's intake graph reports uncompressed bytes. Check retained blocks and actual free space on Fedora. [Loki retention](https://grafana.com/docs/loki/latest/operations/storage/retention/) · [Kubernetes local volumes](https://kubernetes.io/docs/concepts/storage/volumes/#local)

### Log delivery and recovery on the HDD

Alloy’s log sender waits up to five seconds to fill a batch, sends immediately at 1 MiB, and uses a 30-second request timeout. It retries HTTP 429 responses and transient failures with bounded backoff up to 30 seconds between attempts. Keep the collector running while Loki restarts so the waiting batch can be delivered. A collector crash can still interrupt an unacknowledged batch. The raw pod log files are the retained source for recovery within their rotation window. [Alloy log delivery](https://grafana.com/docs/alloy/latest/reference/components/loki/loki.write/)

Loki writes acknowledged entries to its HDD WAL and replays them before readiness. Each collector and Loki pod has a 90-second termination window and uses its existing persistent volume. After a restart, check Loki readiness and look up a recent known log record. Review `WorkstationLokiDeliveryDropped`, `WorkstationLokiWalCorruption`, the existing disk-full and retention alerts, and the HDD free-space panel. Loki keeps its 90-day retention window. Alloy holds up to 12,000 traces for tail sampling and decides after 30 seconds. [Loki WAL](https://grafana.com/docs/loki/latest/operations/storage/wal/)

For the persistent beta, roll the collector while Loki is ready and verify a fresh log. Then roll Loki while the collector stays up. Query for the same log after restart, generate a fresh request, and verify a sampled error trace in Tempo. Check `/var/log/pods` and the Alloy, Loki and Tempo claim paths from the k3d node with `df -T`. On this workstation all four resolved to `/dev/sda1` during the rollout. Verify the device again after host or mount changes. [Production rollout evidence](../adr/done/workstation-release-evidence.md#hdd-logging-and-tracing-rollout-on-7-december-2026)

For recovery, the operator checks the [installed release](README.md#existing-persistent-k3d-beta) and its history. Identify the last compatible revision before the affected change. Compare its shared configuration, images and schema requirements with the running site. An intermediate revision can already include the changed ConfigMap. The [7 December rollout record](../adr/done/workstation-release-evidence.md#hdd-logging-and-tracing-rollout-on-7-december-2026) documents that case.

```sh
helm --kube-context k3d-howuliking-beta -n howuliking-beta history app
```

For an operator-approved monitoring-only rollback, confirm the revision needs no migration hooks. Set `ROLLBACK_REVISION` to the verified revision. Let Alloy and Loki finish their termination windows, then repeat the delivery checks above and the workstation cluster check.

```sh
helm --kube-context k3d-howuliking-beta -n howuliking-beta rollback app "${ROLLBACK_REVISION:?select a verified revision}" --no-hooks --wait --timeout 5m
```

### Place local Compose logs on the HDD

Use the [HDD log overlay](../../config/workstation/compose.hdd-logs.yaml) for a local Compose project. Point `OBS_HDD_LOG_ROOT` to a new private directory on the verified HDD. The API and sender write their structured files there. Alloy reads those directories with read-only mounts, and Alloy positions, Loki data and Tempo data use separate directories under the same root. PostgreSQL data, PostgreSQL WAL and media retain their configured paths.

```sh
export OBS_HDD_LOG_ROOT=/absolute/path/on/hdd/local-compose-logs
install -d -m 0700 "$OBS_HDD_LOG_ROOT"
for directory in api notifications alloy loki tempo; do
  install -d -m 0777 "$OBS_HDD_LOG_ROOT/$directory"
done
docker compose -f compose.yaml -f compose.observability.yaml \
  -f config/workstation/compose.hdd-logs.yaml --profile traces config --quiet
```

Use the same file set when starting the API, sender and collectors so producers and readers share the HDD paths. For an existing Compose project, stop the affected writers and collectors during an authorized window, copy their retained data to the prepared HDD directories with ownership and attributes preserved, and verify the copy before switching mounts. Keep the original volumes available for recovery. Docker’s `json-file` driver stores stdout and stderr separately under Docker’s data root. A host-wide journal or Docker log relocation needs a separate administrator cutover. For capacity-test reports, set `CAPACITY_REPORT_DIR` to a writable directory on the HDD. [Compose capacity tests](../../config/benchmarks/compose-capacity/README.md)

### Place the workstation filesystems before starting K3s

#### Existing private beta k3d node

The k3d node starts through `howuliking-beta-node.service`, which depends on both filesystems and the audit and pod log bind mounts. Check the original files beneath the mounts and the protected restore set under `/var/backups/howuliking-beta/` before any storage work. Fedora’s journal and container images are separate.

The six observability claims and 40 GiB media claim use explicit local paths and the Retain policy. Keep the OpenBao audit claim’s identity and storage class. Verify the audit directory and node logs on the HDD and media on the SSD. [Original storage cutover](https://github.com/lumx/howuliking-/blob/3d6a930a3177f7632196e9161021f1110ad711e8/docs/runbooks/workstation-observability.md#existing-private-beta-k3d-node)

To verify the seven bound claims on the running site, point `KUBECONFIG` at the site's kubeconfig and use the host-side mount anchors. They are present before the node starts.

```sh
volumes="$HOME/.local/share/howuliking-beta/kubernetes/volumes"
./scripts/workstation-storage site-volumes --check --context k3d-howuliking-beta \
  --namespace howuliking-beta --k3d-node k3d-howuliking-beta-server-0 \
  --hdd "$volumes/howuliking-hdd" --ssd "$volumes/howuliking-ssd"
```

The one-time cutover helper is `scripts/workstation-k3d-mounts`. Run it as root only for the verified workstation disk, original SSD image and existing claim in an authorized maintenance window. It verifies physical backing, saves and tests protected restore copies, leaves the original directories intact and compares device/inode identities after restart. On recovery, stop the node before changing its mounts. The copy in the old directories reflects the time of cutover. Preserve subsequent writes from the HDD before using a previous copy.

#### Native K3s installations

1. Mount the verified ext4 HDD at `/srv/howuliking-hdd` and the separately capped Fedora SSD filesystem at `/srv/howuliking-ssd` before provisioning volumes. Verify both physical devices and available space.
2. On the fresh machine, bind a dedicated HDD directory at `/var/log` and another at `/var/lib/rancher/k3s/agent/containerd` before installing K3s. The latter covers containerd's rotating log and puts its image cache and snapshots on the HDD too. The K3s datastore and local SeaweedFS volume can still use the SSD. For an existing installation, stop writers and migrate the directories offline with ownership, ACLs, xattrs and SELinux contexts preserved. Confirm the copy before mounting over existing paths. Configure PostgreSQL operational logs under `/var/log/postgresql` or send them to journald. For standalone Umami Compose on Fedora, add `-f config/workstation/compose.umami-journal.yaml` after `-f compose.umami.yaml` in the checkout. [Kubernetes node logging](https://kubernetes.io/docs/concepts/cluster-administration/logging/) · [K3s containerd paths](https://github.com/k3s-io/k3s/blob/main/pkg/agent/config/config.go)
3. Make the mounts persistent and ordered at boot. Example bind entries for `/etc/fstab`, after configuring both UUID mounts and creating each source and target directory:

   ```fstab
   /srv/howuliking-ssd/k3s-storage /var/lib/rancher/k3s/storage none bind,x-systemd.requires-mounts-for=/srv/howuliking-ssd 0 0
   /srv/howuliking-hdd/var-log    /var/log                            none bind,x-systemd.requires-mounts-for=/srv/howuliking-hdd 0 0
   /srv/howuliking-hdd/containerd  /var/lib/rancher/k3s/agent/containerd none bind,x-systemd.requires-mounts-for=/srv/howuliking-hdd 0 0
   ```

   For the K3s unit, install a systemd drop-in containing `[Unit]` and `RequiresMountsFor=/srv/howuliking-hdd /var/log /var/lib/rancher/k3s/agent/containerd /srv/howuliking-ssd /var/lib/rancher/k3s/storage`. Keep SELinux enforcing. Restore the Fedora policy labels for the mounted destinations and assign persistent container volume labels to the app-owned local PV directories. For instance, register `/srv/howuliking-hdd/howuliking-(live|bench)-[^/]+(/.*)?` with `semanage fcontext -a -t container_file_t` before provisioning app volumes, and the corresponding rule on the SSD. Verify `ls -Zd` and exercise a write through each pod. After mounting the HDD and preserving existing journal files, install the host-wide journal policy from the bundle:

   ```sh
   sudo install -D -m 0644 60-howuliking-journal.conf /etc/systemd/journald.conf.d/60-howuliking-journal.conf
   sudo systemctl restart systemd-journald
   sudo journalctl --flush
   sudo journalctl --disk-usage
   ```

   At 8 GiB, an average of about 91 MiB/day uses the full raw journal budget over 90 days. Loki has its own storage and expiry. Confirm `/var/log/journal` and `/var/log/pods` exist on the HDD. Kubelet rotation can start at 10 MiB per file and three files per container. Review and qualify raw log expiry separately, including quiet pods.
4. On the prepared host, `workstation-deploy bootstrap` and `backend` call `workstation-storage live` before Helm. The helper checks the local cluster, actual mount and rotational media, checks the default K3s provisioner path, reserves separate retained volumes for the six observability stores, the OpenBao audit file and photos, and verifies bindings after rollout. It requires sudo for host directory setup. If using a different HDD path set `WORKSTATION_LOG_MOUNT`. If resizing before first install, match `WORKSTATION_LOKI_GIB` to the site value `production.logStorageSize`. For an existing bound claim, plan an offline backed-up copy and restore to the new volume before upgrading. Bound claims and retained directories are never automatically repurposed.
5. For HDD and SSD free-space monitoring, enable a private node exporter on Fedora and put its address in `monitoring.hostTargets` and actual mounts in `monitoring.logMountpoint` and `monitoring.ssdMountpoint` in the private site values. Prometheus collects size, available bytes and read-only status for the two configured mounts. Both share one capacity panel. The disk exporter appears in the scrape-job filter. Alertmanager signals low space, missing per-mount measurements and read-only mounts. The full workstation check requires each configured exporter to report both mounts writable with at least 20% available. Loki disk-full write failures and stalled retention are monitored even without the host exporter.

The 100 GB is one hard limit shared by Helm filesystem claims on the SSD. The per-claim requests guide scheduling. With the invited profile the six observability claims request the HDD class. Default local-path volumes, including OpenBao data, follow the configured provisioner path. The benchmark overlay requests 8 GiB per database claim. Fedora, the host PostgreSQL data directory and the K3s control-plane datastore have separate disk budgets. The HDD handles Loki, the audit file and raw logs.

From the release bundle, repeat `./workstation-storage live --context "$APP_CONTEXT" --check` after reboot. For the synthetic benchmark, first run `./workstation-storage benchmark --context "$BENCH_CONTEXT" --ssd /srv/howuliking-ssd` on the benchmark node. From the checkout, pass the disk overlay on the first install:

```sh
./scripts/workstation-bench install -f config/benchmarks/workstation/chart/values-workstation.yaml \
  -f config/workstation/values-benchmark-disks.yaml
./scripts/workstation-storage benchmark --context "$BENCH_CONTEXT" --ssd /srv/howuliking-ssd --check
```

## First installation

This procedure runs from the extracted release bundle at its root and targets the fresh native K3s installation in `howuliking-live`. `workstation-deploy bootstrap` and `backend` validate that `APP_CONTEXT` is the same local cluster as `sudo k3s`; they cannot target the existing k3d beta in `howuliking-beta`. For that running site, use its actual context and namespace for checks only. Start with the [runbook index](README.md) for the right operator flow.

1. On a fresh database run `./workstation-db prepare`, then `./workstation-db passwords` to set the migration, API, identity and dormant Firebase sender logins. Set `./workstation-db metrics-password` separately for the monitoring login, which has `pg_monitor`, a three-connection limit and no application table grants. Allow its TLS connection through the site firewall and PostgreSQL authentication policy. Preserve the application and identity credentials on an existing installation.
2. Before the full Helm upgrade, seed the additional OpenBao bundle. Create `app-observability.json` in the operator's private directory, with string fields from the table below. Keep the private directory off the release archive. The standard namespace reader policy already covers the new path.
3. Run `./workstation-deploy backend`. The installer imports the nine monitoring images, waits for credential synchronization and waits for all monitoring pods. Confirm provisioning with `./workstation-grafana --context "$APP_CONTEXT" --provisioning-only`. Once the tunnel connects, `./workstation-check cluster --context "$APP_CONTEXT"` also verifies service scrapes, endpoint health and both public probes.

| OpenBao key | Private operator input |
| --- | --- |
| `grafana-password` | A new random initial Grafana admin password. Grafana stores its password in its persistent database. Coordinate later changes there and in the credential bundle. |
| `postgres-uri` | Direct primary, for example `postgres.site.internal:5432/howuliking_live?sslmode=verify-full&sslrootcert=/run/db-tls/root.crt`. Supply the matching CA in `app-db-ca`. |
| `postgres-password` | Password for `howuliking_metrics` |
| `alertmanager.yaml` | Dashboard-only Alertmanager YAML shown above. The private beta receiver needs no delivery credentials. |
| `alertmanager-staffed.yaml` | Optional full Alertmanager configuration for an explicitly staffed destination. Select it with `production.alertmanagerRoute=staffed`; keep provider configuration and credentials in this OpenBao value. Validate through `amtool check-config` and a local fake receiver before enabling it. |

```sh
bao kv put -mount=secret "$APP_NAMESPACE/app-observability" "@$PRIVATE_INPUT_DIR/app-observability.json"
```

## Operator access

Use [Cloudflare Access](#cloudflare-access) for the existing invited site. For a native K3s installation, the operator can open Grafana on the workstation at `http://127.0.0.1:3000` using the intended Kubernetes context and an unused loopback port.

```sh
kubectl --context "$APP_CONTEXT" -n howuliking-live port-forward --address 127.0.0.1 svc/grafana 3000:3000
```

The checker uses the initial admin credential from Kubernetes. For repeated checks set `GRAFANA_TOKEN_FILE` to an operator-owned 0600 file containing a Grafana service account token with dashboard and data source read/query access. It evaluates every panel through Grafana and writes only pass counts or the failing check. A quiet panel can have no samples until a relevant request, failure or delivery occurs. The Cloudflare panels measure end-to-end availability from the cluster. A physical phone on mobile data provides the independent off-network check. An outage of the entire workstation also takes its alert sender offline.


[Workstation acceptance checklist](../adr/done/0013-workstation-acceptance-and-store-review.md)
