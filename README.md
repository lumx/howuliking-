# how u liking?

Share a photo with friends and ask them to rate an experience from 0 to 5. [Product](PRODUCT_BRIEF.md) · [Architecture](ARCHITECTURE_REVIEW.md) · [Documentation](docs/README.md)

## Run locally

The Linux workstation hosts the development backend and monitoring. Work directly in its checkout. From other machines, use existing connections. The owner handles pushes, deployments and maintenance. Agents need an explicit request for SSH or tunnels.

### Workstation setup

Use Docker Compose, Java 25, Node.js 22.13+ and [the pinned pnpm version](package.json). On Linux the launcher selects Docker’s local `default` context. Keep project names, volumes, credentials and [ports](docs/configuration.md#local-topology-build-pins-and-release-boundaries) separate from the persistent beta and other tests.

```sh
export COMPOSE_PROJECT_NAME=howuliking-local
export LOCAL_AUTH_KEY_DIR="$PWD/.data/$COMPOSE_PROJECT_NAME/auth"
export OBS_SECRETS_DIR="$PWD/.data/$COMPOSE_PROJECT_NAME/observability"
./scripts/dev up
./scripts/dev status
```

Reuse the same shell or ignored root `.env`. Use `./scripts/dev logs` for errors and `./scripts/dev down` to stop this stack. [API debugging](docs/development.md#debug-the-api-on-the-workstation) · [Graphs, logs and traces](docs/development.md#local-observability)

### Connect a local client

Use Android Studio, the Android SDK and ADB on any supported host. Use Xcode for the iOS Simulator on Mac. Copy [the mobile example](apps/mobile/.env.example) to `apps/mobile/.env` if needed.

Every mobile profile, including Local, uses the Linux workstation over the internet through Cloudflare. The [workstation profile](apps/mobile/eas.json) supplies both HTTPS origins. Metro can run on the client host. No LAN, port forwarding or local backend is needed for routine mobile work.

```sh
pnpm install --frozen-lockfile
./scripts/dev api:generate client
```

Boot one device and run the matching commands.

| Platform | Check | Launch |
| --- | --- | --- |
| Android | `./scripts/dev mobile:doctor android` | `./scripts/dev android local` |
| iOS on Mac | `./scripts/dev mobile:doctor ios` | `./scripts/dev ios local` |

Use an approved workstation account. A connection failure never switches backends.

For **backend changes that have not reached the workstation**, prefix each command with `MOBILE_BACKEND=local`, for example `MOBILE_BACKEND=local ./scripts/dev ios local`. Only the Local app supports this exception. Use an isolated stack already reachable on loopback ports 8080 (API), 4433 (Kratos) and 9090 (uploads). Use synthetic accounts and Mailpit only there. Restart Metro without the prefix or rebuild a bundled client to return to Cloudflare. [Demo and signed walkthroughs](docs/development.md#review-the-local-app)

## Verify

Run source checks in the checkout containing the change. Use the Linux workstation for container tests.

| Change | Command |
| --- | --- |
| Mobile logic or rendered UI | `pnpm --filter @howuliking/mobile test:node` or `pnpm --filter @howuliking/mobile test:ui` |
| Full mobile suite | `./scripts/dev mobile:verify` |
| API or notification sender | `./scripts/dev backend:verify -pl backend -am` or replace `backend` after `-pl` with `notification-service` |
| Privacy worker | `backend/mvnw -pl privacy-worker -am package` and `./scripts/dev backend:verify -pl backend -am -Dtest=DataExportFlowTest,AccountLifecycleApiTest` |
| Moderation desk | `./scripts/dev moderation:verify` |
| Shared contract or multiple services | `./scripts/dev check` |
| Documentation | `python3 scripts/workstation-release-docs.py --check .` |
| Release tooling, Helm, edge or alerts | `./scripts/dev release:check` with Helm, PyYAML 6.0.3 and Docker |

[Native journeys](docs/development.md#native-journeys) · [Mobile state and recovery](ARCHITECTURE_REVIEW.md#mobile-state-and-recovery) · [Test fixtures](docs/development.md#test-fixtures) · [Contract generation](docs/development.md#api-contract-and-code-generation) · [Signed smoke](docs/development.md#signed-local-smoke)

## GitHub Actions

[Checks](.github/workflows/checks.yml) runs on pull requests, pushes to `main`, manual dispatch and a weekly schedule. The `verify` gate requires backend, mobile, release and security checks. Security scans Git history with redaction, audits pnpm and checks packaged Java dependencies and all four moderation and OCR wheel locks for high and critical advisories. [Review the actual image bundles](docs/runbooks/releases.md#release-image-review) separately. Only manual runs require the Android debug APK and iOS Simulator builds and scan their Gradle and CocoaPods dependencies. To run both, select **Actions → Checks → Run workflow** on GitHub.

[Local auth smoke](.github/workflows/auth-smoke.yml) runs on demand and on pull requests changing that workflow. It uses disposable services. The owner handles [release and recovery](docs/runbooks/README.md).
