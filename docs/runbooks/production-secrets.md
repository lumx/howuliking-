# Production credentials on Hetzner

The production profile installs OpenBao in the application's private namespace. External Secrets Operator (ESO) authenticates with a short-lived Kubernetes service-account token, reads OpenBao KV v2 over TLS and writes one Kubernetes Secret per consumer. Flyway and the application read those Secrets through their existing mounts and environment variables. Runtime requests have no dependency on OpenBao availability. The workstation launcher generates its own synthetic credentials and works without either component. [Credential names and keys](application-chart.md#production-site-inputs) · [ESO OpenBao provider](https://github.com/external-secrets/external-secrets/blob/v2.15.0/apis/externalsecrets/v1/secretstore_openbao_types.go)

## Prepare the site

Use a dedicated namespace, a NetworkPolicy-enforcing CNI, persistent storage and Kubernetes Secret encryption at rest. Restrict access to Secrets, workload creation, pod exec and port-forward. The ESO controller can read and write Secrets in the application namespace. Keep OpenBao off the Cloudflare Tunnel. Set `APP_CONTEXT`, `APP_NAMESPACE`, `SITE_VALUES` and `PKI_DIR` on the private operator machine. Supply the server certificate chain, key and public CA from the site's PKI. Issue the certificate for `openbao.$APP_NAMESPACE.svc` and IP `127.0.0.1` for the local administrative connection. The cluster's bootstrap TLS key and its issuing CA require an independent recovery path.

```sh
chart=config/benchmarks/workstation/chart
k() { kubectl --context "$APP_CONTEXT" -n "$APP_NAMESPACE" "$@"; }
apphelm() { helm "$@" --kube-context "$APP_CONTEXT" -n "$APP_NAMESPACE"; }
# Create the application namespace on a fresh cluster.
k create namespace "$APP_NAMESPACE"
k create secret generic openbao-tls --from-file=tls.crt="$PKI_DIR/tls.crt" \
  --from-file=tls.key="$PKI_DIR/tls.key" --from-file=ca.crt="$PKI_DIR/ca.crt"
k create configmap openbao-ca --from-file=ca.crt="$PKI_DIR/ca.crt"
```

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
   k get pod openbao-0 -w
   ```

2. Once the pod is running, open a private connection in a separate terminal using the same context and namespace. Use the local `bao` CLI with the site's public CA. Run initialization once with a separate PGP public key for each share and one for the initial root token. Deliver the encrypted shares to their custodians and keep recovery material off the cluster. Each custodian enters a decrypted share at the hidden `bao operator unseal` prompt until the threshold is met. Use a protected operator session and local token helper for login.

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
   k annotate secretstore app-production reconcile-at="$(date +%s)" --overwrite
   k wait --for=condition=Ready secretstore/app-production --timeout=5m
   k annotate externalsecret -l app.kubernetes.io/instance=app force-sync="$(date +%s)" --overwrite
   k wait --for=condition=Ready externalsecret -l app.kubernetes.io/instance=app --timeout=10m
   ```

5. After all eight targets have synced, upgrade the same release with both values files. The pre-upgrade Flyway Job now has its direct-primary credential and CA. Later upgrades use the same command. Keep `production.secretsOnly` out of the site file. Choose a previous **full application revision** for a rollback. Rolling back to the initial bootstrap revision removes the application workloads.

   ```sh
   apphelm upgrade app "$chart" -f "$chart/values-production.yaml" -f "$SITE_VALUES" \
     --wait --wait-for-jobs --timeout 12m
   ```

**An existing production release with manually provisioned Secrets** can upgrade directly in full application mode. Back up the existing source credentials and retain the current Secrets and public ConfigMaps for Flyway and the running pods. Confirm the Secrets are mutable and have no other managing controller. Provision the TLS inputs and ESO first. Run the full upgrade with a longer timeout (for example `--timeout 30m`) and use a second operator terminal to initialize OpenBao and seed the **same current values** as soon as its pod starts. Check target ownership and successful synchronization before retiring the old provisioning process or rotating credentials. An upgrade retry uses the existing Raft data. [ESO ownership and deletion](https://external-secrets.io/latest/guides/ownership-deletion-policy/)

## Rotation and recovery

- **Rotate a credential** at the issuer with overlap where supported, then update the matching OpenBao bundle. ESO refreshes every five minutes. To request an immediate refresh use `k annotate externalsecret app-api force-sync="$(date +%s)" --overwrite`. Verify `status.refreshTime` advanced, roll the consuming workloads and exercise the affected operation before revoking the old credential. Environment variables are captured at process start. Coordinate shared Redis, admin bearer and TLS changes across their consumers. Preserve the required verification window when rotating JWT keys and publish matching public JWKS. [ESO refresh behavior](https://external-secrets.io/latest/api/externalsecret/)
- **Enable the sender** by first seeding `app-sender` and `app-firebase`, then upgrading with a positive `production.senderReplicas` value. Those two additional ExternalSecrets reconcile before the new sender can start. With zero sender replicas they are omitted. Removing an ExternalSecret removes its owned Kubernetes Secret. Deleting a provider value alone retains the last synchronized Secret and raises a sync error. Revoke compromised credentials at the issuer.
- **Recover the manager** from encrypted off-host Raft snapshots with independent custody of the unseal shares and bootstrap PKI. Take a snapshot using `bao operator raft snapshot save` with a private destination, including before chart upgrades. Restore into an isolated installation, unseal using the original shares, verify Kubernetes auth against the recovery cluster and sync a disposable consumer before declaring the backup usable. A single beta Raft member requires operator unseal after a restart and cannot survive loss of its volume without a backup. If availability requires it, provision three voting members on independent hosts and volumes, configure peer discovery and TLS, then verify quorum under host loss. [OpenBao Raft recovery](https://openbao.org/docs/concepts/integrated-storage/) · [Helm operation](https://openbao.org/docs/platform/k8s/helm/run/)
- **Monitor** sealed state, unavailable members, ESO `Ready`/refresh failures, backup age and available space on the data and audit volumes. The chart enables a private file audit device. Restrict and rotate its logs and signal OpenBao with `SIGHUP` on rotation. A full or unwritable audit volume can stop requests. Exercise site paging, credential rotation, restore, TLS renewal and allowed/denied network paths on Hetzner before live admission. [OpenBao file audit operation](https://openbao.org/docs/audit/file/)
