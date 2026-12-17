# Production credentials for the workstation beta and Hetzner

The production profile installs OpenBao in the application's private namespace. External Secrets Operator (ESO) authenticates with a short-lived Kubernetes service-account token, reads OpenBao KV v2 over TLS and writes one Kubernetes Secret per consumer. Flyway and the application read those Secrets through their existing mounts and environment variables. Runtime requests have no dependency on OpenBao availability. The persistent workstation beta uses the same secret bootstrap as Hetzner. Select its dedicated context and namespace. The benchmark launcher generates its own synthetic credentials in a separate cluster. [Credential names and keys](application-chart.md#production-site-inputs) · [ESO OpenBao provider](https://github.com/external-secrets/external-secrets/blob/v2.15.0/apis/externalsecrets/v1/secretstore_openbao_types.go)

Start with the [runbook index](README.md) to choose the deployment path. The `config/benchmarks/workstation/chart` commands below are source-checkout, direct-Helm examples for a fresh secrets-only bootstrap; they are not a general application upgrade recipe. For a fresh invited-workstation checkout, use `config/workstation/values-invited.yaml` after the production values and `config/workstation/values-external-secrets.yaml` for the ESO chart. The packaged native-K3s flow is `workstation-deploy bootstrap`, private OpenBao initialization and seeding, `workstation-deploy backend`, then `workstation-deploy connect`; see [ADR 0012](../adr/done/0012-workstation-invited-release.md) and [ADR 0013](../adr/done/0013-workstation-acceptance-and-store-review.md). The helper validates the bundle and selected context, targets the `howuliking-live` namespace, applies production, invited, site, release and image overlays in order, and defers readiness until its post-Flyway grants are applied. The existing k3d beta uses its actual context and `howuliking-beta`; this file does not prescribe an app-chart upgrade for it. ADR 0014 documents its checks and admission flow. The recovery procedure below uses a separate context and namespace and restores OpenBao credential delivery only, not the live application, database, identity store or photos.

## Prepare the site

Use a dedicated namespace, a NetworkPolicy-enforcing CNI, persistent storage and Kubernetes Secret encryption at rest. Restrict access to Secrets, workload creation, pod exec and port-forward. The ESO controller can read and write Secrets in the application namespace. Keep OpenBao off the Cloudflare Tunnel. Set `APP_CONTEXT`, `APP_NAMESPACE`, `SITE_VALUES`, `RELEASE_VALUES` and `PKI_DIR` on the private operator machine. `RELEASE_VALUES` points to `release-values.yaml` from the checksum-verified workstation release bundle; load it after the private site values. The direct-Helm examples in this section are run from the source checkout root. Supply the server certificate chain, key and public CA from the site's PKI. Issue the certificate for `openbao.$APP_NAMESPACE.svc` and IP `127.0.0.1` for the local administrative connection. The cluster's bootstrap TLS key and its issuing CA require an independent recovery path.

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
  -f config/workstation/values-external-secrets.yaml \
  --set scopedRBAC=true --set-string scopedNamespace="$APP_NAMESPACE" \
  --set rbac.serviceAccountTokenCreate=false --wait --timeout 5m
```

Check that the admission webhook accepts the bootstrap resources. If its endpoints or serving certificate are still initializing, repeat this preflight after the controller and webhook deployments report ready.

```sh
helm template app "$chart" -n "$APP_NAMESPACE" -f "$chart/values-production.yaml" -f config/workstation/values-invited.yaml -f "$SITE_VALUES" -f "$RELEASE_VALUES" \
  --set production.secretsOnly=true | k apply --dry-run=server -f -
