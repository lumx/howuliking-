# 0012 — Prepare the invite-only workstation release on the Mac

**Accepted · 26 November 2026.** The first cohort has persistent accounts and photos. Prepare the mobile configuration, Linux/amd64 images and versioned Helm release on the Mac. The operator upgraded the workstation to Fedora 45 and restarted it before the 30 November Android rehearsal. Site recovery and post-reboot checks for the live installation remain under ADR 0013. [Fedora rehearsal](../../runbooks/extended-device-rehearsal.md#fedora-continuation--30-november-2026) Run the live origin on the Amsterdam workstation. Keep the synthetic benchmark in its own namespace with its own identity store, database, media and credentials. The workstation hosts the invited cohort and the first store release. Promotion and later opening registration share this installation under [ADR 0014](../todo/0014-promote-the-running-workstation.md). [Hosting ADR](../in-progress/0001-workstation-beta-and-performance-testing.md) · [Application chart](../../runbooks/application-chart.md)

**Implementation status · Done for Mac release preparation, reviewed 28 November 2026.** The repository packages the signed rehearsal APK, pinned images and chart. The Android and Kubernetes checks below passed. The release operator owns rollback archive retention, Fedora commissioning and Apple signing under ADR 0013. ADR 0014 owns promotion of the exact tested store artifact. [Bundle packager](../../../scripts/workstation-release) · [Image packager](../../../scripts/workstation-images) · [Expo build profiles](../../../apps/mobile/eas.json)

Use [ADR 0013](0013-workstation-acceptance-and-store-review.md) for the operator commands and evidence from database initialization through store submission.

## Names and ownership

| Purpose | Configuration |
| --- | --- |
| Mobile API, invitations, verified links | `https://howuliking-api.zhaveli.com` |
| Kratos and public JWT issuer | `https://howuliking-auth.zhaveli.com/` |
| API-only JWKS and identity administration | `https://howuliking-admin.zhaveli.com:9443` via private cluster DNS |
| Dedicated Cloudflare tunnel | `howuliking-workstation` · `449c6b20-ebc2-401e-a851-d407f4c755d9` |
| Connector destination | `https://howuliking-origin.internal:8443` resolved on the workstation to the private ingress Service |
| App release | Helm release `app` in namespace `howuliking-live` · `workstation` uses the internal rehearsal identity and `live-store` uses the production identity for store beta and release |

The existing Cloudflare zone is `zhaveli.com`. Each public name has a proxied CNAME to this tunnel. Each tunnel rule validates its own origin hostname and certificate. The final rule returns 404. The Cloudflare change is confined to these two records and the dedicated tunnel. Before retrying provisioning, read back their names, tunnel ID and targets. Stop on an existing record or tunnel with a different owner. Amsterdam identifies the machine's location. DNS zone selection provides no EU-only traffic or data-residency guarantee. [Tunnel setup](https://developers.cloudflare.com/tunnel/get-started/) · [Certificate coverage](https://developers.cloudflare.com/ssl/edge-certificates/universal-ssl/limitations/) · [Origin parameters](https://developers.cloudflare.com/tunnel/reference/origin-parameters/)

## Mac preparation

- [x] Read the active zone, check both exact DNS names, the wildcard and the tunnel name for collisions, then create the dedicated resources. Read back the two proxied targets, origin TLS settings and fallback rule. Both names completed public TLS verification and returned Cloudflare HTTP 530 while the tunnel awaited its first connector.
- [x] Resolve Expo local, dev, workstation and prod configurations. The workstation profile uses the two live URLs, closed registration, the dev application IDs, iOS associated domains and Android verified link filters. [Build profiles](../../../apps/mobile/eas.json)
- [x] Update project dependencies within the Expo SDK 58 compatibility matrix and the stable Spring Boot 4 line. Spring Boot 4.2.0 manages OpenTelemetry 1.68.0. Update Guava to 33.8.0-jre, the AWS SDK to 2.59.10, React Native Firebase app and messaging to 27.2.0 and React types to 19.3.2. The frozen pnpm install, Expo dependency check and repository check passed with 98 API, 19 sender and 104 mobile tests.
- [x] In disposable local Compose stacks, use the private admission helper with public registration closed. An invited identity received a Mailpit sign-in code and accessed its signed API profile. Anonymous access was denied. The separate signed regression also passed photo publication, the zero-star ballot, session revocation and account deletion.
- [x] Package the shared chart with its vendored dependency, the pinned ESO installer chart, production values, workstation hostnames, tunnel settings and dedicated systemd unit. Render the packaged bootstrap and full release using synthetic site inputs. Verify API URL and issuer against mobile and tunnel configuration. [Package command](../../../scripts/workstation-release)
- [x] In an isolated local Kubernetes cluster, install scoped ESO and the credential-bootstrap release with fixture TLS. Confirm the original eight application ExternalSecrets and OpenBao StatefulSet exist. The API server admitted the full upgrade manifests with fixture image digests. Remove the disposable cluster after the check.
- [x] Export all eight Linux/amd64 images as OCI archives, verify their transfer checksums and render the live chart with their recorded manifest digests. Confirm CRI resolves an offline digest reference in a disposable container runtime.
- [x] Package nine additional pinned Linux/amd64 monitoring images. Verify a monitoring image imports and resolves by its recorded digest in containerd. The invited overlay adds a ninth baseline credential and the Grafana service dashboards. [Monitoring runbook](../../runbooks/workstation-observability.md)
- [x] Build and verify the signed Android arm64 and x86_64 APK. Its embedded Expo config contains both tester URLs. Its native manifest registers the API hostname. Supply `RATING_ANDROID_PACKAGE_ID=com.howuliking.app.dev` and `RATING_ANDROID_CERT_SHA256=79:88:2C:45:05:DC:71:D2:ED:79:A5:B3:02:58:77:15:FD:8C:9E:49:F1:79:26:02:A6:0E:53:68:F4:46:90:4B` in the site's `app-api` credential bundle so the server can publish the matching Android association.

## First installation on the workstation

[Runbook index](../../runbooks/README.md) is the operator flow entry point. [ADR 0013](0013-workstation-acceptance-and-store-review.md) owns installation, private access, email, recovery, device and store acceptance. Its packaged installer targets a fresh native K3s cluster in `howuliking-live` and requires the selected context to match the local `sudo k3s` cluster. The existing k3d beta uses its actual context and `howuliking-beta`; do not run the packaged installer against that site. [ADR 0014](../todo/0014-promote-the-running-workstation.md) tracks Play signing association, continuity and the later admission switch.

### Cloudflare, tunnel and origin troubleshooting

On the persistent k3d beta, use the [cluster and public checks](../../runbooks/README.md#existing-persistent-k3d-beta) to test the Docker connector and the two public hostnames. On native K3s, run `./workstation-check cluster --context "$APP_CONTEXT" --namespace howuliking-live` from the extracted bundle. For a closed site, follow with `./workstation-check public --admission closed`. The bundled checker reads the signing fingerprint recorded at packaging. If the cluster is healthy and a public check fails, inspect the hostname, tunnel route and origin certificate using the [private Cloudflare checks](0013-workstation-acceptance-and-store-review.md#keep-the-workstation-private-behind-cloudflare) and [HTTPS origin procedure](../../runbooks/workstation-benchmarks.md#invite-only-https-origin).

## Release commands

From the repository root on the Mac, prepare a new directory per candidate.

```sh
./scripts/dev api:generate
scripts/android-device-apk workstation
scripts/workstation-release .dev/workstation-release/bundle .dev/mobile/android-workstation.apk
scripts/workstation-images build .dev/workstation-release/linux-amd64
scripts/workstation-images monitoring .dev/workstation-release/monitoring-amd64
(cd .dev/workstation-release && COPYFILE_DISABLE=1 tar -cf howuliking-workstation.tar bundle linux-amd64 monitoring-amd64 && shasum -a 256 howuliking-workstation.tar > howuliking-workstation.tar.sha256)
```

On the Linux workstation run `scripts/identity-candidates --export-directory .dev/workstation-release/identity-amd64` to qualify and export the exact Kratos, OpenBao and ingress images. Transfer this directory alongside the application and monitoring image sets. Its checksummed `images.json` supplies both the Kratos and ingress digests and the OpenBao subchart override. The extracted `workstation-deploy` imports it during bootstrap and applies it last on upgrade. Keep this identity directory beside the bundle and both other image directories. On an existing single-member OpenBao site, arrange local snapshot and unseal coverage before scheduling the pod replacement.

Place the four directories together on the target: `bundle`, `linux-amd64`, `monitoring-amd64` and `identity-amd64`. On Fedora, enter the bundle. The image installer validates checksums, imports the OCI archives into the local K3s node and verifies that CRI resolves each digest. The identity archive supplies OpenBao. The server bundle verifies the ESO chart download against its pinned SHA-256. The Android APK uses the internal dev signing identity and contains arm64-v8a for phones and Apple Silicon emulators and x86_64 for the Fedora emulator.

Set `APP_NAMESPACE=howuliking-live` for the fresh packaged site. Copy `site.example.yaml` to a private path. Set `APP_CONTEXT` to the context for the workstation's native K3s cluster and `SITE_VALUES` to this YAML file with `production.origin.connectorIP` (the connector peer seen by Nginx) and `production.origin.backendCIDR` (the API pod source range). Set `PKI_DIR` to the private OpenBao TLS directory and `PGSERVICE` to the direct-primary operator service before the backend phase. The packaged helper checks that `APP_CONTEXT` resolves to the same cluster as local `sudo k3s` and always uses the `howuliking-live` namespace. Do not use it to inspect or upgrade the existing k3d beta in `howuliking-beta`; follow the existing-site commands in [ADR 0013](0013-workstation-acceptance-and-store-review.md) and [ADR 0014](../todo/0014-promote-the-running-workstation.md). The bundled runbooks also cover source-checkout commands. [Runbook index](../../runbooks/README.md)

From the `bundle` directory, verify the release and start the three supported helper phases. Keep `linux-amd64`, `monitoring-amd64` and `identity-amd64` as sibling directories of `bundle`, as shown above.

```sh
sha256sum -c SHA256SUMS
# Replace `workstation` with the actual native K3s context name.
export APP_CONTEXT=workstation APP_NAMESPACE=howuliking-live
export SITE_VALUES="$HOME/howuliking-private/site.yaml"
export PKI_DIR="$HOME/howuliking-private/openbao-tls"
export PGSERVICE=howuliking-workstation-admin
./workstation-deploy bootstrap
```

`workstation-deploy bootstrap` validates the chart archive and context, imports the identity images, installs the scoped ESO release with the bundled `values-external-secrets.yaml`, and installs the secrets-only app release with its production, invited, site, release and identity values. After it reports that OpenBao is present, follow [the private OpenBao initialization and credential seeding steps](../../runbooks/production-secrets.md#initialize-and-seed-openbao); skip that runbook's direct Helm installation step. After credentials are synchronized and the database roles are prepared as described in ADR 0013, run the backend phase:

```sh
./workstation-deploy backend
```

The backend helper imports the Linux and monitoring images, applies the complete values overlay set, waits for Flyway to finish, applies the runtime and V52 Firebase grants where configured, then waits for ExternalSecrets and workload readiness. Once origin DNS/TLS and the tunnel token are installed as described in ADR 0013, run the connect phase:

```sh
./workstation-deploy connect
```

The connect helper installs and starts the tunnel unit and runs the cluster check. ADR 0013 owns the database preparation, private inputs, tunnel setup and acceptance evidence.

For a connector problem, stop `howuliking-tunnel.service` to take this origin offline. For an application rollback, keep the connector, DNS records and credential store in place and select a previous full Helm revision compatible with the committed database schema. Never roll back to the credential-bootstrap revision. [Rollback procedure](../../runbooks/production-secrets.md#application-release-rollback)
