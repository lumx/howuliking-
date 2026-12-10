---
name: invited-beta-rollout
description: Prepare, deploy and verify a how u liking? candidate on the existing persistent k3d invited beta.
---

Read the [existing beta procedure](../../../docs/runbooks/README.md#existing-persistent-k3d-beta). Identify the installed Helm revision, chart archive, worker image pins and schema version. Compare the candidate with the source that produced the deployed API and last verified Android build. Reconcile release-only fixes before choosing the candidate commit.

When hosted results exist for the candidate commit, check the release job for chart and packaging validation and the verify job for the aggregate result. Record the run URL alongside the candidate revision. [GitHub Actions](../../../README.md#github-actions)

For a requested deployment, use the installed site values and pin the images built from that commit. For shared runtime changes, scan all four service artifacts and check both privacy deployments use the same verified image. Compare the rendered resources against the installed release, including changes to pod-template checksums. Verify the encrypted pre-migration backup, run any required Flyway migration on the direct primary, and check runtime grants before replacing workloads. Record the previous revision and whether it can run with the new schema. [Database rollout](../../../docs/runbooks/postgres-index-rollout.md) · [Worker rollout](../../../docs/runbooks/privacy-worker.md)

Verify the Helm revision, ready pods, active sender, worker metrics and public admission boundary. Run the [API burst admission check](../../../docs/runbooks/workstation-production-tuning.md#api-burst-admission) across every ready API replica after a fresh Prometheus scrape. For a mobile change, verify the exact APK, upgrade the selected emulator in place and record which signed-in path completed. Keep site values, raw manifests and authentication material in private operator storage. Put the candidate commit, observed outcomes and any remaining checks in the dated [release evidence](../../../docs/adr/done/workstation-release-evidence.md).
