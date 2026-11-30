# Production credentials for the workstation beta and Hetzner

The production profile installs OpenBao in the application's private namespace. External Secrets Operator (ESO) authenticates with a short-lived Kubernetes service-account token, reads OpenBao KV v2 over TLS and writes one Kubernetes Secret per consumer. Flyway and the application read those Secrets through their existing mounts and environment variables. Runtime requests have no dependency on OpenBao availability. The persistent workstation beta uses the same secret bootstrap as Hetzner. Select its dedicated context and namespace. The benchmark launcher generates its own synthetic credentials in a separate cluster. [Credential names and keys](application-chart.md#production-site-inputs) · [ESO OpenBao provider](https://github.com/external-secrets/external-secrets/blob/v2.15.0/apis/externalsecrets/v1/secretstore_openbao_types.go)

## Prepare the site

Use a dedicated namespace, a NetworkPolicy-enforcing CNI, persistent storage and Kubernetes Secret encryption at rest. Restrict access to Secrets, workload creation, pod exec and port-forward. The ESO controller can read and write Secrets in the application namespace. Keep OpenBao off the Cloudflare Tunnel. Set `APP_CONTEXT`, `APP_NAMESPACE`, `SITE_VALUES` and `PKI_DIR` on the private operator machine. Supply the server certificate chain, key and public CA from the site's PKI. Issue the certificate for `openbao.$APP_NAMESPACE.svc` and IP `127.0.0.1` for the local administrative connection. The cluster's bootstrap TLS key and its issuing CA require an independent recovery path.

```sh
chart=config/benchmarks/workstation/chart
k() { kubectl --context "$APP_CONTEXT" -n "$APP_NAMESPACE" "$@"; }
apphelm() { helm "$@" --kube-context "$APP_CONTEXT" -n "$APP_NAMESPACE"; }
# Create the application namespace on a fresh cluster.
k create namespace "$APP_NAMESPACE"
k create secret tls openbao-tls --cert="$PKI_DIR/tls.crt" --key="$PKI_DIR/tls.key"
k create configmap openbao-ca --from-file=ca.crt="$PKI_DIR/ca.crt"
```

When upgrading from chart 0.5.0, the existing Opaque `openbao-tls` Secret with `tls.crt` and `tls.key` also works. Chart 0.5.1 reads the client CA from the separate `openbao-ca` ConfigMap.

Install the production cluster's ESO release once. These settings scope its controller to the application namespace. The application chart grants token creation for the `app-secret-reader` service account only. Keep the controller release and namespace names shown here to match the RoleBinding and network policy. Wait for the CRDs, controller and validating webhook before installing the app chart. [ESO Helm chart](https://github.com/external-secrets/external-secrets/tree/helm-chart-2.15.0/deploy/charts/external-secrets)

```sh
helm repo add external-secrets https://charts.external-secrets.io
helm repo update external-secrets
helm upgrade --install external-secrets external-secrets/external-secrets \
  --version 2.15.0 --kube-context "$APP_CONTEXT" -n external-secrets --create-namespace \
  --set scopedRBAC=true --set-string scopedNamespace="$APP_NAMESPACE" \
  --set rbac.serviceAccountTokenCreate=false --wait --timeout 5m
```

Check that the admission webhook accepts the bootstrap resources. If its endpoints or serving certificate are still initializing, repeat this preflight after the controller and webhook deployments report ready.

```sh
helm template app "$chart" -n "$APP_NAMESPACE" -f "$chart/values-production.yaml" -f "$SITE_VALUES" \
  --set production.secretsOnly=true | k apply --dry-run=server -f -
```

## Bootstrap a fresh release

1. Install the manager and synchronization resources. A new OpenBao server stays sealed until the custodians initialize and unseal it. Flyway runs only in the subsequent full release.

   ```sh
   apphelm install app "$chart" -f "$chart/values-production.yaml" -f "$SITE_VALUES" \
     --set production.secretsOnly=true
   k wait --for=create pod/openbao-0 --timeout=2m
   k wait --for=jsonpath='{.status.phase}'=Running pod/openbao-0 --timeout=5m
   ```

