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
         app-migrations|app-api|app-redis|app-pgdog|app-identity|app-origin-tls|app-origin-admin|app-signer)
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

## Rotation and recovery

- **Rotate a credential** at the issuer with overlap where supported, then update the matching OpenBao bundle. ESO refreshes every five minutes. To request an immediate refresh use `k annotate externalsecret app-api force-sync="$(date +%s)" --overwrite`. Verify `status.refreshTime` advanced, roll the consuming workloads and exercise the affected operation before revoking the old credential. Environment variables are captured at process start. Coordinate shared Redis, admin bearer and TLS changes across their consumers. Preserve the required verification window when rotating JWT keys and publish matching public JWKS. [ESO refresh behavior](https://external-secrets.io/latest/api/externalsecret/)
- **Provision the invited notification service** with a dedicated `app-sender` bundle. In `subscriptions-only` mode, use the existing subscription-worker database grants for readiness and rollback. For private-beta delivery, use `production.senderMode=firebase`, add the matching `RATING_FIREBASE_PROJECT_ID` in `app-sender`, and seed `app-firebase`. The Firebase delivery role needs `SELECT`, `INSERT` and `UPDATE` on `howuliking.push_firebase_cooldowns`; keep those grants off the subscriptions-only login. On the workstation, `workstation-deploy backend` runs Flyway without waiting for replacement pods, applies API and Firebase worker grants, waits for ExternalSecrets, then waits for readiness. The command can be rerun after a grant, migration or secret-sync failure. On a fresh database run `workstation-db prepare` and `workstation-db passwords` before seeding `app-sender`, so its password matches `howuliking_sender`; use `workstation-db sender-password` when rotating that login. [Chart credential inputs](application-chart.md#production-site-inputs) · [Private beta release procedure](android-push-release-check.md#private-beta-release)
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

The latest encrypted pre-email application archive restored through Flyway V75. The checksum-verified 7 December matched archive restored the V59 application and Kratos identity tables. All 14 approved media objects from that archive were written under their original keys to an empty SeaweedFS instance and read back byte for byte. This exercised object recovery. The current drill did not repeat the authenticated client read and denial checks described below.

Fresh dumps of GlitchTip and Umami restored into separate empty databases. The GlitchTip migration table contained records. The filtered Umami backup retained website configuration. The drill used local disposable PostgreSQL with ownership and ACL restoration disabled. It establishes database and object readability. Rebuilding runtime grants, recovering GlitchTip uploads, supplying Umami's application and two-factor keys, and verifying an independently retained off-host copy remain separate recovery checks.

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

#### Disposable matched restore · 1 December 2026

On the Linux workstation, the release-candidate API ran with its local Compose profile, Flyway V52, Kratos backed by PostgreSQL, Mailpit and S3Mock. Three synthetic accounts signed in by email code. The host uploaded and published a private round with two approved JPEG variants. The invited voter submitted scores of zero and five. The fixture revoked a second session for that same voter before the backup. Mail delivery stayed in Mailpit, and the fixture had external moderation and push disabled.

After stopping the API and Kratos, the rehearsal took logical backups of both databases and copied the approved detail and thumbnail objects. It verified all four SHA-256 checksums before restoring to fresh PostgreSQL databases and an empty S3Mock bucket under the original object keys. The recovery stack reused the fixture signer to verify the pre-backup revocation. Fresh email-code sign-ins preserved all three Kratos identities, application account IDs and terms acceptance. The authorized voter read both JPEGs byte for byte and saw their original ballot. The host saw that ballot under the same voter. The unrelated signed-in account received 404 for both photos and the results. The revoked bearer also failed on all three endpoints.

The fixture took 16 seconds from quiesced backup to verified access after restore. The rehearsal covered logical application and identity recovery together with an S3-compatible media fixture. Production-sized backups, a matched restore using the site's SeaweedFS data, independent retrieval of the site's backup set and production recovery time and data loss require separate evidence.

The qualified SeaweedFS 4.55 image also passed a separate local volume restore. Its readiness endpoint returned 200, an authenticated S3 PUT and GET preserved the synthetic object, and the same bytes were readable after restoring the volume archive into an empty data directory. This check covered the storage service separately from the matched identity and application fixture.

The site-loss drill remains open. The available inventory did not identify an independently retrievable off-host recovery set covering OpenBao, the application and Kratos databases, and the approved photos. On 29 November the operator had no further inventory location to identify. The December 1 rollout decision keeps backups local for the workstation phase. On cloud rollout, locate or establish an independently retrievable set, and record its recovery point and custodian in the private inventory. Keep decryption material and unseal shares in operator custody. On retrieval, verify the inventory checksums and restore the set in isolation. Record the recovered marker, account, ballot, private photo access and privacy choices, elapsed recovery time, and the window of lost writes. RTO and data loss remain unmeasured.

## Verify an off-host recovery set

1. Record the site, release, Flyway version, backup time, and recovery custodian in the private inventory. Use one recovery point for the application and Kratos database dumps and the approved photo objects. Quiesce writers while making that matched copy. Include a checksum-verified OpenBao snapshot with the site's credential state. [Media backup](application-chart.md#invited-workstation-media) · [Raft recovery](#rehearse-loss-of-the-single-member)
2. Record SHA-256 checksums for all four components in the encrypted set. Verify the owner-approved encryption recipient before writing to the independent destination. Keep the decryption material and OpenBao unseal shares under independent operator custody. Record the encrypted archive checksum and storage location separately from the workstation.
3. Retrieve the encrypted set from the independent destination using the recovery credentials. Compare its archive checksum with the inventory. Decrypt into a protected staging directory on the isolated recovery host, verify the four component checksums, and inspect both PostgreSQL dump inventories before restoring.
4. Restore the secrets, both databases and approved media into the isolated release with live mail and push disconnected. Verify the OpenBao marker, a preserved identity and session revocation, an existing ballot with its score, an authorized photo read and a denied read by an unrelated account. Confirm matching privacy choices and replay deletions made after the backup before any public access is enabled.
5. Record the elapsed restore time and data-loss window against the last committed marker. Remove rehearsal copies according to the backup retention policy. Record a complete result only once the archive has been retrieved from the independent destination and the restored app passes the functional checks.
