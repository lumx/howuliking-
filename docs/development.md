# Development reference

[Quick start](../README.md#run-locally) · [Verification](../README.md#verify) · [Configuration](configuration.md)

## Fast feedback

Run the closest check from the checkout root. Fix the first failure and rerun it before expanding coverage. Run independent checks concurrently only when they use separate outputs, devices, fixtures and build locks. Collect every result.

### Select checks from edits

Preview with `./scripts/dev fast changed --plan`. Without paths, Git supplies tracked changes against HEAD and untracked, non-ignored files. In a shared or busy checkout, pass only the repository-relative files you edited. For example, run `./scripts/dev fast changed scripts/dev docs/development.md`. A plan runs no tests. The execution stops at the first failure.

Selection uses filename matches, explicit presets and broader fallbacks. Mobile logic and UI files match tests by stem. Java classes match by name and selected related tests. Shared migrations exercise both database histories. Rewrite-only migrations and grants run `RewriteDatabaseTest`. Changes to operator scripts get syntax checks only where supported. The selector never runs those scripts. Review the listed gates separately, even on a passing smoke check. An empty selection or unmapped path produces exit 2 on execution, unless an earlier test failed. Use the preview to see which paths need manual review.

### Agent results and timing

Use `./scripts/dev fast --json unit` or `./scripts/dev quiet --json mobile:verify` to capture one JSON result. Read `exit`, `elapsed_ms` and any `errors`. A changed-file run includes the individual checks and outstanding gates. No raw log is stored by the wrapper.

For comparable timings, run `./scripts/dev fast --json --repeat 3 --budget-ms 5000 unit`. Choose a budget from a local baseline on the same host. Between one and ten sequential runs are supported. Any test failure stops the sample immediately and keeps its exit status. A passing set over budget returns 3 and includes `budget_ms`. Use the reported median and individual samples to distinguish warm runs from recompilation. No timing data is written to the checkout.

### Full backend profile

Run `./scripts/dev quiet --json backend:verify` to time the full Maven reactor. The result includes current Surefire counts, the eight slowest classes and an `inventory_sha256` fingerprint of module, class and case names. Compare the fingerprint, failures and skips across runs. Class times can overlap. Use `elapsed_ms` for wall time. The fingerprint verifies which tests ran, not line or branch coverage.

On the Linux workstation the bounded RAM build uses local Docker, BuildKit, tier 1 compilation and three Surefire JVMs for the backend by default. Each fork keeps its own Spring context cache and PostgreSQL seeds. Each eligible context receives a separate database. Tests using raw container connections, server-wide session checks, grants, recovery and migration history keep dedicated servers. The notification module can run alongside the backend. Push and pull request checks use two backend forks, tier 1 compilation and isolated database clones. Weekly and manual checks keep the standard JVM and fresh database settings. Explicit local Maven selections also keep the standard settings.

- Compare a single backend fork with `BACKEND_TEST_FORKS=1 ./scripts/dev quiet --json backend:verify`. The workstation accepts one to three forks.
- Use `FAST_FRESH_DB=1` to isolate a suspected cloning problem. For standard storage, JVM compilation and fork settings use `BACKEND_VERIFY_MODE=reference ./scripts/dev quiet --json backend:verify`.
- The full gate still runs all benchmark assertions and full-size fixtures. For comparable query timings run the benchmark classes separately without competing tests or builds. Use `./scripts/dev backend:verify -pl backend -am -Dtest=DatabaseUpgradeTest,DiscoveryAndFeedPlanTest,PeopleDirectoryPlanTest,RewriteFootprintTest,RewriteTemplateBenchmarkTest,RewriteVotingBenchmarkTest` and inspect the local Surefire reports.

### Repeated Java edits

For several edits to one pure Java source and its test, run `./scripts/dev fast loop SubmitBallotTest` on Linux. Other same-name pairs are `RoundMapperTest`, `NemotronPolicyTest`, `RequestBodyLimitTest`, `PreparedJpegTest`, `RoundThumbnailTest` and `SummaryPollerTest`. Use `RoundAudienceSelectionTest` for `Audience.java` and `MediaUploadsFingerprintTest` for `MediaUploads.java`. Keep stdin open. After the initial Maven pass, send `run` or Enter after each edit. Send `quit` or close stdin to exit with the last result. With `--json`, each iteration emits one JSON line.

For repeated Spring JDBC edits use `./scripts/dev fast loop AccountActionBudgetTest` or `./scripts/dev fast loop GdprSupportCasesTest`. Both require the Linux workstation’s default Docker socket and Testcontainers cleanup. Each session starts with Maven, then keeps a test-managed PostgreSQL server and migrated seed until exit. Every rerun recompiles the selected service and test, starts a new Spring context with a clean clone and closes the context after the tests. The next rerun drops the previous clone. Send `quit` or close stdin when done. For one-off work and final verification of both services use `./scripts/dev fast db`.

The loop requires a passing Maven baseline, JDK 25 and the matching JUnit launcher in the Maven cache. It reuses the compiler and libraries, recompiles the selected pair into fresh temporary output and reloads application classes on each run. Other source, POM or compiled dependency changes require a restart. The worker restores system properties, default locale and time zone. Skipped or aborted tests fail the iteration, and a live thread retaining the test loader stops the session. Keep other Spring and container tests, annotation processors, global state and cross-module work on Maven. Finish with `./scripts/dev fast backend SubmitBallotTest` using the relevant class, then complete applicable gates.

### Presets

| Command | Scope |
| --- | --- |
| `./scripts/dev fast runner` | Offline selector, JSON, timing and log checks |
| `./scripts/dev fast unit` | Ballots, round mapping, audience selection and backend dependency boundaries |
| `./scripts/dev fast db` | Account budgets, concurrent writes and GDPR support in one Spring JDBC context |
| `./scripts/dev fast integration` | Both JDBC suites and standard upgrade history on a separate fresh database |
| `./scripts/dev fast rewrite` | Fresh `howuliking_v2` schema, grants and lifecycle, plus current routes and API behavior on the standard profile |
| `./scripts/dev fast backend SubmitBallotTest BackendBoundariesTest` | One Maven invocation for selected classes. Append `#methodName` to narrow a class |
| `./scripts/dev fast node` | All mobile logic. Append a path such as `test/round-access.test.mjs` |
| `./scripts/dev fast ui test/responsive-layout.ui.test.js` | Selected Jest files relative to `apps/mobile` |
| `./scripts/dev fast layout` | Responsive layout and demo sessions |
| `./scripts/dev fast contract` | Round client wire examples |
| `./scripts/dev fast ios` or `./scripts/dev fast android` | Mocked platform behavior |
| `./scripts/dev fast ios-simulator "$SIMULATOR_UDID"` | Relaunch the installed Local app on Mac |
| `./scripts/dev fast types` or `./scripts/dev fast lint` | Mobile TypeScript or Expo lint |
| `./scripts/dev fast desk` or `./scripts/dev fast docs` | Desktop unit tests or guide validation |

For [full verification](../README.md#verify) use `./scripts/dev quiet check`, `./scripts/dev quiet mobile:verify` or the matching command from `./scripts/dev quiet --help`. The presets cover selected behavior. They do not replace required gates.

Both modes print one status line and up to eight distinct diagnostics on failure. They preserve the command result and discard raw output. If a diagnostic is missing, narrow the selector or inspect the underlying test report locally. Keep raw reports out of chat. For an existing Compose project, use `./scripts/dev errors` for error metadata or `./scripts/dev logs` to follow errors. Correlate by [request ID](#local-observability).

Focused backend checks report passed, failed and skipped counts from class summaries. Repeated runs show the last sample’s counts. Specify each backend class once. Missing or fully skipped selectors fail even in a passing batch. Surefire stops scheduling after the first failure and Jest bails after a failed suite. Rerun after fixing the failure to cover skipped work.

When the Linux RAM build lock is busy, one additional focused backend check per checkout can run offline in a private source copy with a 4 GiB memory cap and two CPUs of quota. It needs 12 GiB available at admission. Look for `private_build` in JSON. Exit 75 means capacity is still busy. The runner removes the private build after the check. A Java loop discards the build as soon as it has copied its dependencies. Full gates retain the workstation lock.

Tests that share one Spring context use the same database without cloning. Eligible local batches with multiple contexts share one test-managed PostgreSQL server per Maven test fork. Each new Spring context gets a clean database cloned from the appropriate migrated seed. Standard and rewrite histories stay separate. Raw container clients, migration tests and unknown batches retain fresh servers. Compare with `FAST_FRESH_DB=1 ./scripts/dev fast rewrite` or run `./scripts/dev fast backend PostgresTemplatesTest` to check clone isolation. The fork removes the server and its databases on exit.

The backend shortcut runs Maven through the test phase with reactor dependencies. For short runs it defaults to HotSpot tier 1 compilation when `JDK_JAVA_OPTIONS` is unset. Use normal verification for performance and concurrency validation. Name each Java file after a type it declares, including files with several package-private records. Maven expects a matching class file and can otherwise recompile the entire module on every invocation.

Use a full JDK 25. When the POMs are older than the generation record, the generator can reuse Java sources if the spec digest matches. After generator changes or suspected stale output, regenerate with `./scripts/dev api:generate java`. Keep full verification for packaging and contract checks.

For repeated mobile edits, keep a compatible Local client and Metro running during the session. For an active watch session use `cd apps/mobile` and `node --watch --experimental-strip-types --test test/round-access.test.mjs`. Stop the watcher when done. On Mac, use Fast Refresh for JS edits and relaunch only for startup or session checks. The Simulator timer ends when the launch command returns. Check the visible screen separately. For native changes time the [Local build](../.agents/skills/mobile-build/SKILL.md) separately from relaunch. Report host, revision, test count, failures and wall time. Compare repeated runs with the same inputs and distinguish initial builds from warm runs.

## Test environments and cleanup

Start with the [smallest check](../README.md#verify) in the changed checkout. Mobile source tests and desktop unit tests need no backend. Run `backend:verify` and `check` directly on the Linux workstation. Integration tests use Testcontainers for dependencies such as Postgres and Redis. Let the runner manage them and check for leftovers by test session after it exits. No Compose startup is needed for these checks.

For diagnostics, inspect the existing target read-only. For signed smoke, API writes or interactive moderation, reuse a running development project only after verifying the engine, project, revision, ports, synthetic data and disabled external delivery. Tests can migrate schemas, revoke sessions, delete accounts and write media. Keep them off persistent beta. Track the fixtures and sessions you create and remove them through supported flows on every exit. Preserve existing accounts and sessions. If the check needs a clean database or leaves state you cannot undo, use a fresh project.

If no suitable project is available, finish independent checks and offer to report the remaining gap or run a temporary stack with teardown. Ask before starting it unless already requested. Never restart, rebuild or tear down a borrowed stack to make a test fit.

For every skill, track temporary files and processes from the start, even when no containers are involved. Use a private scratch directory for sensitive artifacts. On success, failure or interruption, remove only what this run created for temporary use, verify removal and report leftovers or checks you could not complete. Preserve requested deliverables, existing files, running services and shared caches.

### Temporary Compose runs

1. Before startup, record the local engine, unused unique project name, Compose files, profiles, image tags and IDs, ports and paths. Check the effective configuration privately, including root `.env` overrides loaded by `scripts/dev`. The [setup example](../README.md#workstation-setup) uses fixed ports and shared image tags. Resolve conflicts with a run-specific override used throughout or stop and report the conflict. The launcher pins `-f compose.yaml`, so verify any extra file is explicitly included in every Compose invocation. A project name alone cannot isolate them.
2. Use a fresh private directory for `LOCAL_AUTH_KEY_DIR`, `OBS_SECRETS_DIR`, `OBS_TEXTFILE_DIR`, `OBS_APP_LOG_DIR` and scratch files, with separate subdirectories. Verify `LOCAL_IDENTITY_VOLUME` and every other volume resolve to unused, project-owned names. Check database and storage destinations. Install an exit trap before startup covering partial startup, test failure and interruption. Record actual container and mount IDs before teardown. Preserve the test exit status and report cleanup failures separately.
3. Recheck ownership and configuration before teardown. For a confirmed run-only Docker project, use the same environment, files and profiles as startup. For example, with only the base file and moderation profile, run `docker --context default compose -p "${run_project:?}" -f compose.yaml --profile moderation down --volumes --remove-orphans`. Include any overrides and observability files used. If ownership changed or is uncertain, leave those resources and report them.
4. Check stopped and running containers, networks and volumes with `docker --context default` and each of `ps -a`, `network ls` and `volume ls` filtered by `--filter "label=com.docker.compose.project=${run_project:?}"`. Check recorded volume names and anonymous mount IDs too. Remove only newly created, unshared test image tags after matching their IDs and checking consumers. Never prune the engine, shared caches or dependency stores.
5. Stop run-only processes and remove run-only keys, logs, downloads, captures and build artifacts after collecting redacted results. Preserve requested outputs, baselines and pre-existing files. Verify paths and Docker resources are gone. Report any retained resources, incomplete checks or failed cleanup with the test result.

## Native clients

Start with [client setup](../README.md#connect-a-local-client). For JavaScript changes, reuse the development client with `./scripts/dev mobile local`.

| Need | Command |
| --- | --- |
| Relaunch with saved data | `./scripts/dev mobile:relaunch PLATFORM [device-id]` |
| Refresh Android forwards | `./scripts/dev android:ports [serial]` |
| Local APK without Metro | `./scripts/dev android:apk` then `./scripts/dev android:install [serial]`. Use `--prebuild` after native changes, `--offline` with cached dependencies and `MOBILE_ANDROID_ABI` to match the device. |
| iOS Simulator without Metro | `./scripts/dev ios:release [simulator-udid]` on Mac. For stale Keychain entitlements, refresh with `APP_PROFILE=local pnpm --filter @howuliking/mobile exec expo prebuild --platform ios` first. |

## Debug the API on the workstation

Use the [disposable stack](../README.md#workstation-setup). Flyway connects to the direct primary. Services use PgDog. Percent-encode reserved characters in credentials when setting `RATING_PGDOG_UPSTREAM_URL`. [Ports](configuration.md#local-topology-build-pins-and-release-boundaries) · [Image targets](../Dockerfile)

Run `./scripts/dev deps:up` on the workstation to stop the containerized API and start its dependencies. Launch `./scripts/dev backend local` in a dedicated terminal. Stop that process before restoring the Compose API with `./scripts/dev up`.

Local builds leave external push delivery off. For a synthetic registration check, the operator sets `RATING_PUSH_ENABLED=true` on the disposable API. Build with `LOCAL_PUSH_FIXTURE=true ./scripts/dev ios:release` or `LOCAL_PUSH_FIXTURE=true ./scripts/dev android:apk --prebuild`. The fixture uses the OS permission dialog and a synthetic token. Omit the fixture flag to check push-unavailable behavior. Notification preferences and the Activity feed still work.

The Compose API writes structured logs to `/app-logs/backend.log` inside the container. A host API defaults to `backend/.data/logs/backend.log`. With `RATING_LOG_FILE_FORMAT=logstash`, the host launcher defaults to `.data/logs/backend.log` under the checkout or the configured `OBS_APP_LOG_DIR`. The operator can filter terminal errors while retaining the rotating file.

```sh
set -o pipefail
./scripts/dev backend local 2>&1 | awk '/(^\[ERROR\]|[[:space:]]ERROR[[:space:]])/ { print; fflush() }'
```

API failures include an `X-Request-ID` header. Controller failures and Spring Security denials include the same ID in the Problem Details body. Hosted application logs use Spring Boot’s structured JSON format.

Integration tests share the PostgreSQL and S3Mock image recipes with Compose. Keep image tags versioned. S3Mock retains synthetic objects in its named volume across restarts. [Image inventory](archive/public-beta-security-review.md#container-image-scan)

### Local photo moderation

Refresh OpenModerate and PP-OCR wheel pins with `python3 scripts/lock-moderation.py` using Python 3.11+ and uv. Review all four lock diffs and run `python3 scripts/ci/scan-python-locks.py trivy` with an up-to-date database. CPU locks include Linux amd64 and arm64 wheels. GPU locks target Linux amd64 with `TORCH_WHEEL=cu132` or `OCR_DEVICE=cuda`. Rebuild on the Linux workstation and verify model health and synthetic inference for each selected device.

Run `./scripts/dev moderation:up` to start OpenModerate. A running Compose API switches to its private endpoint, and subsequent `./scripts/dev up` calls keep it enabled. Check `curl --fail http://127.0.0.1:8000/health` and wait for `model_loaded` before uploading. The first image build downloads the model. Run `./scripts/dev moderation:down` to restore the local JPEG-only path. Stopping the full stack also resets moderation for the next startup. For host debugging, set `RATING_MODERATION_URL=http://127.0.0.1:8000` and the matching API key before starting the debugger. [OpenModerate server documentation](https://github.com/karammm/openmoderate-image-moderation/blob/v1.1.6/docs/guide/server.md)

## Review the local app

Use shared Expo Router controls, 16-point gutters, 48-unit targets and visible focus. Accent primary actions and keep secondary actions neutral. Compare populated screens and adjacent routes with the [gallery](design/screen-gallery.html) in both appearances at standard text size. Share screenshots early. Update mocks and guidance with intentional changes. Preserve accessibility. Run dedicated large-text, VoiceOver and TalkBack checks only on request.

**UI smoke.** Start `EXPO_PUBLIC_DEMO_MODE=true ./scripts/dev mobile local`. Enter a synthetic email and any six-digit code. Demo edits persist on the device until demo account deletion or storage reset. Try **Karaoke warm-up** for the third ballot, **Sunday sing-along** for hidden averages, **Throwback playlist** for missed voting and **Open mic rehearsal** for hiding an unrated round.

**Templates.** A fresh demo library starts empty. Create a template, search for a word in its second question and reopen the saved preview. Older demo snapshots drop the five sample starters and retain personal templates. Use the [signed directory checks](runbooks/template-directory.md#verification-and-rollout) for sharing, ratings and online copies.

**Signed review.** Disable demo mode. Run `node scripts/test-local-auth.mjs --seed-review` on the isolated workstation backend. Search [Mailpit](http://127.0.0.1:18025) for the printed suffix to find the synthetic host, voter, outsider and deletion accounts. Sign in with fresh codes. Use only the deletion account for erasure, then confirm the other three accounts can still exercise the original round links.

1. Reopen the app to check session restore. As voter, find the saved **Karaoke playlist** ballot in Profile and **Last song of the night** under To vote.
2. As host, send a photo with ordered template questions. Disconnect during upload, reconnect and check that only one round appears. Repeat with a failed photo read and an open friends list. Verify recovery without reopening the screen and confirm that denied content stays hidden. Check signed invitation return and denied outsider access.
3. Vote with a zero. Recover a lost reply, reopen the saved ballot and verify named host results. Report or block the sender and verify access loss after blocking.
4. For account changes, check [deletion](http://127.0.0.1:8080/delete-account) with a fresh code on a disposable account. Verify actual [haptics](runbooks/android-push-release-check.md#haptic-feedback-on-a-phone) on a handset during release qualification.

## Local observability

Use available `read-logs`, `read-db` and `read-redis` skills on the workstation or existing dashboards. Confirm project, engine, service and time. The following checks apply to disposable Compose. Use [invited dashboards](runbooks/workstation-observability.md#cloudflare-access) for the persistent site.

| Question | Where to look |
| --- | --- |
| Which services are running? | Run `./scripts/dev status` and `./scripts/dev observability:status full` in the same project. |
| What happened to one API request? | Use `./scripts/dev backend:debug logs "$REQUEST_ID" --project "$COMPOSE_PROJECT_NAME"` for Docker, or [find the request in Loki](runbooks/workstation-observability.md#find-an-event-in-loki). Follow the trace ID in Tempo when sampled. |
| Did latency, errors or resource use change? | In [Grafana](http://127.0.0.1:3000/d/beta-reliability), open **API and infrastructure**. Check [Prometheus targets](http://127.0.0.1:9091/targets) for fresh scrapes before comparing graphs. |
| Is delivery delayed? | Compare overdue work and provider time in [Push notification delivery](http://127.0.0.1:3000/d/push-delivery) with [Redis health and capacity](http://127.0.0.1:3000/d/redis-health) over the same interval. |
| Is an upload or export stuck? | Check job retries, storage latency and Umami export age in [Photo operations and product activity](http://127.0.0.1:3000/d/beta-photo-and-product). Use the [backend helper](../.agents/skills/backend-debug/SKILL.md) for a bounded, read-only migration or upload check on the Docker project’s primary. |

Loopback links refer to the workstation or an existing private connection. Keep queries narrow and share only redacted findings. If telemetry is unavailable, record the missing source. The operator manages service startup and maintenance.

Add Prometheus and Grafana with `./scripts/dev observability:up metrics`. Use `traces` for Alloy, Loki and Tempo, `infra` for infrastructure metrics and test alerts, or `crash` for GlitchTip. The `full` profile starts all four groups. See [ADR 0003](adr/todo/0003-privacy-and-gdpr.md#local-verification-and-operation) for the launcher and crash build variables.

### Notification service monitoring

- For Redis, keep `OBS_REDIS_METRICS=true` on each `./scripts/dev observability:up metrics` launch. Compare [exporter health](http://localhost:3000/d/redis-health) with [sender wake-ups and queue age](http://localhost:3000/d/push-delivery). Separate provider time from local processing.
- Use one comma-separated `NOTIFICATION_METRICS_TARGETS` entry per local sender, empty for none. Refresh the metrics launcher after changes. Keep worker probes and the authenticated scrape on private port 8081.
- For traces, start `./scripts/dev observability:up traces`, then `RATING_TRACING_EXPORT=true ./scripts/dev up`. Host debugging uses `host.containers.internal:8080` for the scrape and `RATING_LOG_FILE_FORMAT=logstash` for Alloy. [Sender diagnostics](adr/done/0005-push-notification-service.md#operating-the-sender)

## Test fixtures

- For a database-only service, load the service, JDBC, transactions, Flyway and the [PostgreSQL fixture](../backend/src/test/java/app/howuliking/PostgresTestConfiguration.java) as in [JdbcServiceFixture](../backend/src/test/java/app/howuliking/JdbcServiceFixture.java). Keep the full application context for HTTP, security, scheduling and application wiring checks.
- On Linux, `./scripts/dev fast backend` uses a temporary anonymous Docker config for public fixtures unless Docker settings are explicit. With local Docker, Buildx and Ryuk it builds the [pinned PostgreSQL image](../config/images/postgres/Dockerfile) once per JVM using cached layers. Testcontainers removes the session-tagged image asynchronously. Each new database uses tmpfs and skips the initial disk sync. Flyway migrates each empty seed or standalone database. See the [full backend profile](#full-backend-profile) for reference settings. To use your registry credentials, set `DOCKER_CONFIG` explicitly before the fast command.
- For API changes, extend the feature suite and reuse the PostgreSQL configuration and MockMvc helpers. Use the photo fixture for cases that need signed transfers or approved media. Use the worker queue fixture for migration and delivery scenarios. [API fixture](../backend/src/test/java/app/howuliking/ApiMvcFixture.java) · [Photo and round fixture](../backend/src/test/java/app/howuliking/AppFlowFixture.java) · [Worker fixture](../notification-service/src/test/java/app/howuliking/notifications/PushQueueFixture.java)
- For mobile changes, prefer rendered tests that exercise the route, provider or accessible control. Reuse the Jest native setup, provider mount and in-memory storage where they fit. Use the scripted fetch helper to drive the generated API client with explicit responses. [Jest setup](../apps/mobile/jest.config.cjs) · [Mobile fixtures](../apps/mobile/test)
- Keep shared wire examples in the round API fixture. The Java suite checks what Spring emits and the mobile suite checks what the generated client reads from the same examples. Cover input variants in a focused table and use native smoke for the end-to-end handoff. [Shared examples](../scripts/fixtures/round-api.json) · [API checks](../backend/src/test/java/app/howuliking/RoundBallotApiTest.java) · [Client checks](../apps/mobile/test/round-api.ui.test.ts)

Run `./scripts/dev moderation:verify` to exercise the desktop review desk with synthetic data. The command uses Python 3, Tk and Pillow, plus Xvfb and xauth on headless Linux. The full project check includes this suite. [Moderation console](../apps/moderation/README.md)

## API contract and code generation

1. Edit [OpenAPI](../backend/openapi/openapi.yaml) first. Use named enum schemas, typed page items and the shared problem response. Preserve shipped wire values, cursor limits, sort, filters and idempotency requirements.
2. Run `./scripts/dev api:generate` for Spring interfaces, DTOs and the TypeScript Fetch client. Append `java` or `client` for one side. Generation replaces ignored output. Keep adapters beside callers and generated files out of patches.
3. Exercise existing wire values and rejected inputs through Spring MVC and the generated client. Update [shared examples](../scripts/fixtures/round-api.json). Add forward [Flyway migrations](../db-migrations/src/main/resources/db/migration) and test fresh and upgraded schemas as applicable.
4. Run `./scripts/dev check` on the workstation checkout containing the change.

## Signed local smoke

On the workstation with disposable Kratos, Mailpit, Spring and self-registration enabled, run `node scripts/test-local-auth.mjs`. It uses synthetic accounts to exercise real email codes, signed tokens, protected images, upload retries, email changes, revocation, and deletion. [Local stack setup](../README.md#run-locally)

In GitHub Actions, dispatch [Local auth smoke](../.github/workflows/auth-smoke.yml) with `capacity=true` to run a one-minute mixed workload at 25% of the [reference load](../config/benchmarks/adr-0004.json) as soon as the disposable stack starts. For comparison, dispatch again with both `capacity=true` and `warmup=true`. This adds 30 seconds of lighter traffic with separate accounts on the same stack. Both phases report their own results and must pass. The signed flows run even if a capacity check fails.

For a separate 30-minute capacity check, dispatch the same workflow with only `sustained=true`. The [Compose profile](../config/benchmarks/compose-capacity/profiles/beta-sustained.conf) warms two API replicas behind Nginx, then exercises the full reference rates with six photos per minute and a fixture sender. This replaces the signed smoke for that run. Use the [cluster benchmark](runbooks/workstation-benchmarks.md#verify-recovery) for standby lag, primary recovery and stalled uploads.

When the smoke uploads photos, give the runner at least 25 minutes. The signed PUT window and staging grace alone take about 20 minutes, followed by the worker sweep and final assertions. The API denies the deleted account immediately.

Use a distinct Compose project, identity volume and key directory for an isolated rehearsal. If its loopback ports differ from the defaults, point the script at them with `LOCAL_AUTH_CHECK_API_PORT`, `LOCAL_AUTH_CHECK_AUTH_PORT`, `LOCAL_AUTH_CHECK_ADMIN_PORT` and `LOCAL_AUTH_CHECK_MAIL_PORT`. Point the Local app at the same stack.

For the native smoke, install a release-mode Local build on a dedicated, unlocked Android Emulator or iOS Simulator. Start with the app signed out and Maestro on PATH. Use `./scripts/dev android:ports [serial]` for the Android forwards. Run from the device host’s repository root. The test runner also needs access to the disposable Kratos admin listener for fixture cleanup. Verify that private access before running the harness on another host. The app itself only needs the [client ports](../README.md#connect-a-local-client).

```sh
MAESTRO_DEVICE=emulator-5554 node scripts/test-local-auth.mjs --mobile-smoke
```

On macOS, substitute the booted iOS Simulator UUID. The script seeds a private invitation, reads the sign-in code from Mailpit, and checks the saved zero immediately and after relaunch. It also checks the host summary and completion activity, then accepts a request and removes the friendship through the signed API while the corresponding native directories stay open. It verifies recipient eligibility at each stage. Leave teardown of the workstation stack to the operator. Qualify handset push delivery using the signed release procedure. [Mobile verification evidence](adr/done/mobile-rehearsal-evidence.md#test-harness-verification--8-december-2026) · [Handset checks](runbooks/android-push-release-check.md#private-beta-release)

## RAM-backed builds on Fedora

On Linux the build scripts use `~/.local/bin/ram-build` when available. Run one heavy build at a time and keep it outside capacity measurements. Use `MOBILE_ANDROID_CPUSET` for a pinned Android build.
