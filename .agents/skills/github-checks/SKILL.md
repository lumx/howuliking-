---
name: github-checks
description: Inspect, monitor or troubleshoot GitHub Actions checks for main, a commit or a pull request.
---

Identify workflow, SHA and attempt. Start with one snapshot. [Reproduce](../../../docs/development.md#fast-feedback) the first failed test when relevant.

```sh
gh pr checks "$PR" --json name,state,link
gh run list --workflow checks.yml --branch main --limit 5 --json databaseId,headSha,attempt,status,conclusion,url
./scripts/dev fast ci "$RUN_ID" "$ATTEMPT"
```

For auth smoke substitute `auth-smoke.yml`. The filtered command retrieves failed logs. Use the job conclusion to judge success. Monitor with `gh run watch "$RUN_ID" --exit-status` only when completion matters. Report run URL, failing job and first redacted error. [Clean up](../../../docs/development.md#test-environments-and-cleanup) local scratch files. Preserve remote artifacts.

Only on request dispatch `gh workflow run checks.yml --ref main` or retry `gh run rerun "$RUN_ID" --failed`. Verify the new attempt.