```

## Bootstrap a fresh release

This source-checkout procedure creates the secrets-only manager and synchronized credentials. The packaged workstation helper performs the same manager installation with its complete, checksum-verified bundle.

### Install the secrets-only manager from a source checkout

1. Install the manager and synchronization resources. A new OpenBao server stays sealed until the custodians initialize and unseal it. Flyway runs only in the subsequent full release.

   ```sh
   apphelm install app "$chart" -f "$chart/values-production.yaml" -f config/workstation/values-invited.yaml -f "$SITE_VALUES" -f "$RELEASE_VALUES" \
     --set production.secretsOnly=true
   k wait --for=create pod/openbao-0 --timeout=2m
   k wait --for=jsonpath='{.status.phase}'=Running pod/openbao-0 --timeout=5m
   ```

### Initialize and seed OpenBao

Packaged installs start here after `workstation-deploy bootstrap` has installed the secrets-only manager.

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

4. Prepare every private input required by the installed release before writing any OpenBao values. The chart labels each app `ExternalSecret` with `app.kubernetes.io/instance=app`; its resource name, Kubernetes target Secret name and OpenBao path suffix match (`secret/$APP_NAMESPACE/<name>`). Derive the target list from those installed resource names so optional bundles follow the effective chart values. For an invited workstation, generate `media/app-storage.json` with the [media credential procedure](application-chart.md#invited-workstation-media), merge its two API storage fields into `app-api.json`, prepare `app-observability.json` as described in the [monitoring runbook](workstation-observability.md#first-installation), and set `SENDER_CONFIG` to the private `app-sender` JSON for the effective mode. If `production.senderMode=firebase`, also set `FCM_CREDENTIAL` to the Firebase service-account JSON; `app-firebase` is stored with the field name `credentials.json`, as in [ADR 0013](../adr/done/0013-workstation-acceptance-and-store-review.md#4-qualify-android-notifications-on-the-workstation). Keep all input files outside Git. Use the original PEM text for `tls.crt` and `tls.key`. Supply `app-db-ca` and `app-public-jwks` as public ConfigMaps. [Credential contract](application-chart.md#production-site-inputs)

   ```sh
   (
     set -euo pipefail
     mapfile -t targets < <(k get externalsecrets.external-secrets.io \
       -l app.kubernetes.io/instance=app \
       -o jsonpath='{range .items[*]}{.metadata.name}{"\n"}{end}')
     ((${#targets[@]} > 0)) || { echo 'No app-labeled ExternalSecrets found; stop before seeding.' >&2; exit 1; }
     sender_mode=$(helm get values app --kube-context "$APP_CONTEXT" -n "$APP_NAMESPACE" --all -o json |
       python3 -c 'import json,sys; print(json.load(sys.stdin)["production"]["senderMode"])')
     declare -A input_for=()
     for name in "${targets[@]}"; do
       case "$name" in
         app-storage) input="$PRIVATE_INPUT_DIR/media/app-storage.json" ;;
         app-observability) input="$PRIVATE_INPUT_DIR/app-observability.json" ;;
         app-glitchtip) input="$PRIVATE_INPUT_DIR/app-glitchtip.json" ;;
         app-sender) input="${SENDER_CONFIG:?Set SENDER_CONFIG to the private app-sender JSON}" ;;
         app-firebase)
           [[ $sender_mode == firebase ]] || { echo 'Unexpected app-firebase target for the installed sender mode' >&2; exit 1; }
           input="${FCM_CREDENTIAL:?Set FCM_CREDENTIAL to the private service-account JSON}" ;;
         app-migrations|app-api|app-moderation|app-redis|app-redis-tls|app-pgdog|app-identity|app-origin-tls|app-origin-admin|app-signer)
           input="$PRIVATE_INPUT_DIR/$name.json" ;;
         *) echo "Unsupported app ExternalSecret target: $name" >&2; exit 1 ;;
       esac
       [[ -s "$input" ]] || { echo "Missing private input for $name" >&2; exit 1; }
       python3 - "$input" "$name" <<'PYJSON'
   import json, sys
   try:
       value = json.loads(open(sys.argv[1], encoding="utf-8").read())
   except (OSError, ValueError):
       sys.exit("Invalid JSON input for " + sys.argv[2])
   if not isinstance(value, dict):
       sys.exit("Expected a JSON object for " + sys.argv[2])
   if sys.argv[2] != "app-firebase" and any(not isinstance(item, str) for item in value.values()):
       sys.exit("Expected string values in " + sys.argv[2])
   PYJSON
       input_for["$name"]="$input"
     done
     for file in "$DB_CA_FILE" "$PUBLIC_JWKS_FILE"; do
       [[ -s "$file" ]] || { echo 'Missing database CA or public JWKS input' >&2; exit 1; }
     done

     # Every required file is present and parsed before the first OpenBao write.
     for name in "${targets[@]}"; do
       if [[ $name == app-firebase ]]; then
         bao kv put -mount=secret "$APP_NAMESPACE/$name" "credentials.json=@${input_for[$name]}"
       else
         bao kv put -mount=secret "$APP_NAMESPACE/$name" "@${input_for[$name]}"
       fi
     done
     k create configmap app-db-ca --from-file=root.crt="$DB_CA_FILE" --dry-run=client -o yaml | k apply -f -
     k create configmap app-public-jwks --from-file=public.jwks.json="$PUBLIC_JWKS_FILE" --dry-run=client -o yaml | k apply -f -
     k wait --for=condition=Ready pod/openbao-0 --timeout=2m
     k annotate secretstore app-production reconcile-at="$(date +%s)" --overwrite
     k wait --for=condition=Ready secretstore/app-production --timeout=5m
     k annotate externalsecret -l app.kubernetes.io/instance=app force-sync="$(date +%s)" --overwrite
     k wait --for=condition=Ready externalsecret -l app.kubernetes.io/instance=app --timeout=10m
   )
   ```

After all ExternalSecrets report Ready, configure access for named operators, verify it and revoke the initial root token.

### Deploy through the environment release flow

After the configured credentials have synced, follow the procedure for your environment.

- **Native K3s workstation.** From the extracted bundle, run `./workstation-deploy backend`. The helper applies the complete values and image overlays, waits for Flyway to commit, applies runtime grants (including the V52 delivery grants in Firebase mode), and checks replacement workloads. [Native commissioning](../adr/done/0013-workstation-acceptance-and-store-review.md#2-initialize-the-databases-and-deploy-the-backend)
- **Persistent k3d beta.** Use the [existing beta procedure](README.md#existing-persistent-k3d-beta) to inspect the installed release and compare it with a candidate. Keep the existing site's values, image digests and database grant sequence together when preparing an upgrade.
- **Other source installations.** Use the site's recorded values and image overlays. Run its post-migration grants after Flyway commits and before waiting for replacement workloads.

**Converting an existing release with manually provisioned Secrets** requires a staged transfer of ownership. Back up the current credentials. Confirm that the Kubernetes Secrets are mutable and have no other owner. Keep them and the public ConfigMaps available to Flyway and the running workloads while you provision ESO and OpenBao. Seed the current values, verify ownership and synchronization, then retire the previous provisioning path. [ESO ownership and deletion](https://external-secrets.io/latest/guides/ownership-deletion-policy/)

## Application release rollback

Use a Helm rollback only for a full application revision in the intended context and namespace, and only when it is compatible with the database schema already committed by Flyway. For a packaged native-workstation release, set `APP_CONTEXT` to its actual native K3s context and `APP_NAMESPACE=howuliking-live`. First inspect the release history and select a previous full application revision. This runbook does not specify a rollback or upgrade command for the existing k3d beta in `howuliking-beta`; that requires its site-specific release procedure. If the selected prior revision's images are no longer in the local container runtime, import the matching image archives before rollback. A Helm rollback restores the recorded chart and values; it does not reverse database migrations, OpenBao changes, issuer-side rotations or credentials already synced by ESO. Correct a failed prerequisite and retry the intended release when that is safe. For an isolated restore of OpenBao data, follow [the single-member recovery rehearsal](#rehearse-loss-of-the-single-member).

```sh
helm history app --kube-context "$APP_CONTEXT" -n "$APP_NAMESPACE"
helm rollback app "$FULL_REVISION" --kube-context "$APP_CONTEXT" -n "$APP_NAMESPACE" --wait --timeout 12m
```

## Restart recovery

The persistent beta node service is part of Docker. A runtime package update can restart the node even while Fedora stays up. The single OpenBao member with a Shamir seal needs manual unsealing after each server restart. Existing Kubernetes Secrets can keep consumers running while updates fail. Check the member first when multiple ExternalSecrets fail together.

Before a planned Docker or containerd update, arrange unseal access, verify backup and storage readiness and record the current Helm revision. After any restart, compare the [Grafana probes](workstation-observability.md#openbao-and-credential-health) and inspect the existing member. The unseal process does not require an application deployment, migration, key rotation or a fresh bootstrap.

```sh
export KUBECONFIG="$HOME/.local/share/howuliking-beta/kubernetes/kubeconfig"
export PATH="${KUBECONFIG%/*}/tools:$PATH"
beta=(kubectl --context k3d-howuliking-beta -n howuliking-beta)
"${beta[@]}" get statefulset/openbao pod/openbao-0 pvc/data-openbao-0 pvc/audit-openbao-0
"${beta[@]}" exec openbao-0 -- bao status
```

1. Select the [persistent beta context and namespace](README.md#existing-persistent-k3d-beta). Confirm the expected pod revision and bound data and audit claims. Inspect `bao status` in the member. A sealed server returns exit code 2. If the member is unexpectedly uninitialized, stop and investigate storage. Never initialize it again as a restart fix.
2. For the initialized, sealed beta only, use the existing private workstation operator helper if local custody is still authorized. It checks the beta context, TLS certificate and two-of-three threshold and accepts share numbers only. Otherwise have the custodians use the protected unseal prompts. Keep shares out of shell arguments, tickets, logs and unattended jobs. A deliberate incident seal requires operator clearance before recovery.
3. Once the member is ready, reconcile the store before requesting a fresh sync. Use the private kubeconfig and tools from the operator index.

```sh
beta=(kubectl --context k3d-howuliking-beta -n howuliking-beta)
"${beta[@]}" wait --for=condition=Ready pod/openbao-0 --timeout=2m
"${beta[@]}" annotate secretstore app-production reconcile-at="$(date +%s)" --overwrite
"${beta[@]}" wait --for=condition=Ready secretstore/app-production --timeout=5m
"${beta[@]}" annotate externalsecret -l app.kubernetes.io/instance=app force-sync="$(date +%s)" --overwrite
"${beta[@]}" wait --for=condition=Ready externalsecret -l app.kubernetes.io/instance=app --timeout=5m
"${beta[@]}" get externalsecret -l app.kubernetes.io/instance=app -o custom-columns=NAME:.metadata.name,REFRESH:.status.refreshTime
```

An existing Ready condition may satisfy a wait before the next refresh. Confirm each refresh time is after recovery and check again after a normal five-minute cycle. The release checker rejects a missing timestamp or one more than three refresh periods old. If readiness fails only for individual resources, check the ESO identity, policy and backing paths for those resources without displaying their values. Repeat the cluster check and verify a successful OpenBao probe, ready credentials and cleared alerts in Grafana after fresh scrapes. Plan runtime upgrades for a window with unseal access available. For unattended restart recovery, evaluate a separate [Transit seal](https://openbao.org/docs/configuration/seal/transit/) outside this node’s failure domain. Verify backups, recovery key custody and a restore rehearsal before a [seal migration](https://openbao.org/docs/concepts/seal/).

### Prevent repeated outages

Keep the existing manual Shamir recovery path until a separate, tested unseal service is available. The private operator helper is for authorized manual recovery only. Do not copy its shares into systemd, Helm values, Kubernetes Secrets or the monitoring collector. Keep the custody and recovery inventory independent of the cluster.

An independent Transit service can remove the manual step on restart, but it becomes a startup dependency. Keep its storage, access and availability independent of this Docker node. Before migration, rehearse a cold start, a temporarily unavailable Transit service, recovery of the Transit key and restoration of the encrypted OpenBao snapshot on an isolated system. A second service that depends on the sealed member for its own bootstrap would create a circular dependency.

## Rotation and recovery

- **Rotate a credential** at the issuer with overlap where supported, then update the matching OpenBao bundle. ESO refreshes every five minutes. To request an immediate refresh use `k annotate externalsecret app-api force-sync="$(date +%s)" --overwrite`. Verify `status.refreshTime` advanced, roll the consuming workloads and exercise the affected operation before revoking the old credential. Environment variables are captured at process start. Coordinate shared Redis, admin bearer and TLS changes across their consumers. Preserve the required verification window when rotating JWT keys and publish matching public JWKS. [ESO refresh behavior](https://external-secrets.io/latest/api/externalsecret/)
- **Provision the invited notification service** with a dedicated `app-sender` bundle. In `subscriptions-only` mode, apply the [V91 readiness grants](../../config/workstation/notification-subscriptions.sql) even for an existing login. For private-beta delivery, use `production.senderMode=firebase`, add the matching `RATING_FIREBASE_PROJECT_ID` in `app-sender`, and seed `app-firebase`. The Firebase delivery role needs `SELECT`, `INSERT` and `UPDATE` on `howuliking.push_firebase_cooldowns`; keep those grants off the subscriptions-only login. On the workstation, `workstation-deploy backend` runs Flyway without waiting for replacement pods, applies API and Firebase worker grants, waits for ExternalSecrets, then waits for readiness. The command can be rerun after a grant, migration or secret-sync failure. On a fresh database run `workstation-db prepare` and `workstation-db passwords` before seeding `app-sender`, so its password matches `howuliking_sender`; use `workstation-db sender-password` when rotating that login. [Chart credential inputs](application-chart.md#production-site-inputs) · [Private beta release procedure](android-push-release-check.md#private-beta-release)
- **Back up Raft** on a schedule with an authenticated private connection. Run `bao operator raft snapshot save "$SNAPSHOT_FILE"`, checksum the snapshot and retain it in the private local backup directory during the workstation phase. On cloud rollout, use encrypted off-host storage. Retain the timestamp and checksum in the backup inventory. At cloud cutover, verify retrieval with recovery credentials held independently of the cluster. [Raft snapshot commands](https://openbao.org/docs/commands/operator/raft/)
- **Upgrade the single member** during a window with a current checksum-verified snapshot for that environment and the unseal custodians available. The StatefulSet uses `OnDelete`. An image or chart-managed HCL change updates its desired pod revision. Compare `k get sts openbao -o jsonpath='{.status.updateRevision}'` with `k get pod openbao-0 -o jsonpath='{.metadata.labels.controller-revision-hash}'`. If they differ, replace the pod during that window, reconnect the private port-forward, unseal it, and verify the running revision, pod readiness and a fresh ESO sync. The client Service routes to ready members. Use the pod port-forward for unseal and `bao status` during maintenance. The upstream Helm test pod has the public CA and the production network policy excludes it from the listener. [OpenBao Helm upgrades](https://openbao.org/docs/platform/k8s/helm/run/)
- **Monitor** sealed state, unavailable members, ESO `Ready`/refresh failures, backup age and available space on the data and audit volumes. The chart enables a private file audit device. Restrict and rotate its logs and signal OpenBao with `SIGHUP` on rotation. A full or unwritable audit volume can stop requests. Exercise site paging, credential rotation, restore, TLS renewal and allowed/denied network paths on Hetzner before live admission. [OpenBao file audit operation](https://openbao.org/docs/audit/file/)

## Rehearse loss of the single member

Rehearse with the private local snapshot and an empty recovery volume in an isolated recovery context and a namespace different from the source release. At cloud cutover, complete [R8](../../TODO.md#hetzner-production-gate) with the actual off-host backup and independent share custodians. Keep the recovery cluster isolated from the live cluster, database, mail and push providers. Run only the credential bootstrap phase; this procedure does not restore the application, identity database or photos, and must never target the existing k3d beta namespace.

1. **Prepare a marker and retrieve the backup.** Reserve a recovery namespace name different from the production namespace. Before the scheduled backup, write a unique, non-sensitive marker at `secret/<recovery-namespace>/app-api` in the source KV v2 store, using one field named `recovery_marker`. Record its value. Retrieve the snapshot from the environment’s backup location and verify its checksum against the inventory. Custodians keep their shares separate from the snapshot.

2. **Start an empty member.** Set `APP_CONTEXT`, `APP_NAMESPACE`, `SITE_VALUES` and `PKI_DIR` to the isolated recovery site in a separate operator shell. Prepare the bootstrap TLS Secret, public CA and namespace-scoped ESO. Install the same OpenBao version with the production overlay and `production.secretsOnly=true`. For default storage, use `apphelm install app "$chart" -f "$chart/values-production.yaml" -f "$SITE_VALUES" -f "$RELEASE_VALUES" --set production.secretsOnly=true`. Otherwise add a values file with the recovery site's storage settings. Confirm the recovery member has a new data PVC. Forward the pod port over TLS, initialize and unseal using temporary keys, and log in to the empty store.

For an isolated single-member restore of the workstation snapshot, use the source Raft node ID with external networking disabled. Mount an empty writable audit directory at the path recorded by the restored file audit device. The restored member needs that directory to become active. Check that the isolated node reports itself as leader before signing in. [Local recovery result](../adr/done/workstation-release-evidence.md#local-recovery-rehearsal-on-7-december-2026)

3. **Restore the snapshot.** Verify the recovery context, namespace and forwarded pod. Run the following against that disposable member. The force option accepts a snapshot made with a different initialization key. Wait for the restore to finish and the member to seal. [Raft restore command](https://openbao.org/docs/commands/operator/raft/) · [Force-restore semantics](https://openbao.org/docs/api/system/storage/raft/#force-restore-raft-using-a-snapshot)

   ```sh
   bao operator raft snapshot restore -force "$VERIFIED_SNAPSHOT"
   ```

4. **Recover access.** Restart the recovery pod on its restored PVC and reconnect the private port-forward. OpenBao 2.7.3 retained the temporary share threshold in memory until this restart in the local drill. Check that `bao status` reports the source share count and threshold. Have the original custodians enter their shares interactively until the member unseals. Log in with a snapshot-era operator authentication method available in isolation.

5. **Verify delivery to Kubernetes.** Point the restored Kubernetes auth configuration at the recovery cluster. Bind the reader role to the recovery namespace only. Grant read on `secret/data/<recovery-namespace>/app-api` and `sys/mounts/secret`. Wait for pod readiness, request SecretStore reconciliation and wait for its Ready condition using the bootstrap commands. Refresh `externalsecret/app-api` and verify the disposable Kubernetes Secret contains exactly the expected marker field and value.

6. **Record the result.** Record the backup timestamp and checksum, elapsed recovery time and pass/fail result. Keep tokens, shares and application credentials out of the record. Tear down the isolated copy and its volumes. Use the observed recovery time when deciding whether the beta needs a multi-host quorum.

### Workstation restore check on 10 December 2026

The isolated restore read the V75 application archive, the matched 7 December V59 app and Kratos dumps, and all 14 approved SeaweedFS objects byte for byte. GlitchTip and filtered Umami dumps restored into empty databases. This check covered readability. Runtime grants, GlitchTip uploads, Umami keys, authenticated access and independent off-host retrieval still need separate verification.

### Workstation recovery inventory, 29 November 2026

The local OpenBao snapshot matched its checksum. The last custody record left independent handoff of the unseal shares open. Workstation backups were local. Confirm the current private inventory and custodians before a recovery drill. [Original inventory and restore results](https://github.com/lumx/howuliking-/blob/3d6a930a3177f7632196e9161021f1110ad711e8/docs/runbooks/production-secrets.md#workstation-recovery-inventory-29-november-2026)

#### Disposable matched restore · 1 December 2026

The V52 synthetic restore preserved identities, terms, a zero score and both JPEGs. The voter retained access. The outsider and revoked session were denied. The 16-second result used S3Mock. SeaweedFS volume recovery was tested separately. Site recovery time and data loss remain unmeasured.

## Verify an off-host recovery set

1. Record the site, release, Flyway version, backup time, and recovery custodian in the private inventory. Use one recovery point for the application and Kratos database dumps and the approved photo objects. Quiesce writers while making that matched copy. Include a checksum-verified OpenBao snapshot with the site's credential state. [Media backup](application-chart.md#invited-workstation-media) · [Raft recovery](#rehearse-loss-of-the-single-member)
2. Record SHA-256 checksums for all four components in the encrypted set. Verify the owner-approved encryption recipient before writing to the independent destination. Keep the decryption material and OpenBao unseal shares under independent operator custody. Record the encrypted archive checksum and storage location separately from the workstation.
3. Retrieve the encrypted set from the independent destination using the recovery credentials. Compare its archive checksum with the inventory. Decrypt into a protected staging directory on the isolated recovery host, verify the four component checksums, and inspect both PostgreSQL dump inventories before restoring.
4. Restore the secrets, both databases and approved media into the isolated release with live mail and push disconnected. Verify the OpenBao marker, a preserved identity and session revocation, an existing ballot with its score, an authorized photo read and a denied read by an unrelated account. Confirm matching privacy choices and replay deletions made after the backup before any public access is enabled.
5. Record the elapsed restore time and data-loss window against the last committed marker. Remove rehearsal copies according to the backup retention policy. Record a complete result only once the archive has been retrieved from the independent destination and the restored app passes the functional checks.
