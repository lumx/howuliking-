# Backend operations

Choose the section for the site you are operating. The [rollout checklist](../../TODO.md#private-beta-follow-ups) records outstanding gates.

## Existing persistent k3d beta

From the repository root on the beta workstation, use the private kubeconfig and the existing tunnel container. This read-only check reports the installed chart and Helm revision, verifies credentials and workload readiness, and reports the active notification sender and alert route.

```sh
export KUBECONFIG="$HOME/.local/share/howuliking-beta/kubernetes/kubeconfig"
export PATH="${KUBECONFIG%/*}/tools:$PATH"
scripts/workstation-check cluster --context k3d-howuliking-beta --namespace howuliking-beta \
  --connector-container howuliking-beta-cloudflared \
  --observability-access-file "${KUBECONFIG%/*}/observability-access.values.json"
```

For a closed-admission site, the public check verifies the Cloudflare-facing routes and the signing association. Set `APK_SHA256_FINGERPRINT` to the fingerprint of the exact signed commissioning APK.

```sh
scripts/workstation-check public --admission closed --rehearsal-cert "$APK_SHA256_FINGERPRINT"
```

For a rollout comparison, set `CHART_ARCHIVE` to the exact application chart in the checksum-verified candidate bundle. Read the candidate's `version` from its metadata and compare it with the installed release. To check a previously recorded revision, pass `--expect-revision` to the cluster check above.

```sh
helm show chart "$CHART_ARCHIVE"
helm --kube-context k3d-howuliking-beta -n howuliking-beta list --filter '^app$' -o json
```

For the invited beta, carry the private observability Access values file in the exact values sequence used for both the candidate render and the Helm upgrade. Before applying the candidate, compare its dashboard hostnames, Grafana JWT configuration, and dashboard network policies with the installed manifest. The cluster check above compares the deployed Access settings and running Nginx routes against the private file after rollout. [Observability Access verification](workstation-observability.md#cloudflare-access)

When a shared Java base changes, rebuild the API, migration runner, notification sender and both privacy deployments’ shared image. Scan the exact OCI digests, including Ubuntu packages and Java dependencies. Record scanner severity and database date. An image-only rollout can reuse the installed chart and schema. Confirm the rendered diff changes only the intended image references. [Worker packaging](privacy-worker.md)

For an application-only upgrade, verify a protected database backup, render the installed chart with the pinned image overrides, and confirm the intended resource diff. Run compatible Flyway migrations on the existing primary and refresh any runtime grants before starting the replacement workloads. For releases that first write all-votes-in, round-sent, or round-reminder events, apply the candidate migrations through V55 or V57 as appropriate. Start compatible sender workers before the upgraded API accepts writes. Check read permission for the migrated Activity view and the V57 device capability column. For the API with overload protection, apply V59 and check the four admission gauges on every ready API pod. [Notification rollout order](android-push-release-check.md#sign-off) · [API overload guard](workstation-production-tuning.md#api-burst-admission) · [Application chart](application-chart.md#checking-the-existing-fedora-private-beta)

Use the [origin certificate check](workstation-observability.md#origin-certificate-expiry) for renewal. For public failures, follow [Cloudflare, tunnel and origin troubleshooting](#cloudflare-tunnel-and-origin-troubleshooting). Open the owner’s [Cloudflare dashboard links](workstation-observability.md#cloudflare-access) for logs, traces, product analytics and crashes, or go directly to the [private alert inbox](workstation-observability.md#private-alert-inbox).

For consented beta product events, use the [live Umami export runbook](umami.md#live-beta-export) to check the private database link, exporter heartbeat, and withdrawal.

The 7 December security closeout records the Cloudflare Free edge settings, the V59 rollout, and the local recovery and Android emulator results. [Private beta security closeout](../adr/done/workstation-release-evidence.md#private-beta-security-closeout-on-7-december-2026)

For a release that includes V73, run Flyway on the existing primary and check that the runtime and sender roles retain read access to `visible_activity`. The migration preserves the view columns and grants. An application rollback can retain V73. An export-ready Activity item is visible only to its owner while the referenced ZIP is ready and unexpired. [Export lifecycle](gdpr-requests.md#download-first)

For V74, provision the moderation worker, observe decisions, then enable automatic removals after the updated API and appeals client are available. [Asynchronous moderation rollout](asynchronous-moderation.md)

For the browser moderation release, verify a protected database backup and check Flyway through V62 before switching the origin. Provision the owner in both Cloudflare and the private app configuration, then verify the moderation host and the public API boundary together. [Moderation rollout and verification](../../apps/moderation/README.md#cloudflare-setup) · [Invited beta deployment evidence](../adr/done/workstation-release-evidence.md#invited-beta-deployment)

For iOS and Android crash reporting, provision GlitchTip through the production chart and verify delivery through the Cloudflare API hostname. [GlitchTip deployment](application-chart.md#glitchtip-crash-reporting) · [Mobile crash reporting](android-push-release-check.md#mobile-crash-reporting)

### Cloudflare, tunnel and origin troubleshooting

On the persistent k3d beta, use the [cluster and public checks](#existing-persistent-k3d-beta) to test the Docker connector and the two public hostnames. On native K3s, run `./workstation-check cluster --context "$APP_CONTEXT" --namespace howuliking-live` from the extracted bundle. For a closed site, follow with `./workstation-check public --admission closed`. The bundled checker reads the signing fingerprint recorded at packaging. If the cluster is healthy and a public check fails, inspect the hostname, tunnel route and origin certificate using the [private Cloudflare checks](../adr/done/0013-workstation-acceptance-and-store-review.md#keep-the-workstation-private-behind-cloudflare) and [HTTPS origin procedure](workstation-benchmarks.md#invite-only-https-origin).

### Workstation ownership and cleanup

Use Helm release `app` in `howuliking-beta` with context `k3d-howuliking-beta` for the persistent beta. Use the packaged `workstation-deploy` entry point below for native K3s in `howuliking-live`. Keep synthetic capacity traffic on the isolated rehearsal or disposable loopback Compose project. Check the [combined host budget](workstation-resource-budget.md#invited-beta-on-10-december-2026) before scaling. The beta connector reaches Nginx on 8443. Private worker and API routes use 9443.

| Owner | Persistent store on the invited workstation |
| --- | --- |
| API and notifications | Shared `howuliking` PostgreSQL database. The sender reads application tables and commits delivery state there. A future split requires a durable event handoff and independent delivery state. |
| Kratos | Separate `kratos` database on the same PostgreSQL instance and 16 GiB retained claim on the home NVMe. |
| Umami | Dedicated PostgreSQL instance in Compose with Docker volume `howuliking-umami-beta_analytics-data`. |
| GlitchTip | Separate `rating_crash` database on the shared PostgreSQL instance and a 10 GiB uploads claim on the home NVMe. |
| Metrics, logs, traces and dashboards | Six retained HDD claims for Prometheus, Loki, Tempo, Grafana, Alloy and Alertmanager. |
| OpenBao | 5 GiB data claim on the home NVMe and 2 GiB audit claim on the HDD. |
| Media | SeaweedFS has a 40 GiB claim backed by a loop file on the home NVMe. Monitor free space in both filesystems. |

Run `scripts/workstation-capacity mixed-moderation` from the repository root to exercise the three-replica API, fixture sender and CPU image moderation together on loopback. [Benchmark setup](../../config/benchmarks/compose-capacity/README.md)

Set `spec.ttlSecondsAfterFinished: 86400` on standalone beta migration Jobs. Check completion, age, ownership and TTL before cleaning up old Jobs. Keep retained volumes tied to their owner and recovery procedure. All eleven claims were bound at the 10 December review. [Storage backing](workstation-resource-budget.md) · [Recovery checks](production-secrets.md#workstation-restore-check-on-10-december-2026)

## Fresh native K3s workstation

Build the candidate bundle with [workstation-release](../../scripts/workstation-release) and prepare the [pinned image archives](../../scripts/workstation-images) specified in the [commissioning procedure](../adr/done/0013-workstation-acceptance-and-store-review.md#1-connect-and-prepare-the-workstation). Follow that procedure from the extracted bundle on the intended Fedora host. It covers the private site inputs, bootstrap, OpenBao initialization, database grants, backend deployment and tunnel connection in order. The deploy helper checks the selected cluster against the host's native K3s installation.

[Production site inputs](application-chart.md#production-site-inputs) · [Fresh secret bootstrap](production-secrets.md#bootstrap-a-fresh-release) · [Application rollback](production-secrets.md#application-release-rollback)

## Disposable rehearsal

Use synthetic accounts, databases, storage and credentials. Follow the [benchmark procedure](workstation-benchmarks.md#single-api-compose-control) for local load tests. The [Android observability rehearsal](../adr/done/mobile-rehearsal-evidence.md#android-observability-rehearsal--9-december-2026) records verified paths from the app through Umami, Loki, Tempo, Grafana, GlitchTip, and Alertmanager. For Firebase delivery on a disposable native K3s workstation, follow the [isolated sender procedure](../adr/done/0013-workstation-acceptance-and-store-review.md#4-qualify-android-notifications-on-the-workstation). Its subscriptions-only reset applies to that rehearsal site. Use the existing beta check above to inspect the persistent sender.

For a synthetic account export and erasure rehearsal, see the [GDPR request runbook](gdpr-requests.md).

## Cloud cutover

Keep the workstation's backup material on private local storage. The [recovery inventory](production-secrets.md#workstation-recovery-inventory-29-november-2026) records which stores have been recovered. Follow the [OpenBao snapshot and restore procedure](production-secrets.md#rotation-and-recovery) and the [media backup procedure](application-chart.md#invited-workstation-media) for those stores.

For the hosted cluster, use the [production secret and chart procedures](production-secrets.md#prepare-the-site). Before cloud cutover, retrieve an independently stored, encrypted backup set and demonstrate a matched restore on an isolated site. [Matched recovery procedure](production-secrets.md#verify-an-off-host-recovery-set) · [Cloud rollout checklist](../../TODO.md#hetzner-production-gate)

## Firebase, alerts and moderation

The site's `production.senderMode` controls backend delivery. In `firebase` mode, the API enqueues notifications and the sender dispatches them. The `subscriptions-only` value selects a readiness-only worker with external delivery disabled. The app obtains a device token after account opt-in and OS permission. In-app Activity remains available when a person declines push. [Sender operations and queue recovery](../adr/done/0005-push-notification-service.md#operating-the-sender) · [Firebase sender network policy](firebase-sender-network.md)

Workstation alerts go to the private Grafana dashboard and Alertmanager inbox by default. Enable the owner-only browser console and rehearse the urgent report flow before expanding the invited beta. [Moderation console setup](../../apps/moderation/README.md#cloudflare-setup) · [Alert routing](workstation-observability.md#private-alert-inbox) · [HDD log delivery](workstation-observability.md#log-delivery-and-recovery-on-the-hdd)

Use the moderation console to add starter phrase rules, evaluate a draft against labeled examples, and activate private-beta rules. The application chart guide covers the migration, observation mode and prior-revision recovery. [Text rules](../../apps/moderation/README.md#text-rules) · [Application chart guide](application-chart.md#invited-workstation-moderation)

After changing a runbook, command or heading, check local references from the repository root.

```sh
python3 scripts/workstation-release-docs.py --check .
```
