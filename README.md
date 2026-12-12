# how u liking?

A private game for friends on iPhone and Android. Share a photo from a moment you hosted, ask friends to rate it from 0 to 5, and watch scores update as they vote.

## Run locally

The Linux workstation hosts the development backend and monitoring. Work directly in its checkout when there. From other machines, use existing connections. Agents may only use SSH or tunnels on explicit request. The owner handles pushes, deployments and maintenance.

For mobile work, go to [Connect a Local client](#connect-a-local-client). For logs and graphs, see [workstation diagnostics](docs/development.md#local-observability).

### Workstation setup

Use Docker Compose, Java 25, Node.js 22.13 or newer and the pnpm version in [package.json](package.json). On Linux the launcher selects Docker’s local `default` context. Keep the disposable project separate from the persistent beta. Use a unique name, key directory and volumes. Check [loopback ports](docs/configuration.md#local-topology-build-pins-and-release-boundaries) before starting a second stack.

```sh
export COMPOSE_PROJECT_NAME=howuliking-local
export LOCAL_AUTH_KEY_DIR="$PWD/.data/$COMPOSE_PROJECT_NAME/auth"
export OBS_SECRETS_DIR="$PWD/.data/$COMPOSE_PROJECT_NAME/observability"
./scripts/dev up
./scripts/dev status
```

Keep these settings in the same shell or the checkout’s ignored `.env`. Use `./scripts/dev logs` for errors and `./scripts/dev down` to stop the stack. For an explicitly requested Podman project, set `CONTAINER_ENGINE=podman`. The [backend debug helper](.agents/skills/backend-debug/SKILL.md) targets Docker.

### Connect a Local client

Use Android Studio, the Android SDK and `adb` on any Android test host. Use Xcode and the iOS Simulator on the Mac. On the client host, copy [the mobile environment example](apps/mobile/.env.example) to `apps/mobile/.env` if needed. Install dependencies with `pnpm install --frozen-lockfile` and generate the ignored client with `./scripts/dev api:generate client` in that checkout.

For clients on another host, verify the existing private connection to the workstation. The Local client expects Spring on loopback 8080, Kratos ingress on 4433 and signed S3Mock uploads on 9090. Mailpit uses 18025. Android’s ADB reverse mappings end at the Android host, so that host must already reach the workstation services on those ports. Keep the database and Kratos admin listener private. If a port is unavailable, report the missing connection to the operator.

Boot the selected emulator or simulator, run `./scripts/dev mobile:doctor android` or `./scripts/dev mobile:doctor ios`, then build the matching app. The Android command sets up the ADB reverse mappings.

```sh
# Android on any supported host
./scripts/dev android local
# iOS on the Mac
./scripts/dev ios local
```

Sign in with a synthetic account and read the code in the [development Mailpit inbox](http://127.0.0.1:18025). Local Nginx adds `Cache-Control: no-store` to Kratos responses. Spring uses the private Kratos admin listener on 4434 for account cleanup. Compose prepares an owner-only signing key in a dedicated volume, and Spring reads the exported public verification document.

## Documentation

| Task | Start here |
| --- | --- |
| Run a client, debug a request or read metrics | [Development](docs/development.md) · [Configuration](docs/configuration.md) |
| Understand the app | [Product](PRODUCT_BRIEF.md) · [Design](docs/design/README.md) · [Architecture](ARCHITECTURE_REVIEW.md) |
| Change an API or test a flow | [Contract generation](docs/development.md#api-contract-and-code-generation) · [Signed smoke](docs/development.md#signed-local-smoke) · [Media](docs/media.md) |
| Operate or release the beta | [Operator guides](docs/runbooks/README.md) · [Releases and recovery](docs/runbooks/releases.md) |
| Find decisions, studies or past results | [Documentation index](docs/README.md) |

## GitHub Actions

Checks runs on pull requests, pushes to `main`, and manual dispatch. The `verify` gate requires backend, mobile, and workstation release validation. Changes to native modules, Expo configuration, assets, mobile dependencies, or the Checks workflow also require an Android debug APK and an iOS Simulator build. Manual Checks runs exercise both platforms. A new commit cancels older checks for the same pull request.

Run **Local auth smoke** from the Actions tab to exercise the signed local flows against a disposable Compose stack. Pull requests that edit the smoke workflow also run it. Dependabot checks the pinned GitHub Actions weekly and groups updates into one pull request. Build and deploy release candidates using the [workstation runbook](docs/runbooks/README.md).

## Verify

| Scope | Command | What it exercises |
| --- | --- | --- |
| App and services | `./scripts/dev check` | Generated API client, Java API and worker tests, UI icon assets, mobile types, lint, and both mobile suites |
| Mobile checks | `./scripts/dev mobile:verify` | Generated API client, UI icon assets, types, lint, and both mobile suites |
| API or worker | `./scripts/dev backend:verify -pl backend -am` or `./scripts/dev backend:verify -pl notification-service -am` | Spring integration with disposable dependencies. Add `-Dtest=RoundBallotApiTest` to the API command to target the ballot suite. |
| GDPR worker | `backend/mvnw -pl privacy-worker -am package` and `./scripts/dev backend:verify -pl backend -am -Dtest=DataExportFlowTest,AccountLifecycleApiTest` | Standalone worker packaging, durable queue recovery, bounded archive cleanup, and deletion receipts. |
| Pure mobile logic | `pnpm --filter @howuliking/mobile test:node` | Logic and tooling that run without Expo |
| Expo behavior | `pnpm --filter @howuliking/mobile test:ui` | Rendered routes, components, providers, and native boundaries. Add a test path to focus the run or `--coverage` for a report in `apps/mobile/coverage/`. |
| Moderation desktop | `python3 -m unittest discover -s apps/moderation -p 'test_*.py'` | Tk rule editing and report triage. On headless Linux, run through `xvfb-run -a`. |
| Workstation release | `./scripts/dev release:check` | Helm fixtures, the packaged chart, HTTPS probes, and alert rules |

Spring tests use Testcontainers for PostgreSQL and S3Mock. Use the workstation Docker engine for integration checks. For an explicitly requested Mac backend, the launcher respects `DOCKER_HOST` and discovers the Podman socket when `/var/run/docker.sock` is absent. The release checks require Helm, PyYAML 6.0.3, and Docker or `CONTAINER_ENGINE=podman`. CI pins the Helm version and sets `WORKSTATION_REQUIRE_ANDROID_TOOLS=1` to require the Android signature tooling. [CI checks](.github/workflows/checks.yml)
