# how u liking?

Preserve unrelated work. Skip office skills. Update TODO.md only on request. Start with the relevant code and [one guide for the task](docs/README.md). Project skills are for development only.

## Environments

- The Linux workstation is the backend unless explicitly told otherwise. Run containers and integration tests there in an isolated [Compose project](README.md#workstation-setup). Keep synthetic data, keys, ports and volumes separate from the persistent beta. Use Kratos, Mailpit and local fixtures with external delivery off.
- Use existing connections from other machines. Report missing access or revision mismatches. On every host, leave SSH, tunnels, transfers, pushes, deployments and maintenance to the owner unless explicitly requested.
- [Android](README.md#connect-a-local-client) works on any supported host. Use iOS Simulator on Mac. Run at most one device per platform. Switching clients never changes the backend.

## Workstation diagnostics

Use [workstation tools](docs/development.md#local-observability) read-only. Confirm the project, engine, service, time and scrape freshness. Correlate by request ID. Collect native logs on the client host. Keep logs and handoffs free of bodies, credentials, tokens, emails, photos and scores.

## Change rules

- Enforce authorization on the primary. Test denial and revocation. Protect private media and links. Keep external calls outside transactions. Add forward migrations only. Preserve wire compatibility, retries and the distinction between zero and unanswered.
- For shared contracts edit [OpenAPI](backend/openapi/openapi.yaml) first and follow [generation and compatibility checks](docs/development.md#api-contract-and-code-generation).
- For service changes check the relevant [configuration and data rules](docs/configuration.md). For UI use the [design guide](docs/design/README.md), [vector rules](docs/design/icon-taxonomy.md#editing-and-delivery) and [native review](docs/development.md#review-the-local-app). Run dedicated accessibility checks only on request.
- Update [diagrams](docs/diagrams/README.md) and [architecture](ARCHITECTURE_REVIEW.md) with topology, ownership or routing changes. Update the [operator index](docs/runbooks/README.md) and owning guide for rollout changes.

## Verification

Run the [smallest relevant check](README.md#verify) in the changed checkout. Use `./scripts/dev check` for shared contracts and `./scripts/dev release:check` for packaging, chart, edge or alert changes. Validate docs with `python3 scripts/workstation-release-docs.py --check .`. Report target, revision, result, first failure and coverage gaps. If a skill caused rework, include the stale step and verified correction.
