---
name: github-checks
description: Inspect, monitor or troubleshoot GitHub Actions checks for a branch, commit or pull request.
---

From this checkout, identify the [Checks](../../../.github/workflows/checks.yml) run by branch, head SHA and attempt. For [Local auth smoke](../../../.github/workflows/auth-smoke.yml) substitute `auth-smoke.yml`.

```sh
gh pr checks "$PR"
gh run list --workflow checks.yml --branch "$REF" --limit 5 --json databaseId,headSha,attempt,status,conclusion,url
gh run view "$RUN_ID" --attempt "$ATTEMPT" --log-failed
```

Take one snapshot unless completion matters. To wait, use `gh run watch "$RUN_ID" --exit-status`. Report the run URL, failing job and first actionable error. Redact logs. [Local reproduction](../../../README.md#verify)

Only on request, dispatch with `gh workflow run checks.yml --ref "$REF"` or retry with `gh run rerun "$RUN_ID" --failed`. Verify the new run or attempt.
