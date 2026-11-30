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

[ADR 0013](0013-workstation-acceptance-and-store-review.md) owns installation, private access, email, recovery, device and store acceptance. Its release commands distinguish a fresh site from the existing persistent workstation. [ADR 0014](../todo/0014-promote-the-running-workstation.md) tracks Play signing association, continuity and the later admission switch.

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

Transfer the bundle, linux-amd64 and monitoring-amd64 directories together. On Fedora, enter the bundle. The image installer validates checksums, imports the OCI archives into the local K3s node and verifies that CRI resolves each digest. The separate ESO and OpenBao images come from their pinned release configurations. The Android APK uses the internal dev signing identity and contains arm64-v8a for phones and Apple Silicon emulators and x86_64 for the Fedora emulator.

Set `APP_NAMESPACE=howuliking-live` for the credential procedure. Copy `site.example.yaml` to a private path. Set `APP_CONTEXT` to the workstation context and `SITE_VALUES` to this YAML file with `production.origin.connectorIP` (the connector peer seen by Nginx) and `production.origin.backendCIDR` (the API pod source range). Use the first-install procedure below once per site. The bundled runbooks also cover the source checkout. Use the packaged chart and values commands on this page when working from the archive.

```sh
sha256sum -c SHA256SUMS
sudo ../linux-amd64/workstation-images install ../linux-amd64
sudo ../monitoring-amd64/workstation-images install ../monitoring-amd64
export IMAGE_VALUES=../linux-amd64/images.json
export MONITORING_VALUES=../monitoring-amd64/images.json
```

Create the namespace and its OpenBao TLS Secret and CA ConfigMap as described in the credential procedure. Install the scoped ESO controller using the chart in the bundle.

```sh
helm upgrade --install external-secrets ./external-secrets-2.15.0.tgz \
  --kube-context "$APP_CONTEXT" -n external-secrets --create-namespace \
  --set scopedRBAC=true --set-string scopedNamespace=howuliking-live \
  --set rbac.serviceAccountTokenCreate=false --wait --timeout 5m
```

Once the validating webhook is ready, bootstrap the packaged release. Follow the initialization, credential sync and restore instructions before the full upgrade. [Credential procedure](../../runbooks/production-secrets.md#bootstrap-a-fresh-release)

```sh
helm install app ./howuliking-workstation-*.tgz --kube-context "$APP_CONTEXT" \
  -n howuliking-live -f values-production.yaml -f values-invited.yaml \
  -f "$SITE_VALUES" --set production.secretsOnly=true
```

For the separate database roles initialized by ADR 0013, use its `workstation-deploy backend` command to apply schema grants after Flyway. For sites that already manage runtime grants, use the image values from the same candidate. Install and start the tunnel unit after checking the origin TLS names and the token file.

```sh
helm upgrade app ./howuliking-workstation-*.tgz --kube-context "$APP_CONTEXT" \
  -n howuliking-live -f values-production.yaml -f values-invited.yaml \
  -f "$SITE_VALUES" -f "$IMAGE_VALUES" -f "$MONITORING_VALUES" --wait --wait-for-jobs --timeout 12m
sudo install -m 0644 howuliking-tunnel.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now howuliking-tunnel.service
```

For a connector problem, stop `howuliking-tunnel.service` to take this origin offline. For an application rollback, keep the connector, DNS records and credential store in place and select a previous full Helm revision compatible with the committed database schema. Never roll back to the credential-bootstrap revision. [Rollback procedure](../../runbooks/production-secrets.md#bootstrap-a-fresh-release)
