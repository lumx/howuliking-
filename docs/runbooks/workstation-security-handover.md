# Private beta security handover

**12 December 2026 · Linux workstation owner · existing Fedora k3d beta**

The reviewed code is on `main` at [4e0e352](https://github.com/lumx/howuliking-/commit/4e0e3528948dc5e7b24da16088a332b5ab03b33e). [CI passed](https://github.com/lumx/howuliking-/actions/runs/48975899603), including an isolated Redis TLS and ACL test, Nginx routing, dependency scans, and both mobile builds. No live change or restore was performed from the Mac.

| Work still open | What closes it |
| --- | --- |
| Review release images before rollout | Private reports for all three candidate bundles and any additional deployed digests, with findings resolved or explicitly reviewed |
| Enable Redis TLS and separate users | Successful isolated rehearsal followed by owner cutover and live verification of all enabled clients |
| Rehearse off-host recovery before cloud or public rollout | Independent retrieval, isolated restore, access and privacy checks, measured recovery time and data-loss window |

**Keep the beta invite-only.** Leave `production.publicAdmission=false`, `privateBetaModeration.observeOnly=true`, `privateBetaModeration.singleOwner=true` and `asyncModeration.autoRemove=false`. Preserve the site's existing worker and delivery modes. Flags must remain available for tuning. Automated moderation must neither remove posts nor hold them on a timeout. Leave the separate public MFA and enforcement cutover for later.

The owner controls merging, deployment, live credential changes and recovery. Keep private inputs and reports outside Git. Never paste secrets, private manifests, user data or recovery material into a handoff.

## 1. Identify the running site

Run from the Linux checkout after the owner has reconciled local changes with `main`. These commands inspect the site without changing it. Stop on any failure. A newer commit needs its own review and successful checks.

```bash
(
  set -eu
  git merge-base --is-ancestor 4e0e3528948dc5e7b24da16088a332b5ab03b33e HEAD
  test -z "$(git status --porcelain)"
  git rev-parse HEAD
  export KUBECONFIG="$HOME/.local/share/howuliking-beta/kubernetes/kubeconfig"
  export PATH="${KUBECONFIG%/*}/tools:$PATH"
  helm --kube-context k3d-howuliking-beta -n howuliking-beta list --filter '^app$'
  scripts/workstation-check cluster --context k3d-howuliking-beta --namespace howuliking-beta \
    --connector-container howuliking-beta-cloudflared \
    --observability-access-file "${KUBECONFIG%/*}/observability-access.values.json"
)
```

Record the installed Helm revision, chart, API digest, schema version, worker modes and last verified Android build. Confirm a usable backup and a schema-compatible rollback release. If the installed release predates these checks, investigate each difference before upgrading. The native K3s installer targets `howuliking-live`. Do not run its bootstrap or backend installation against this beta.

## 2. Build and scan the exact candidate

Use the [Linux release commands](../adr/done/0012-workstation-invited-release.md#release-commands) from a clean published revision. Build into a fresh directory with the privacy worker and qualified identity images. The 26 November handoff predates this change and lacks the identity bundle. A directory containing only checksums and image references is insufficient.

Install Skopeo and Trivy on the builder and refresh the scanner databases. Set `PRIVATE_INPUT_DIR` to an existing owner-only directory outside the checkout. The following assumes the default release output path. Use the actual build directory if different. Run all three scans, retaining reports even when findings cause a failure.

```bash
(
  set -eu
  umask 077
  out=".dev/workstation-release/$(git rev-parse --short HEAD)"
  evidence=$(mktemp -d "${PRIVATE_INPUT_DIR:?set the private directory}/image-review.XXXXXXXX")
  (cd "$out" && sha256sum --check howuliking-workstation.tar.sha256)
  result=0
  for bundle in linux-amd64 monitoring-amd64 identity-amd64; do
    if ! scripts/workstation-images scan "$out/$bundle" > "$evidence/$bundle.scan.json"; then
      printf 'Review required for %s\n' "$bundle" >&2
      result=1
    fi
  done
  exit "$result"
)
```

Match the reports to the final Helm images, including init containers, hooks and site overrides. Review the scanner database date, package coverage and findings for each digest. Missing archives, mismatched checksums, empty reports or missing coverage block qualification. Follow the [image review rules](releases.md#release-image-review) for high or critical findings and changed digests. Keep the reviewed inputs together through rollout.

## 3. Rehearse Redis before the owner switches the beta

Run `./scripts/dev release:check` on Linux with isolated fixtures. Then rehearse the candidate in a separate environment with synthetic data, separate keys, ports and volumes, and external mail and push disconnected. The CI fixture tests the listener and restricted probe and metrics accounts. It cannot verify the site's certificates, ACLs or application traffic.

1. Preserve the last working Helm values, credential versions, ConfigMaps and image references privately. Follow [workstation Redis configuration](../configuration.md#workstation-redis). Retain the database `root.crt` in `app-db-ca` and add `redis-ca.crt`. Issue a server certificate valid for the service name `redis`. Include the authority key identifier and verify the chain with `openssl verify -x509_strict -purpose sslserver -verify_hostname redis -CAfile "$REDIS_CA" "$REDIS_CERT"`.
2. Prepare a new private `app-redis` version with `tls.crt`, `tls.key`, `redis.conf`, `users.acl` and unique URL-safe passwords in the matching `<user>-password` keys. Disable the default user and omit legacy `requirepass` and inline users. Give `probe` only PING and `metrics` only required monitoring access. Scope `api`, enabled `moderation` and Firebase-only `sender` to their actual commands, keys and channels. The subscriptions-only sender needs no Redis password.
   For an independently staged bundle, seed these inputs under `app-redis-tls` and select `production.redisTlsSecret=app-redis-tls`. Confirm that this ExternalSecret is ready while `production.redisTls=false` and the legacy clients still use `app-redis`. Keep the old credential in place through cutover and rollback.
3. Set `production.redisTls=true` in the candidate's private site values. Review the rendered diff with all installed overlays, including private observability Access values in their original order. Check that the server disables plaintext and all enabled clients use the CA and their own credential references. Keep credentials out of Helm values.
4. Verify readiness, a fresh exporter scrape, API messaging and applicable worker wake-ups with synthetic events. Confirm rejection of plaintext, an untrusted CA, missing authentication, swapped passwords and writes by probe or metrics. Check that a flagged publication and a simulated moderation outage leave content visible with review evidence. Stop if any test fails.

**Owner cutover.** Follow the existing [k3d upgrade checklist](README.md#upgrade-checklist). Keep registration closed during migration. Migrate the direct primary and refresh the API grants. Coordinate the Redis server, credentials, CA and all clients in a single maintenance window. Plan for reconnects and avoid a mixed plaintext and TLS rollout. Deploy the API and private session routes before the mobile update.

Repeat step 1 with `--expect-revision` set to the new Helm revision on the cluster check. Verify dashboard access, recent metrics and normal application messaging. Check closed registration using the signed commissioning APK's uppercase, colon-separated SHA-256 certificate fingerprint.

```bash
scripts/workstation-check public --admission closed \
  --rehearsal-cert "${APK_SHA256_FINGERPRINT:?set the commissioning certificate fingerprint}"
```

If readiness, authentication, message delivery or the invite boundary fails, keep registration closed and stop promotion. Restore the last compatible application release together with its matching Redis configuration, CA and credential versions. A Helm rollback alone cannot restore external secret versions. Recheck the cluster and closed registration. Follow [application rollback](production-secrets.md#application-release-rollback) and preserve committed migrations.

## 4. Prove independent recovery

Use the [off-host recovery procedure](production-secrets.md#verify-an-off-host-recovery-set) with the recovery custodian. This is a separate exercise from the live upgrade.

1. Quiesce writers for a matched copy of the application and Kratos database dumps and approved photo objects. Include a verified OpenBao snapshot. Record the recovery point, schema, release, last committed marker and four checksums in the private inventory.
2. Verify the encryption recipient and retrieve the encrypted set from independent storage. Check its separately recorded checksum before decryption. Keep decryption material and unseal shares under independent custody.
3. On an isolated recovery host, verify every component and inspect both dump inventories. Restore only into the isolated release. Keep outbound delivery, analytics export and public traffic disconnected. Follow the [logical restore and push reconciliation steps](releases.md#backup-retention) before accepting new writes.
4. Confirm the OpenBao marker, preserved identity, denial of a revoked session, a preserved ballot, authorized and denied photo reads, current privacy choices and replay of subsequent deletions. Record pass or fail without personal data. Measure elapsed restore time and the gap between the last committed and recovered markers. Dispose of rehearsal copies under the retention policy.

If independent retrieval or any functional check fails, leave recovery unqualified. A local copy or matching checksums alone cannot establish recoverability.

## Return to the owner

Report the reviewed Git SHA, cluster and Helm revision, scan record IDs and unresolved findings, Redis rehearsal and live status, closed registration and flag-only checks, and recovery record ID with measured times. Distinguish passed, failed and untested items. Include the first failure and rollback outcome if applicable. Completing this handover does not authorize public registration.
