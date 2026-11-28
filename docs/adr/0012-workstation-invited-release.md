# 0012 — Prepare the invite-only workstation release on the Mac

**Accepted · 26 November 2026.** The first cohort has persistent accounts and photos. Prepare the mobile configuration, Linux/amd64 images and versioned Helm release on the Mac. The operator owns the Fedora 44 → 45 upgrade and workstation packages. Run the live origin on the Amsterdam workstation. Keep the synthetic benchmark in its own namespace with its own identity store, database, media and credentials. The workstation hosts the invited cohort and the first store release. Promotion and later opening registration share this installation under [ADR 0014](0014-promote-the-running-workstation.md). [Hosting ADR](0001-workstation-beta-and-performance-testing.md) · [Application chart](../runbooks/application-chart.md)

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
- [x] Resolve Expo local, dev, workstation and prod configurations. The workstation profile uses the two live URLs, closed registration, the dev application IDs, iOS associated domains and Android verified link filters. [Build profiles](../../apps/mobile/eas.json)
- [x] Update project dependencies within the Expo SDK 58 compatibility matrix and the stable Spring Boot 4 line. Spring Boot 4.2.0 manages OpenTelemetry 1.68.0. Update Guava to 33.8.0-jre, the AWS SDK to 2.59.10, React Native Firebase app and messaging to 27.2.0 and React types to 19.3.2. The frozen pnpm install, Expo dependency check and repository check passed with 98 API, 19 sender and 104 mobile tests.
- [x] In disposable local Compose stacks, use the private admission helper with public registration closed. An invited identity received a Mailpit sign-in code and accessed its signed API profile. Anonymous access was denied. The separate signed regression also passed photo publication, the zero-star ballot, session revocation and account deletion.
- [x] Package the shared chart with its vendored dependency, the pinned ESO installer chart, production values, workstation hostnames, tunnel settings and dedicated systemd unit. Render the packaged bootstrap and full release using synthetic site inputs. Verify API URL and issuer against mobile and tunnel configuration. [Package command](../../scripts/workstation-release)
- [x] In an isolated local Kubernetes cluster, install scoped ESO and the credential-bootstrap release with fixture TLS. Confirm the original eight application ExternalSecrets and OpenBao StatefulSet exist. The API server admitted the full upgrade manifests with fixture image digests. Remove the disposable cluster after the check.
- [x] Export all eight Linux/amd64 images as OCI archives, verify their transfer checksums and render the live chart with their recorded manifest digests. Confirm CRI resolves an offline digest reference in a disposable container runtime.
- [x] Package nine additional pinned Linux/amd64 monitoring images. Verify a monitoring image imports and resolves by its recorded digest in containerd. The invited overlay adds a ninth baseline credential and the Grafana service dashboards. [Monitoring runbook](../runbooks/workstation-observability.md)
- [ ] Before an upgrade, retain the previous full release and its matching image archive for rollback.
- [x] Build and verify the signed Android arm64 and x86_64 APK. Its embedded Expo config contains both tester URLs. Its native manifest registers the API hostname. Supply `RATING_ANDROID_PACKAGE_ID=com.howuliking.app.dev` and `RATING_ANDROID_CERT_SHA256=79:88:2C:45:05:DC:71:D2:ED:79:A5:B3:02:58:77:15:FD:8C:9E:49:F1:79:26:02:A6:0E:53:68:F4:46:90:4B` in the site's `app-api` credential bundle so the server can publish the matching Android association.
- [ ] After Apple Developer enrollment, provision the distribution signing identity and set `RATING_IOS_APP_ID` to the Apple team ID plus `.com.howuliking.app` for the TestFlight and App Store candidate. The Mac had zero valid signing identities at preparation time. Verify the signed association on each supported device before distributing iOS invitations. Android can proceed independently.

## First installation on the workstation

- [ ] **Operator** — Complete the Fedora upgrade, reboot and confirm disk space, K3s, Helm, cloudflared and the intended kube context. Use a network-policy-enforcing CNI, encrypted Kubernetes Secrets, persistent volumes and a dedicated namespace. Check outbound tunnel connectivity on port 7844. The Mac's unrelated Kubernetes context is outside this deployment.
- [ ] **Data and mail** — Supply a durable PostgreSQL primary with separate app and Kratos databases and roles, direct Flyway access, PgDog, verified TLS, real SMTP, private SeaweedFS on the capped workstation SSD and real moderation. Configure storage lifecycle and rehearse recovery of identities, ballots and media from an off-host backup. The live chart expects these site services. [Storage ADR](0002-private-beta-photo-storage.md) · [Site inputs](../runbooks/application-chart.md#production-site-inputs)
- [ ] **First Helm install** — Provide the site's connector IP and backend CIDR, set the measured pool and resource budgets and configure ESO. Install the credentials-only release, initialize and unseal OpenBao, store service credentials, supply public CA/JWKS ConfigMaps and wait for all ten baseline Secrets to sync. Set the mobile app association values above in `app-api`. Verify off-host recovery and independent custody of the unseal material. [Bootstrap and restore](../runbooks/production-secrets.md)
- [ ] **Full Helm upgrade** — Apply the same package, both supplied overlays, private site values and verified image references. Confirm Flyway completed on the direct primary, Kratos migrations completed, API readiness passed, and sender replicas are zero for baseline deployment. Follow ADR 0013 for the isolated Android FCM test and return to zero before public beta.
- [ ] **Origin and TLS** — Resolve `howuliking-origin.internal` on the Fedora host to the ingress ClusterIP. Resolve the admin hostname to that Service only from the private network. Provision the origin certificate chain for the API, auth and admin names, with a CA trusted by the API JVM. Put the connector's matching public CA bundle at `/etc/howuliking/origin-ca.pem`. Verify the connector's actual IPv4 socket peer at Nginx and the API source CIDR on the target CNI. Confirm 8443 and 9443 are reachable only by their intended callers, including host-network paths.
- [ ] **Connect** — Place only this tunnel's token in root-owned `/etc/howuliking/tunnel-token` (0600). Retrieve it from the named tunnel in the Cloudflare dashboard on the workstation. Install the packaged unit and confirm its status and a healthy connector. Keep credentials out of manifests, shell history and the release archive.
- [ ] **Admit a tester** — With an authorized operator context, run `kubectl --context "$APP_CONTEXT" -n howuliking-live port-forward --address 127.0.0.1 svc/kratos 4434:4434`. In the bundle directory, run `node admit-beta-account.mjs`, type one invited address on standard input and press Enter followed by Ctrl-D. The tester can now request an email sign-in code. Close the port-forward when finished.
- [ ] **Accept the release** — From cellular, an admitted account signs in by email, follows an invite, submits a ballot, uploads a signed photo directly to storage and sees it publish after moderation. Check an uninvited account is denied, public admin routes are denied, and an authenticated image read requires authorization. Restart and upgrade once, confirm the original accounts and round survive, and verify rollback to a previous full revision against the migrated schema. Complete the two-pod qualification before admitting testers. [Tester gates](0008-beta-user-testing-and-release-evidence.md)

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

Once the validating webhook is ready, bootstrap the packaged release. Follow the initialization, credential sync and restore instructions before the full upgrade. [Credential procedure](../runbooks/production-secrets.md#bootstrap-a-fresh-release)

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

For a connector problem, stop `howuliking-tunnel.service` to take this origin offline. For an application rollback, keep the connector, DNS records and credential store in place and select a previous full Helm revision compatible with the committed database schema. Never roll back to the credential-bootstrap revision. [Rollback procedure](../runbooks/production-secrets.md#bootstrap-a-fresh-release)
