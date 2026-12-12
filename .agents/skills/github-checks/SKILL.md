---
name: github-checks
description: Run, monitor or diagnose development CI for how u liking? changes and reproduce checks in the current checkout.
---

Use [Checks](../../../.github/workflows/checks.yml) for PRs and pushes to main. Run GitHub CLI from this checkout. Match the ref, head SHA and run attempt before reporting a result.

- Inspect with `gh pr checks PR` or `gh run list --workflow checks.yml --branch REF --limit 10`.
- Only on request, dispatch with `gh workflow run checks.yml --ref REF` or retry with `gh run rerun RUN_ID --failed`. Confirm the run URL and status.
- Watch with `gh run watch RUN_ID --exit-status` when asked to wait or a later step depends on completion. Otherwise take one snapshot.
- Diagnose with `gh run view RUN_ID --log-failed`. Report the failing job, first actionable error and run link. Redact logs.
- For local reproduction follow the workflow’s tool versions and [verification guide](../../../README.md#verify). Run backend containers on the Linux workstation. Release validation does not deploy.
