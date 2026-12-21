# how u liking?

Preserve unrelated work. Skip office skills. Update TODO.md only on request. Start with the relevant code and [one guide for the task](docs/README.md). Project skills are for development only.

## Git

All agents and project skills use `main` for new work, comparisons and CI. Use `origin/main` for the remote branch. Do not create another branch or switch an existing worktree unless the user explicitly requests it.

## Environments

- The Linux workstation is the backend unless explicitly told otherwise. Run containers and integration tests there with test-managed dependencies or reuse a verified, isolated development project. [Choose the test environment and clean up](docs/development.md#test-environments-and-cleanup). Ask before starting a temporary stack unless already requested. On every exit, remove temporary resources created for this run and verify cleanup. Keep synthetic data, keys, ports and volumes separate from the persistent beta. Use Kratos, Mailpit and local fixtures with external delivery off.
- Use existing connections from other machines. Report missing access or revision mismatches. On every host, leave SSH, tunnels, transfers, pushes, deployments and maintenance to the owner unless explicitly requested.
- [Android](README.md#connect-a-local-client) works on any supported host. Use iOS Simulator on Mac. Run at most one device per platform. Switching clients never changes the backend.

## Workstation diagnostics

Use [workstation tools](docs/development.md#local-observability) read-only. Confirm the project, engine, service, time and scrape freshness. Correlate by request ID. Collect native logs on the client host. Keep logs and handoffs free of bodies, credentials, tokens, emails, photos and scores.

## Change rules

- Keep the app API and Kratos sign-in outside Cloudflare Access. Preserve app authentication for user reports, personal appeals, exports and account deletion. On the public beta, serve the moderation and GDPR dashboards and their administrative APIs only on the [reviewer Access host](apps/moderation/README.md#public-beta-reviewers). Verify signed assertions, individual account mappings, primary-side revocation, CSRF and public-origin denial. Preserve separate infrastructure access controls.

- Enforce authorization on the primary. Test denial and revocation. Protect private media and links. Keep external calls outside transactions. Add forward migrations only. Preserve wire compatibility, retries and the distinction between zero and unanswered.
- For shared contracts edit [OpenAPI](backend/openapi/openapi.yaml) first and follow [generation and compatibility checks](docs/development.md#api-contract-and-code-generation).
- For service changes check the relevant [configuration and data rules](docs/configuration.md). For UI use the [design guide](docs/design/README.md), [vector rules](docs/design/icon-taxonomy.md#editing-and-delivery) and [native review](docs/development.md#review-the-local-app). Run dedicated accessibility checks only on request.
- Update [diagrams](docs/diagrams/README.md) and [architecture](ARCHITECTURE_REVIEW.md) with topology, ownership or routing changes. Update the [operator index](docs/runbooks/README.md) and owning guide for rollout changes.

## Workstation resources

- Run one heavy verification job at a time across agent sessions and worktrees on the Linux workstation. This includes Jest, full Node suites, builds, integration tests and benchmarks. Wrap the outer command once with the same per-user lock, for example `flock -w 120 -E 75 "$HOME/.howuliking-verification.lock" ./scripts/dev fast ui test/responsive-layout.ui.test.js`. Keep the lock file in place. If busy, continue lightweight work and recheck before retrying. Never bypass a busy lock.
- Before launching, check for existing jobs outside the lock, available memory (`free -h`) and sustained memory or I/O stalls (`/proc/pressure/{memory,io}`). Wait if a heavy job is active, available RAM is below 12 GiB on the 64 GiB host, or pressure persists. Report blocked checks if the host stays busy. Preserve required gates.
- During stalls use one bounded diagnostic request at a time. Back off on timeouts. Avoid overlapping Docker or kubectl polls. Stop only work you started for this task and leave other sessions and beta services alone.

## Verification

Run the [closest check](docs/development.md#fast-feedback) from the changed checkout. Preview `./scripts/dev fast changed --plan` or run `./scripts/dev fast changed` with your own paths. Check unmapped files and outstanding gates. Use `--json` for machine output. Use `unit`, `db` or `integration` for backend smoke tests, `node`, `layout`, `ios`, `android`, `types` or `lint` for mobile, `contract` for round wire examples, `desk` for moderation and `docs` for guides. Batch related classes with `./scripts/dev fast backend TestA TestB`.

Keep the first actionable error and source location. Fix and rerun before widening scope. Avoid raw log dumps. Complete [required verification](README.md#verify) with `./scripts/dev quiet check` for shared contracts and `./scripts/dev quiet release:check` for packaging, chart, edge or alert changes. Validate docs with `python3 scripts/workstation-release-docs.py --check .`. Report target, revision, result, first failure and coverage gaps. If a skill caused rework, include the stale step and verified correction.
