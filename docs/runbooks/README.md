# Backend operations

The owner operates the Linux workstation. Start with the target. For disposable Compose, use [development diagnostics](../development.md#local-observability). For the invited site, use the [cluster check](#existing-persistent-k3d-beta) or [dashboards](workstation-observability.md#cloudflare-access).

| Task | Procedure |
| --- | --- |
| Enable or roll back private storage callbacks | [Internal upload webhook](application-chart.md#internal-upload-webhook) |
| Finish the private beta security rollout | [Workstation handover for image scans, Redis TLS and off-host recovery](workstation-security-handover.md) |
| Rehearse recovery without the workstation | [Storage, custody, recovery host and privacy records](workstation-security-handover.md#prepare-for-loss-of-the-workstation) · [Drill and evidence](workstation-security-handover.md#rehearse-and-record-recovery) |
| Check the private beta before store enrollment | [Pre-enrollment check](releases.md#check-the-private-beta-before-enrollment) · [Store reviewer access](application-chart.md#store-reviewer-access) · [Photo checks before sharing](releases.md#store-beta-photo-checks) · [Malware scanning](application-chart.md#private-photo-scanner) · [Owner settings](../../apps/moderation/README.md#beta-settings) · [Preview and verify public pages](releases.md#check-store-pages) · [Public settings](../../config/workstation/store-pages.json) |
| Verify reviewer isolation | [Cloudflare MFA and account mappings](../../apps/moderation/README.md#public-beta-reviewers) · [Anonymous route probes](releases.md#running-candidate-checks) |
| Open public registration | [Architecture assessment](../../ARCHITECTURE_REVIEW.md#public-beta-assessment--16-december-2026) · [Public admission, release fingerprint and evidence](releases.md#public-admission) · [Running candidate checks](releases.md#running-candidate-checks) · [Rehearsal evidence](releases.md#rehearsal-evidence) · [Image review](releases.md#release-image-review) · [Independent restore](production-secrets.md#verify-an-off-host-recovery-set) · [Media ownership preflight](releases.md#media-ownership-preflight) |
| Check credential failures | [OpenBao and credential health](workstation-observability.md#openbao-and-credential-health) · [Restart recovery](production-secrets.md#restart-recovery) · [Recovery evidence](../adr/done/workstation-release-evidence.md#openbao-recovery-on-17-december-2026) |
| Upgrade or recover | [Migration prerequisites](releases.md#public-admission) · [Application chart](application-chart.md) · [Secrets and rollback](production-secrets.md) · [Backups and auth incidents](releases.md) |
| Connect to Fedora remotely | [Workstation SSH through Cloudflare](#workstation-ssh-through-cloudflare) |
| Investigate a failure | [Compare JVMs](workstation-observability.md#compare-jvm-instances) · [Moderation and notifications](workstation-observability.md#investigate-moderation-and-notifications) · [API and database latency](workstation-observability.md#follow-a-slow-request) · [Grafana dashboards](workstation-observability.md#cloudflare-access) · [Empty graphs](workstation-observability.md#diagnose-an-empty-graph) · [Grafana timeouts](workstation-observability.md#investigate-a-grafana-timeout) · [Logs and traces](workstation-observability.md#find-an-event-in-loki) · [Private alerts](workstation-observability.md#private-alert-inbox) · [Monitoring upgrades and pressure signals](workstation-observability.md#monitoring-upgrades-and-pressure-signals) · [Origin checks](#cloudflare-tunnel-and-origin-troubleshooting) |
| Migrate the primary backend | [V91 cutover, grants and recovery](workstation-postgres.md#template-interaction-reads) and [V92 scoring](workstation-postgres.md#batched-round-summaries-and-read-replicas) |
| Upgrade clients for V2 | [Retired operations and rollback](application-chart.md#v2-api-cutover) |
| Check the isolated backend rewrite | [Fresh database and comparisons](workstation-benchmarks.md#isolated-rewrite) |
| Change capacity | [Image budgets and database traffic](workstation-production-tuning.md#image-budgets-and-database-traffic) · [Sustained uploads](workstation-benchmarks.md#measure-sustained-uploads) · [OCR and SingGuard trials](workstation-benchmarks.md#compare-ocr-and-singguard) · [Shared resources](workstation-resource-budget.md) · [Tuning](workstation-production-tuning.md) · [API startup and burst limits](workstation-production-tuning.md#api-burst-admission) · [PostgreSQL and indexes](workstation-postgres.md) · [Relationship cleanup](workstation-postgres.md#relationship-cleanup-and-reviewer-indexes) · [Index usage and retention](workstation-postgres.md#indexes-evaluated-for-retention) |
| Release mobile | [On-demand workstation release](android-push-release-check.md#on-demand-workstation-release) · [Share a signed APK from SeaweedFS](android-push-release-check.md#share-the-verified-android-apk) · [Android upgrade](android-push-release-check.md#verify-an-in-place-android-upgrade) · [Push](android-push-release-check.md) · [Crash reports](android-push-release-check.md#mobile-crash-reporting) |
| Handle requests | [Exports and erasure](gdpr-requests.md) · [Privacy worker prerequisites](gdpr-requests.md#gdpr-workers) · [Moderation](releases.md#asynchronous-moderation-rollout) · [Templates](template-directory.md) · [Umami](umami.md) |
| Prepare another environment | [Fresh native K3s](#fresh-native-k3s-workstation) · [Disposable rehearsal](#disposable-rehearsal) · [Cloud cutover](#cloud-cutover) |

## Existing persistent k3d beta

After Docker, containerd, the node or OpenBao restarts, check [OpenBao restart recovery](production-secrets.md#restart-recovery) before concluding that individual credentials failed. Run the cluster check below after each maintenance window. It checks OpenBao before the dependent credentials, then checks the refresh time of each expected ExternalSecret. A passing application probe alone cannot establish that credentials are refreshing.

From the workstation checkout, check the installed chart, revision, credentials, ready replicas, sender and alert route. The cluster check compares the API and worker [moderation settings](application-chart.md#invited-workstation-moderation) with the release. When [Redis TLS](../configuration.md#workstation-redis) is enabled, it also checks the listener settings and each workload’s Redis credential reference. Add `--expect-revision` with the recorded revision when verifying a specific rollout.

When `production.redisTlsSecret=app-redis-tls`, the check waits for that ExternalSecret alongside the legacy Redis Secret, including during credential staging.

```sh
export KUBECONFIG="$HOME/.local/share/howuliking-beta/kubernetes/kubeconfig"
export PATH="${KUBECONFIG%/*}/tools:$PATH"
scripts/workstation-check cluster --context k3d-howuliking-beta --namespace howuliking-beta \
  --connector-container howuliking-beta-cloudflared \
  --observability-access-file "${KUBECONFIG%/*}/observability-access.values.json"
```

For closed admission, use the exact signed commissioning APK’s fingerprint to check public routes and signing association.

```sh
scripts/workstation-check public --admission closed --rehearsal-cert "$APK_SHA256_FINGERPRINT"
```

Carry the [infrastructure collector](workstation-observability.md#infrastructure-on-the-existing-beta) and [Umami signal feed](umami.md#existing-beta-k3d-node) into subsequent k3d upgrades. Check the three fresh Loki statuses after Grafana starts.

### Reproduce the installed beta

Use `scripts/workstation-beta-plan --revision "$REVISION" --output "$NEW_PRIVATE_DIRECTORY"` on Fedora before an upgrade. It reads the pinned release values and Redis certificate annotation, packages the checkout chart and performs a server-side dry run. The new directory must be outside the repository. Keep its private `site.json`, chart and `SHA256SUMS` together. For an API rollout add `--api-image "$REVIEWED_API_REFERENCE"` with the full imported digest. The command reports changed resources without printing their contents. Review the full rendered diff and hooks privately before upgrading. An empty change list means the non-hook manifests match.

Use the same checksummed chart and `-f "$NEW_PRIVATE_DIRECTORY/site.json"` for the reviewed deployment. This snapshot includes the effective private overlays. Recreate it if the installed revision changes. During certificate rotation, update `production.redisServerCertificateSha256` to the verified digest of the replacement certificate and review the Redis restart. The chart retains the staged TLS ExternalSecret.

### Upgrade checklist

1. Compare the installed API and last verified Android build with the candidate commit and [CI checks](../../README.md#github-actions). Reconcile release-only fixes. Verify the backup, schema compatibility and [rollback revision](workstation-observability.md#log-delivery-and-recovery-on-the-hdd).
2. Compare `helm show chart "$CHART_ARCHIVE"` from the checksum-verified bundle with `helm --kube-context k3d-howuliking-beta -n howuliking-beta list --filter '^app$' -o json`. Diff the rendered and installed manifests.
3. **Include the private observability Access values in the same order during render and upgrade.** Check dashboard hostnames, Grafana JWT settings and network policies. Omitting these values previously removed the dashboard routes. [Recovery record](../adr/done/workstation-release-evidence.md#dashboard-route-recovery-on-12-december-2026)
4. Use [Docker and Skopeo on Linux](releases.md#release-image-review) to package images. Pin image digests. For a Java base change rebuild the API, migration runner, sender and shared [privacy worker image](gdpr-requests.md#gdpr-workers). Scan OS and Java dependencies and record severity and scanner database date. Check image-only diffs for unintended changes.
5. Verify the [site inputs](application-chart.md#production-site-inputs) against the installed values. Carry the active Redis TLS settings, Secret name and Redis image pins into subsequent upgrades unless the rollout explicitly changes them. Migrate the direct primary, refresh grants including the [subscriptions login after V91](../../config/workstation/notification-subscriptions.sql), check Activity view access and start compatible [senders](android-push-release-check.md#sign-off) before new API writes.
6. Repeat the cluster and applicable public checks. Verify [dashboard access](workstation-observability.md#cloudflare-access), worker metrics and [burst admission](workstation-production-tuning.md#api-burst-admission) after a fresh scrape. Record revision, outcomes and gaps in [release evidence](../adr/done/workstation-release-evidence.md). Keep private values, manifests and credentials off-repo.

### Workstation tunnel replica

The named tunnel uses two `cloudflared` containers on the Fedora host. Each has a reserved address on the k3d bridge and on Umami’s internal access network. Both use the same mounted tunnel token, origin CA and private origin hostname mapping. In the persistent k3d beta, include `tunnel-replica.values.yaml` from the private Kubernetes directory in Helm renders and upgrades. It sets `production.origin.connectorReplicaIP` to the second k3d bridge address. The chart allows the two exact peers on port 8443 and trusts their Cloudflare client-IP header on the API and identity hosts. [Umami TLS and connector addresses](umami.md#owner-dashboard-through-cloudflare)

Recreate a connector with its original reserved addresses and the same pinned `cloudflared` image. Preserve the running connector while replacing its peer. For the Fedora replica, use the following command after confirming the primary’s image, mount paths and origin bridge address with `docker inspect`.

```sh
beta_state="$HOME/.local/share/howuliking-beta"
connector_image=$(docker inspect howuliking-beta-cloudflared --format '{{.Config.Image}}')
docker run -d --name howuliking-beta-cloudflared-replica --restart unless-stopped \
  --network name=k3d-howuliking-beta,ip=172.21.0.251,gw-priority=1 \
  --network name=howuliking-umami-beta-access,ip=172.24.0.250 \
  --add-host howuliking-origin.internal:172.21.0.2 --read-only \
  --user "$(id -u):$(id -g)" --cap-drop=ALL --security-opt no-new-privileges \
  -v "$beta_state/kubernetes/pki/ca.crt:/etc/howuliking/origin-ca.pem:ro" \
  -v "$beta_state/backend/cloudflared-token:/run/howuliking/tunnel-token:ro" \
  "$connector_image" tunnel --no-autoupdate run --token-file /run/howuliking/tunnel-token
```

Confirm two connector IDs with active connections in Cloudflare. Check the public API and identity routes and the protected dashboards through each connector. The replicas share the Fedora host and its network connection. [Cloudflare tunnel replicas](https://developers.cloudflare.com/tunnel/configuration/#replicas)

### Workstation SSH through Cloudflare

In Cloudflare One, look up the dedicated SSH hostname under **Networking → Tunnels → howuliking-workstation → Routes**. Its origin is the Fedora SSH listener on port 22 at the shared k3d bridge gateway. Create or verify the self-hosted Access application with an exact owner allowlist before publishing or recreating the route. Enable connector-side token validation for that application’s audience. [Cloudflare SSH setup](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/use-cases/ssh/ssh-cloudflared-authentication/)

Install `cloudflared` on the client and use a Fedora account with an authorized SSH key. Substitute the configured hostname and account in the command.

```sh
ssh -o 'ProxyCommand=cloudflared access ssh --hostname %h' fedora-user@ssh.example.com
```

After a route change, confirm both connectors applied it. Verify that a signed-out request is sent to Access and that the owner can sign in and complete SSH key authentication. To withdraw access, remove the owner’s Allow rule, revoke the application sessions, and remove the applicable Fedora authorized key. End any active SSH sessions on Fedora and check that a fresh connection is denied.

### Cloudflare, tunnel and origin troubleshooting

For k3d, run the two checks above. For native K3s, run `./workstation-check cluster --context "$APP_CONTEXT" --namespace howuliking-live` from the bundle. For closed admission, follow with `./workstation-check public --admission closed`. It reads the bundled signing fingerprint.

If the cluster passes but public checks fail, inspect [hostname and tunnel routes](../adr/done/0013-workstation-acceptance-and-store-review.md#keep-the-workstation-private-behind-cloudflare), [HTTPS origin](application-chart.md#invite-only-https-origin) and [certificate expiry](workstation-observability.md#origin-certificate-expiry). The connector uses Nginx 8443. Private workers and API routes use 9443.

### Workstation ownership and cleanup

Check [storage ownership and shared capacity](workstation-resource-budget.md) before scaling or cleanup. Set `spec.ttlSecondsAfterFinished: 86400` on standalone beta migration Jobs. Check completion, age, owner and TTL before removing old Jobs. Keep retained volumes with their recovery procedure.

## Fresh native K3s workstation

From a clean published revision, build the [bundle and three image archives](../adr/done/0012-workstation-invited-release.md#release-commands). Operator guides work offline. Development links require GitHub access to the recorded revision and exclude uncommitted changes.

Follow [commissioning](../adr/done/0013-workstation-acceptance-and-store-review.md#1-connect-and-prepare-the-workstation) from the extracted bundle on Fedora. Use the packaged `workstation-deploy` for `howuliking-live`. [Site inputs](application-chart.md#production-site-inputs) · [Secret bootstrap](production-secrets.md#bootstrap-a-fresh-release) · [Rollback](production-secrets.md#application-release-rollback)

## Disposable rehearsal

Use synthetic accounts, credentials and storage. Keep [load tests](workstation-benchmarks.md) isolated. The [Firebase rehearsal](../adr/done/0013-workstation-acceptance-and-store-review.md#4-qualify-android-notifications-on-the-workstation) resets sender mode only on its disposable cluster. [Device cases](android-push-release-check.md#device-rehearsal) · [Monitoring evidence](../adr/done/mobile-rehearsal-evidence.md#android-observability-rehearsal--9-december-2026)

## Cloud cutover

Before migration, demonstrate a [matched restore](production-secrets.md#verify-an-off-host-recovery-set) from independently stored encrypted backups on an isolated site. Include [OpenBao](production-secrets.md#rotation-and-recovery) and [media](application-chart.md#invited-workstation-media). [Hosted setup](production-secrets.md#prepare-the-site) · [Release gates](../../TODO.md#hetzner-production-gate)

## Firebase, alerts and moderation

- Check `production.senderMode`. Only `firebase` enables external delivery. [Concurrency, queue recovery and delivery metrics](../adr/done/0005-push-notification-service.md#operating-the-sender) · [Network policy](android-push-release-check.md#firebase-sender-network-path)
- Verify the [alert inbox](workstation-observability.md#private-alert-inbox), [log delivery](workstation-observability.md#log-delivery-and-recovery-on-the-hdd) and [Umami heartbeat and withdrawal](umami.md#live-beta-export).
- Check [owner access](../../apps/moderation/README.md#cloudflare-setup), public route isolation and urgent report handling. Start in [observation mode](application-chart.md#invited-workstation-moderation) and evaluate [draft rules](../../apps/moderation/README.md#text-rules) before activation.
