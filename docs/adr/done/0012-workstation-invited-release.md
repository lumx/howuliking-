# 0012 — Package the invited workstation release

Accepted 26 November 2026. The workstation hosts persistent beta accounts and photos. Keep synthetic tests isolated. [Original Mac preparation and evidence](https://github.com/lumx/howuliking-/blob/3d6a930a3177f7632196e9161021f1110ad711e8/docs/adr/done/0012-workstation-invited-release.md) · [Store promotion](../todo/0014-promote-the-running-workstation.md)

## Names and ownership

- The [mobile profiles](../../../apps/mobile/eas.json) and [tunnel routes](../../../config/workstation/tunnel.json) must agree on API and auth origins. Verify the issuer including its trailing slash, origin TLS names, private admin route and fallback denial. Check ownership before changing DNS or tunnel records.
- The [existing k3d beta](../../runbooks/README.md#existing-persistent-k3d-beta) uses `howuliking-beta`. The packaged installer targets **fresh native K3s only**, in `howuliking-live`. Keep the previous full release, image archives and checksums for rollback.

## Release commands

The operator builds from a clean published checkout on the Linux workstation. Use a fresh output directory per candidate. Prepare the [Android signing inputs](../../runbooks/android-push-release-check.md#private-beta-release), Docker with Buildx for identity qualification and image builds, and local Skopeo for upstream image export.

```sh
(
  set -e
  out=".dev/workstation-release/$(git rev-parse --short HEAD)"
  test ! -e "$out" || { echo "Choose a fresh output directory" >&2; exit 1; }
  scripts/android-device-apk workstation
  scripts/workstation-release "$out/bundle" .dev/mobile/android-workstation.apk
  scripts/workstation-images build --with-privacy-worker "$out/linux-amd64"
  scripts/workstation-images monitoring "$out/monitoring-amd64"
  scripts/identity-candidates --export-directory "$out/identity-amd64"
  cd "$out"
  tar -cf howuliking-workstation.tar bundle linux-amd64 monitoring-amd64 identity-amd64
  sha256sum howuliking-workstation.tar > howuliking-workstation.tar.sha256
)
```

Keep all four directories together. The identity archive supplies the qualified Kratos, OpenBao and ingress pins. The [privacy worker image](../../runbooks/gdpr-requests.md#gdpr-workers) serves both archive and maintenance roles.

## First installation on the workstation

Use [commissioning](0013-workstation-acceptance-and-store-review.md#1-connect-and-prepare-the-workstation) for host setup and [database and deployment steps](0013-workstation-acceptance-and-store-review.md#2-initialize-the-databases-and-deploy-the-backend) for the exact order. The selected context must match local `sudo k3s`. After bootstrap, [initialize and seed OpenBao](../../runbooks/production-secrets.md#initialize-and-seed-openbao) before starting workloads. Keep credentials outside the package.

For connector failure, stop the dedicated tunnel service to take this origin offline. For [application rollback](../../runbooks/production-secrets.md#application-release-rollback), retain the connector, DNS and credential store. Select a full release compatible with the committed schema. Never roll back to the secrets-only bootstrap.