2. Once the pod is running, open a private connection in a separate terminal using the same context and namespace. Wait until `bao status` reaches the listener and reports sealed before initialization. Use the local `bao` CLI with the site's public CA. Run initialization once with a separate PGP public key for each share and one for the initial root token. Deliver the encrypted shares to their custodians and keep recovery material off the cluster. Each custodian enters a decrypted share at the hidden `bao operator unseal` prompt until the threshold is met. Use a protected operator session and local token helper for login.

   ```sh
   kubectl --context "$APP_CONTEXT" -n "$APP_NAMESPACE" port-forward --address 127.0.0.1 pod/openbao-0 18200:8200
   ```

   ```sh
   export BAO_ADDR=https://127.0.0.1:18200 BAO_CACERT="$PKI_DIR/ca.crt"
   bao operator init -key-shares=3 -key-threshold=2 \
     -pgp-keys="$CUSTODIAN_1_PUB,$CUSTODIAN_2_PUB,$CUSTODIAN_3_PUB" \
     -root-token-pgp-key="$BOOTSTRAP_ADMIN_PUB"
   bao operator unseal
   bao login -no-print
   ```

3. Enable KV v2 and Kubernetes authentication. The OpenBao pod uses its own rotating service-account token for Kubernetes TokenReview. ESO needs to read the selected mount's configuration to validate the store. Reserve the namespace's `app-*` prefix for the credential bundles in the application chart. The reader has no write or list capability on those bundles. [OpenBao Kubernetes authentication](https://openbao.org/docs/auth/kubernetes/)

   ```sh
   bao secrets enable -path=secret kv-v2
   bao auth enable kubernetes
   bao write auth/kubernetes/config kubernetes_host=https://kubernetes.default.svc:443
   bao policy write app-secret-reader - <<POLICY
   path "sys/mounts/secret" { capabilities = ["read"] }
   path "secret/data/$APP_NAMESPACE/app-*" { capabilities = ["read"] }
   POLICY
   bao write auth/kubernetes/role/app-secret-reader \
     bound_service_account_names=app-secret-reader bound_service_account_namespaces="$APP_NAMESPACE" \
     audience=openbao policies=app-secret-reader ttl=10m
   ```

4. Seed one JSON object of string values per Secret using the exact keys from the contract. Use the original PEM text for `tls.crt` and `tls.key`. Supply `app-db-ca` and `app-public-jwks` as public ConfigMaps separately. Use private input files outside Git and pass only their paths to the CLI. Configure access for named operators, verify it and revoke the initial root token. [Credential contract](application-chart.md#production-site-inputs)

   ```sh
   (
     set -e
     for name in app-migrations app-api app-redis app-pgdog app-identity app-origin-tls app-origin-admin app-signer; do
       bao kv put -mount=secret "$APP_NAMESPACE/$name" "@$PRIVATE_INPUT_DIR/$name.json"
     done
   )
   k create configmap app-db-ca --from-file=root.crt="$DB_CA_FILE"
   k create configmap app-public-jwks --from-file=public.jwks.json="$PUBLIC_JWKS_FILE"
   k wait --for=condition=Ready pod/openbao-0 --timeout=2m
   k annotate secretstore app-production reconcile-at="$(date +%s)" --overwrite
   k wait --for=condition=Ready secretstore/app-production --timeout=5m
   k annotate externalsecret -l app.kubernetes.io/instance=app force-sync="$(date +%s)" --overwrite
   k wait --for=condition=Ready externalsecret -l app.kubernetes.io/instance=app --timeout=10m
   ```

For the invited workstation, seed `app-storage` using the [media credential procedure](application-chart.md#invited-workstation-media), and also seed `app-observability` from its private JSON file and verify its Ready condition. [Workstation credential fields](workstation-observability.md#first-installation)

5. After all configured targets have synced, upgrade the same release with both values files. The pre-upgrade Flyway Job now has its direct-primary credential and CA. Later upgrades use the same command. Keep `production.secretsOnly` out of the site file. Choose a previous **full application revision** for a rollback. Rolling back to the initial bootstrap revision removes the application workloads.

   ```sh
   apphelm upgrade app "$chart" -f "$chart/values-production.yaml" -f "$SITE_VALUES" \
     --wait --wait-for-jobs --timeout 12m
   ```

**An existing production release with manually provisioned Secrets** can upgrade directly in full application mode. Back up the existing source credentials and retain the current Secrets and public ConfigMaps for Flyway and the running pods. Confirm the Secrets are mutable and have no other managing controller. Provision the TLS inputs and ESO first. Run the full upgrade with a longer timeout (for example `--timeout 30m`) and use a second operator terminal to initialize OpenBao and seed the **same current values** as soon as its pod starts. Check target ownership and successful synchronization before retiring the old provisioning process or rotating credentials. An upgrade retry uses the existing Raft data. [ESO ownership and deletion](https://external-secrets.io/latest/guides/ownership-deletion-policy/)

## Rotation and recovery

- **Rotate a credential** at the issuer with overlap where supported, then update the matching OpenBao bundle. ESO refreshes every five minutes. To request an immediate refresh use `k annotate externalsecret app-api force-sync="$(date +%s)" --overwrite`. Verify `status.refreshTime` advanced, roll the consuming workloads and exercise the affected operation before revoking the old credential. Environment variables are captured at process start. Coordinate shared Redis, admin bearer and TLS changes across their consumers. Preserve the required verification window when rotating JWT keys and publish matching public JWKS. [ESO refresh behavior](https://external-secrets.io/latest/api/externalsecret/)
- **Start the invited notification service** with a dedicated `app-sender` bundle and the [cache-worker database grants](application-chart.md#production-site-inputs). One replica in `subscriptions-only` mode maintains the Redis subscription cache. The Firebase delivery rehearsal additionally needs `production.senderMode=firebase`, the provider project and `app-firebase`.
- **Back up Raft** on a schedule with an authenticated private connection. Run `bao operator raft snapshot save "$SNAPSHOT_FILE"`, checksum the snapshot and send it to encrypted off-host storage. Retain the timestamp and checksum in the backup inventory. Verify the backup can be retrieved using recovery credentials held independently of this cluster. [Raft snapshot commands](https://openbao.org/docs/commands/operator/raft/)
- **Upgrade the single member** during a window with a current off-host snapshot and the unseal custodians available. The StatefulSet uses `OnDelete`. An image or chart-managed HCL change updates its desired pod revision. Compare `k get sts openbao -o jsonpath='{.status.updateRevision}'` with `k get pod openbao-0 -o jsonpath='{.metadata.labels.controller-revision-hash}'`. If they differ, replace the pod during that window, reconnect the private port-forward, unseal it, and verify the running revision, pod readiness and a fresh ESO sync. The client Service routes to ready members. Use the pod port-forward for unseal and `bao status` during maintenance. The upstream Helm test pod has the public CA and the production network policy excludes it from the listener. [OpenBao Helm upgrades](https://openbao.org/docs/platform/k8s/helm/run/)
- **Monitor** sealed state, unavailable members, ESO `Ready`/refresh failures, backup age and available space on the data and audit volumes. The chart enables a private file audit device. Restrict and rotate its logs and signal OpenBao with `SIGHUP` on rotation. A full or unwritable audit volume can stop requests. Exercise site paging, credential rotation, restore, TLS renewal and allowed/denied network paths on Hetzner before live admission. [OpenBao file audit operation](https://openbao.org/docs/audit/file/)

## Rehearse loss of the single member

Complete this recovery check for the persistent workstation site before tester admission, and repeat [R8](../../TODO.md#hetzner-production-gate) on Hetzner before cutover. Use the actual off-host backup path, independent share custodians and an empty recovery volume. Keep the recovery cluster isolated from the live cluster, database, mail and push providers. Run only the credential bootstrap phase.

1. **Prepare a marker and retrieve the backup.** Reserve a recovery namespace name different from the production namespace. Before the scheduled backup, write a unique, non-sensitive marker at `secret/<recovery-namespace>/app-api` in the source KV v2 store, using one field named `recovery_marker`. Record its value. Retrieve the snapshot from encrypted off-host storage and verify its checksum against the backup inventory. Custodians keep their shares separate from the snapshot.

2. **Start an empty member.** Set `APP_CONTEXT`, `APP_NAMESPACE` and `PKI_DIR` to the isolated recovery site in a separate operator shell. Prepare the bootstrap TLS Secret, public CA and namespace-scoped ESO. Install the same OpenBao version with the production overlay and `production.secretsOnly=true`. For default storage, use `apphelm install app "$chart" -f "$chart/values-production.yaml" --set production.secretsOnly=true`. Otherwise add a values file with the recovery site's storage settings. Confirm the recovery member has a new data PVC. Forward the pod port over TLS, initialize and unseal using temporary keys, and log in to the empty store.

3. **Restore the snapshot.** Verify the recovery context, namespace and forwarded pod. Run the following against that disposable member. The force option accepts a snapshot made with a different initialization key. Wait for the restore to finish and the member to seal. [Raft restore command](https://openbao.org/docs/commands/operator/raft/) · [Force-restore semantics](https://openbao.org/docs/api/system/storage/raft/#force-restore-raft-using-a-snapshot)

   ```sh
   bao operator raft snapshot restore -force "$VERIFIED_SNAPSHOT"
   ```

4. **Recover access.** Restart the recovery pod on its restored PVC and reconnect the private port-forward. OpenBao 2.7.3 retained the temporary share threshold in memory until this restart in the local drill. Check that `bao status` reports the source share count and threshold. Have the original custodians enter their shares interactively until the member unseals. Log in with a snapshot-era operator authentication method available in isolation.

5. **Verify delivery to Kubernetes.** Point the restored Kubernetes auth configuration at the recovery cluster. Bind the reader role to the recovery namespace only. Grant read on `secret/data/<recovery-namespace>/app-api` and `sys/mounts/secret`. Wait for pod readiness, request SecretStore reconciliation and wait for its Ready condition using the bootstrap commands. Refresh `externalsecret/app-api` and verify the disposable Kubernetes Secret contains exactly the expected marker field and value.

6. **Record the result.** Record the backup timestamp and checksum, elapsed recovery time and pass/fail result. Keep tokens, shares and application credentials out of the record. Tear down the isolated copy and its volumes. Use the observed recovery time when deciding whether the beta needs a multi-host quorum.

### Workstation recovery inventory, 29 November 2026

The site's local backup directory contained one OpenBao Raft snapshot and its SHA-256 sidecar. A read-only comparison of the 86,558-byte snapshot with the sidecar passed. The file's modification time was 28 November 2026 at 10:55 UTC. The workstation's media and audit mounts are on local disks. Earlier commissioning recorded a successful unseal by the owner. The last custody record places the shares with that operator and leaves independent handoff open. [Commissioning evidence](../adr/done/workstation-and-privacy-evidence.md#adr-0001)

A metadata-only check of the Helm-managed secret store matched all eleven ExternalSecret references to the scoped operator’s OpenBao KV namespace. That namespace had no separate backup inventory entry. The operational bundles checked had no custom-metadata fields. The operator could not list paths outside the namespace. The inventory check read no KV secret values or unseal shares.

| Asset | Evidence available | Remaining recovery check |
| --- | --- | --- |
| OpenBao and secret delivery | The local snapshot matches its checksum. The commissioned site was successfully unsealed and delivered credentials through External Secrets. | Retrieve a copy independently of this workstation, restore it in isolation and check that a marker reaches the recovery namespace. |
| Application database | A disposable V7 logical backup restored, retained starter templates, upgraded to V8 and passed API readiness. A separate push restore preserved queued recipients. [Database rehearsal](../../TODO.md#before-submitting-to-the-app-stores) · [Push restore](../adr/done/0005-push-notification-service.md#deployment-recovery-and-scaling) | Restore the invited application database from the same recovery point as identity and photos. Verify a surviving ballot, its ownership and privacy choices. |
| Kratos identity database | Disposable migrations and grants passed. The invited site’s email-code flow was exercised on mobile. [Database checks](../adr/done/workstation-release-evidence.md#database-release-and-apk-preparation-on-the-mac) · [Mobile acceptance](../adr/done/0013-workstation-acceptance-and-store-review.md) | Retrieve a corresponding database backup, restore it in isolation and sign in as a restored test account through a local mail sink. |
| Approved photos | SeaweedFS uses a retained local SSD volume. Signed uploads and authorized reads passed. [Media commissioning](../adr/done/0002-private-beta-photo-storage.md) | Recover approved objects from the same point as the application database, check authorized access and confirm an unrelated account is denied. |
| Product analytics | A disposable Umami archive restored the website with zero raw events or sessions. Synthetic withdrawal and reapplying privacy choices were also exercised. Collection and export are disabled on the invited site. [Umami results](../adr/todo/0006-beta-product-analytics.md) · [Consent restore](../adr/done/mobile-rehearsal-evidence.md#synthetic-consent-attribution-and-restore) | Qualify the separate live backup and expiry schedule when live collection is approved. |

The site-loss drill remains open. The available inventory did not identify an independently retrievable off-host recovery set covering OpenBao, the application and Kratos databases, and the approved photos. On 29 November the operator had no further inventory location to identify. Before expanding the cohort, locate or establish an independently retrievable set, and record its recovery point and custodian in the private inventory. Keep decryption material and unseal shares in operator custody. On retrieval, verify the inventory checksums and restore the set in isolation. Record the recovered marker, account, ballot, private photo access and privacy choices, elapsed recovery time, and the window of lost writes. RTO and data loss remain unmeasured.
