---
name: github-checks
description: Run, monitor or diagnose the how u liking? GitHub Actions Checks workflow, or reproduce a backend, mobile or release job on the workstation.
---

Use `./scripts/dev ci` with the repository's [Checks workflow](../../../.github/workflows/checks.yml).

- Inspect a PR with `./scripts/dev ci pr 123`, or list runs with `./scripts/dev ci list main`. When asked to wait for a PR, use `./scripts/dev ci pr-watch 123` to follow its reported checks through completion. For a specific workflow run, match the ref, head SHA and event to the requested change.
- For a requested manual run, use `./scripts/dev ci dispatch REF`. Watch its returned run ID with `./scripts/dev ci watch RUN_ID`. If dispatch returns no ID, identify the matching workflow_dispatch run in the list before watching. A push to main or a PR update already triggers Checks.
- Read failed steps with `./scripts/dev ci failed RUN_ID`. Use `./scripts/dev ci retry RUN_ID` for a requested retry of failed jobs. Report the run URL, failing job and first actionable error.
- Reproduce a job with `./scripts/dev ci local backend`, `local mobile` or `local release`. The workflow owns tool versions and setup. The backend job includes the desktop moderation suite, and the release job requires Android signing tools.
