# Development reference

[Quick start](../README.md#run-locally) · [Verification](../README.md#verify) · [Configuration](configuration.md)

## Native clients

The local iOS profile generates a simulator-only Keychain entitlement. If you have a generated iOS project from an earlier checkout, refresh it with `APP_PROFILE=local pnpm --filter @howuliking/mobile exec expo prebuild --platform ios` before rebuilding the simulator app.

Use `./scripts/dev mobile:relaunch {ios|android} [simulator-id]` to restart the app while keeping its data. On Android, `./scripts/dev android:ports [serial]` forwards the API, Kratos and staged uploads over ADB. Pass the physical USB serial explicitly for the device rehearsal.

For a release-mode check without Metro, run `./scripts/dev ios:release [simulator-udid]` to build and install on a booted iOS simulator. On Android, run `./scripts/dev android:apk`, then `./scripts/dev android:install [serial]`. Set `MOBILE_ANDROID_ABI` to the connected device’s ABI when it differs from the emulator default. The local APK uses the selected ABI and lives in `.dev/mobile/android-local.apk`. Use `--offline` when Gradle dependencies are cached and `--prebuild` when Android native Expo settings change. On Linux, set `MOBILE_ANDROID_CPUSET` to put the local APK build on specific CPUs during a concurrent benchmark. [Workstation capacity checks](archive/workstation-performance.md#android-build-contention--3-december-2026)

## Debug the API on the workstation

Compose runs Flyway against the primary. The API, notification service, moderation worker and privacy workers connect through PgDog. The moderation worker shares the API image. The API and notification service share Redis for push. The [Dockerfile](../Dockerfile) provides the `api-local`, `api`, `notification-service`, `privacy-worker` and `migrate` targets. [Sender architecture](adr/done/0005-push-notification-service.md) · [Privacy worker](runbooks/gdpr-requests.md#gdpr-workers)

Run `./scripts/dev deps:up` on the workstation to stop the containerized API and start its dependencies. Launch `./scripts/dev backend local` in a dedicated terminal. Stop that process before restoring the Compose API with `./scripts/dev up`.

Local builds leave external push delivery off. For a synthetic registration check, the operator sets `RATING_PUSH_ENABLED=true` on the disposable API. Build with `LOCAL_PUSH_FIXTURE=true ./scripts/dev ios:release` or `LOCAL_PUSH_FIXTURE=true ./scripts/dev android:apk --prebuild`. The fixture uses the OS permission dialog and a synthetic token. Omit the fixture flag to check push-unavailable behavior. Notification preferences and the Activity feed still work.

The Compose API writes structured logs to `/app-logs/backend.log` inside the container. A host API defaults to `backend/.data/logs/backend.log`. With `RATING_LOG_FILE_FORMAT=logstash`, the host launcher defaults to `.data/logs/backend.log` under the checkout or the configured `OBS_APP_LOG_DIR`. The operator can filter terminal errors while retaining the rotating file.

```sh
set -o pipefail
./scripts/dev backend local 2>&1 | awk '/(^\[ERROR\]|[[:space:]]ERROR[[:space:]])/ { print; fflush() }'
```

API failures include an `X-Request-ID` header. Controller failures and Spring Security denials include the same ID in the Problem Details body. Hosted application logs use Spring Boot’s structured JSON format.

Build the patched PostgreSQL, S3Mock and Kratos images with the development stack. OpenModerate and GlitchTip have separate image recipes for optional checks. Keep their local tags versioned when changing a recipe. The PostgreSQL and S3Mock integration tests build from the same Dockerfiles. The [image inventory](archive/public-beta-security-review.md#container-image-scan) records the scanned platforms, advisories and verification.

The local backend stores photos in the `howuliking-local` bucket at `http://127.0.0.1:9090` using dummy credentials. S3Mock keeps objects in a named Compose volume across restarts. The backend serves photos through the authenticated media endpoint.

### Local photo moderation

Run `./scripts/dev moderation:up` to start OpenModerate. A running Compose API switches to its private endpoint, and subsequent `./scripts/dev up` calls keep it enabled. Check `curl --fail http://127.0.0.1:8000/health` and wait for `model_loaded` before uploading. The first image build downloads the model. Run `./scripts/dev moderation:down` to restore the local JPEG-only path. Stopping the full stack also resets moderation for the next startup. For host debugging, set `RATING_MODERATION_URL=http://127.0.0.1:8000` and the matching API key before starting the debugger. [OpenModerate server documentation](https://github.com/karammm/openmoderate-image-moderation/blob/v1.1.6/docs/guide/server.md)

## Review the local app

For a UI walkthrough with populated fixtures, open a local development client using `EXPO_PUBLIC_DEMO_MODE=true ./scripts/dev mobile local`. Use a synthetic address and any six-digit code at the demo sign-in, then finish the demo profile. On a fresh demo, vote on **Karaoke warm-up** with three scores including zero to bring the count to three. Reopen your saved ballot from **Profile → Your activity**. **Sunday sing-along** shows a closed ballot whose group averages are private. **Notifications → Throwback playlist** shows a missed voting window. In **My rounds**, open **Friday night duet** for named host ballots and **Open mic rehearsal** for a round with zero votes. Try hiding it and restoring it through **Include hidden**. The app loads the starter fixtures once and keeps demo votes, hidden rounds, templates, groups, preferences, and the demo profile on the device across reloads and sign-ins.

To add a demo round, choose a photo, add questions, pick demo recipients and send from **New round**. The round opens in **My rounds** with its photo, selected deadline, and unique audience count. Demo rounds and edits stay on this device. Use a signed local session to send real invitations and exercise the server. Deleting the demo account or clearing app storage removes its saved data. [Demo settings](configuration.md#mobile-build-settings-and-shipped-policy)

For a signed rehearsal, use the disposable workstation services and launch the app with demo mode disabled. Run the seed command on the workstation. Android needs `adb reverse` for API, authentication, and signed uploads on ports 8080, 4433, and 9090. The local Android scripts set up those mappings. Find the latest sign-in code for each test account in the local mail sink. [Mailpit](http://127.0.0.1:18025)

```sh
node scripts/test-local-auth.mjs --seed-review
```

The command prints local host, voter, and outsider addresses plus links to a round with a saved ballot and a round still open for voting. It leaves the synthetic accounts and rounds available for sign-in and never prints login codes.

1. Sign in as the seeded host or voter using a fresh Mailpit code. Close and reopen each app to check session restore. As the voter, open **Karaoke playlist** in **Profile → Your activity** to see a saved ballot and **Last song of the night** in **Home → To vote** to try voting.
2. As host, open **New round** and check that it shows **Add a question**. Choose a photo, enter a title, and add one question. Try selecting a saved or starter template and check that its questions appear in order. Send the round to the voter. Open its link as the outsider and check that it shows an unavailable screen. The seed command sets up the friendship. To test friend requests, register two new synthetic accounts.
3. As voter, open the new round from **Home → To vote** or the **Notifications** bell, submit scores including a zero, and reopen the saved ballot from **Profile → Your activity**. Check the host's results in **Home → My rounds**. Use **Round options** to report the round and the options beside a friend’s name to report or block that account. Check that blocking revokes access to the shared round.
4. Open **Profile → Settings and privacy → Haptic feedback**. Preview the four patterns and change their intensity. Use a physical phone to judge the vibration. The [mobile design guide](design/README.md#haptic-feedback) describes the control layout, and the [device rehearsal](runbooks/android-push-release-check.md#haptic-feedback-on-a-phone) covers the upload and final-vote checks.
5. Use a disposable account to read the terms during setup, try the public [deletion page](http://127.0.0.1:8080/delete-account), and check **Profile → Settings and privacy → Delete account** with a fresh Mailpit code.

The migration job connects to `postgres:5432`. The API and worker connect to `pgdog:6432`. The workstation can reach the primary on loopback port 5437 and PgDog on 6432. If you change local credentials to include URL-reserved characters, set `RATING_PGDOG_UPSTREAM_URL` with those characters percent-encoded. See [Local observability](#local-observability) for project status and logs. Once the development app is installed, `./scripts/dev mobile local` starts Metro.

## Local observability

Use the tools already available on the workstation or through an existing dashboard connection. First confirm the environment, service and time window. The [invited beta dashboards](runbooks/workstation-observability.md#cloudflare-access) cover the persistent site. The following checks apply to the disposable development project.

| Question | Where to look |
| --- | --- |
| Which services are running? | Run `./scripts/dev status` and `./scripts/dev observability:status full` in the same project. |
| What happened to one API request? | Use `./scripts/dev backend:debug logs "$REQUEST_ID" --project "$COMPOSE_PROJECT_NAME"` for Docker, or [find the request in Loki](runbooks/workstation-observability.md#find-an-event-in-loki). Follow the trace ID in Tempo when sampled. |
| Did latency, errors or resource use change? | In [Grafana](http://127.0.0.1:3000/d/beta-reliability), open **API and infrastructure**. Check [Prometheus targets](http://127.0.0.1:9091/targets) for fresh scrapes before comparing graphs. |
| Is the queue or database involved? | Compare push and Redis graphs over the same interval. Use the [backend helper](../.agents/skills/backend-debug/SKILL.md) for a bounded, read-only migration or upload check on the Docker project’s primary. |

Loopback links refer to the workstation or an existing private connection. Keep queries narrow and share only redacted findings. If telemetry is unavailable, record the missing source. The operator manages service startup and maintenance.

Add Prometheus and Grafana with `./scripts/dev observability:up metrics`. Use `traces` for Alloy, Loki and Tempo, `infra` for infrastructure metrics and test alerts, or `crash` for GlitchTip. The `full` profile starts all four groups. See [ADR 0003](adr/todo/0003-privacy-and-gdpr.md#local-verification-and-operation) for the launcher and crash build variables.

### Notification service monitoring

Run `OBS_REDIS_METRICS=true ./scripts/dev observability:up metrics` to add Redis metrics. The launcher provisions a shared credential for the API, worker and Prometheus. The optional infra and trace targets follow the groups you start and stop. To send traces from both applications, run `./scripts/dev observability:up traces`, then `RATING_TRACING_EXPORT=true ./scripts/dev up`. The host-debug launcher switches the API scrape to `host.containers.internal:8080`. Set `RATING_LOG_FILE_FORMAT=logstash` for the host process to send structured logs to Alloy.

Open **Public beta → Push notification delivery** in Grafana. The dashboard shows local P96, the exact proportion within 500 ms, provider wait, queue age, outcomes and sender resources. Use the internal worker paths `/actuator/health/liveness` and `/actuator/health/readiness` for probes. Metrics require the same bearer token as the API scrape. Compose keeps port 8081 on its private network. [Local dashboard](http://localhost:3000/d/push-delivery) · [Troubleshooting and trace lookup](adr/done/0005-push-notification-service.md#operating-the-sender)

Open **Redis health and capacity** to see whether Prometheus can reach the exporter, whether the exporter can reach Redis, and how much memory, CPU and network the shared instance uses. For a push incident, follow the dashboard link to **Push notification delivery** and compare hint and poll wake-ups, device claims and queue age over the same time range. The Redis exporter is optional, private, and scraped every 30 seconds. Keep `OBS_REDIS_METRICS=true` on subsequent metrics launches while monitoring Redis. [Local Redis dashboard](http://localhost:3000/d/redis-health)

For local Compose runs without a sender, leave `NOTIFICATION_METRICS_TARGETS` empty. For a Helm release, check the installed replica counts and discovered targets in the selected namespace. For a multi-replica local rehearsal, configure one stable host and port per process, comma-separated. Rerun the metrics launcher after changing explicit targets. Hosted workers can set `RATING_LOG_FILE` to a stable per-replica path on the volume Alloy tails. Local Compose uses the container hostname to avoid concurrent writes to one file. Retire logs from decommissioned replicas according to the deployment’s retention policy.

## Test fixtures

- For API changes, extend the feature suite and reuse the PostgreSQL configuration and MockMvc helpers. Use the photo fixture for cases that need signed transfers or approved media. Use the worker queue fixture for migration and delivery scenarios. [API fixture](../backend/src/test/java/app/howuliking/ApiMvcFixture.java) · [Photo and round fixture](../backend/src/test/java/app/howuliking/AppFlowFixture.java) · [Worker fixture](../notification-service/src/test/java/app/howuliking/notifications/PushQueueFixture.java)
- For mobile changes, prefer rendered tests that exercise the route, provider or accessible control. Reuse the Jest native setup, provider mount and in-memory storage where they fit. Use the scripted fetch helper to drive the generated API client with explicit responses. [Jest setup](../apps/mobile/jest.config.cjs) · [Mobile fixtures](../apps/mobile/test)
- Keep shared wire examples in the round API fixture. The Java suite checks what Spring emits and the mobile suite checks what the generated client reads from the same examples. Cover input variants in a focused table and use native smoke for the end-to-end handoff. [Shared examples](../scripts/fixtures/round-api.json) · [API checks](../backend/src/test/java/app/howuliking/RoundBallotApiTest.java) · [Client checks](../apps/mobile/test/round-api.ui.test.ts)

Run `./scripts/dev moderation:verify` to exercise the desktop review desk with synthetic data. The command uses Python 3, Tk and Pillow, plus Xvfb and xauth on headless Linux. The full project check includes this suite. [Moderation console](../apps/moderation/README.md)

## API contract and code generation

Edit [the OpenAPI contract](../backend/openapi/openapi.yaml) first when changing a mobile endpoint. Run `./scripts/dev api:generate` to regenerate the Spring interfaces and DTOs and the TypeScript Fetch client. Use `api:generate java` or `api:generate client` when you only need one output. Generation uses the pinned Maven plugin and clears its output folders so removed operations and models disappear. It runs with the JDK and Maven dependencies available. Maven regenerates Java during the backend build, and the signed APK and EAS build regenerate the mobile client during their build. The generated outputs are ignored by Git.

- Define API enum values once under `components.schemas` and reference the named type from query parameters and DTOs. Import the generated types in controllers and mobile. Keep UI labels, display order and preferences beside the controls. Preserve shipped wire values. Discover uses `x-enum-varnames` so Spring's query binding accepts the existing lowercase values.
- Reuse parameter, response and header components when their constraints agree. A paginated response has typed `items` and a continuation cursor. Pass the cursor unchanged with the same filters and sort. Keep each endpoint's cursor limit and end-of-list behavior compatible with installed apps.
- For future changes, reuse the template visibility enum across inputs and the problem response shape for new documented errors. Check whether each idempotency key is required and which limits apply before sharing its parameter definition. Keep signed uploads, session refresh and authorization in the existing transport and service layers.

Run `./scripts/dev check` after contract changes. For an enum or parameter migration, verify the existing wire values and the server's rejection of unsupported values through Spring MVC. Flyway migrations live under `db-migrations/src/main/resources/db/migration`.

## Signed local smoke

On the workstation with disposable Kratos, Mailpit, Spring and self-registration enabled, run `node scripts/test-local-auth.mjs`. It uses synthetic accounts to exercise real email codes, signed tokens, protected images, upload retries, email changes, revocation, and deletion. [Local stack setup](../README.md#run-locally)

In GitHub Actions, dispatch [Local auth smoke](../.github/workflows/auth-smoke.yml) with `capacity=true` to run a one-minute mixed workload at 25% of the [reference load](../config/benchmarks/adr-0004.json) as soon as the disposable stack starts. For comparison, dispatch again with both `capacity=true` and `warmup=true`. This adds 30 seconds of lighter traffic with separate accounts on the same stack. Both phases report their own results and must pass. The signed flows run even if a capacity check fails.

When the smoke uploads photos, give the runner at least 25 minutes. The signed PUT window and staging grace alone take about 20 minutes, followed by the worker sweep and final assertions. The API denies the deleted account immediately.

Use a distinct Compose project, identity volume and key directory for an isolated rehearsal. If its loopback ports differ from the defaults, point the script at them with `LOCAL_AUTH_CHECK_API_PORT`, `LOCAL_AUTH_CHECK_AUTH_PORT`, `LOCAL_AUTH_CHECK_ADMIN_PORT` and `LOCAL_AUTH_CHECK_MAIL_PORT`. Point the Local app at the same stack.

For the native smoke, install a release-mode Local build on a dedicated, unlocked Android Emulator or iOS Simulator. Start with the app signed out and Maestro on PATH. Use `./scripts/dev android:ports [serial]` for the Android forwards. Run from the device host’s repository root. The test runner also needs access to the disposable Kratos admin listener for fixture cleanup. Verify that private access before running the harness on another host. The app itself only needs the [client ports](../README.md#connect-a-local-client).

```sh
MAESTRO_DEVICE=emulator-5554 node scripts/test-local-auth.mjs --mobile-smoke
```

On macOS, substitute the booted iOS Simulator UUID. The script seeds a private invitation, reads the sign-in code from Mailpit, and checks the saved zero immediately and after relaunch. It also checks the host summary and completion activity, then accepts a request and removes the friendship through the signed API while the corresponding native directories stay open. It verifies recipient eligibility at each stage. Leave teardown of the workstation stack to the operator. Qualify handset push delivery using the signed release procedure. [Mobile verification evidence](adr/done/mobile-rehearsal-evidence.md#test-harness-verification--8-december-2026) · [Handset checks](runbooks/android-push-release-check.md#private-beta-release)

## RAM-backed builds on Fedora

On Linux the build scripts use `~/.local/bin/ram-build` when available. Run one heavy build at a time and keep it outside capacity measurements. For JavaScript-only work, reuse the development client. GitHub Actions uses its own runners.
