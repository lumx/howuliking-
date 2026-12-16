# Development reference

[Quick start](../README.md#run-locally) · [Verification](../README.md#verify) · [Configuration](configuration.md)

## Native clients

Start with [client setup](../README.md#connect-a-local-client). For JavaScript changes, reuse the development client with `./scripts/dev mobile local`.

| Need | Command |
| --- | --- |
| Relaunch with saved data | `./scripts/dev mobile:relaunch PLATFORM [device-id]` |
| Refresh Android forwards for undeployed backend changes only | `MOBILE_BACKEND=local ./scripts/dev android:ports [serial]` |
| Local APK without Metro | `./scripts/dev android:apk` then `./scripts/dev android:install [serial]`. Use `--prebuild` after native changes, `--offline` with cached dependencies and `MOBILE_ANDROID_ABI` to match the device. |
| iOS Simulator without Metro | `./scripts/dev ios:release [simulator-udid]` on Mac. For stale Keychain entitlements, refresh with `APP_PROFILE=local pnpm --filter @howuliking/mobile exec expo prebuild --platform ios` first. |

### Mobile dependencies

Prefer existing Expo and React Native APIs for platform behavior, JavaScript for small calculations and shared components for repeated UI. Keep product rules in feature code. Before adding infrastructure, compare maintenance cost, reliability and release bundle size. Benchmark native modules in a representative build for binary size, startup and memory. Keep the generated API client and design system as the common interfaces.

## Debug the API on the workstation

Use the [disposable stack](../README.md#workstation-setup). Flyway connects to the direct primary. Services use PgDog. Percent-encode reserved characters in credentials when setting `RATING_PGDOG_UPSTREAM_URL`. [Ports](configuration.md#local-topology-build-pins-and-release-boundaries) · [Image targets](../Dockerfile)

Run `./scripts/dev deps:up` on the workstation to stop the containerized API and start its dependencies. Launch `./scripts/dev backend local` in a dedicated terminal. Stop that process before restoring the Compose API with `./scripts/dev up`.

Local builds leave external push delivery off. For a synthetic registration check, the operator sets `RATING_PUSH_ENABLED=true` on the disposable API. Build with `MOBILE_BACKEND=local LOCAL_PUSH_FIXTURE=true ./scripts/dev ios:release` or `MOBILE_BACKEND=local LOCAL_PUSH_FIXTURE=true ./scripts/dev android:apk --prebuild`. The fixture uses the OS permission dialog and a synthetic token. Omit the fixture flag to check push-unavailable behavior. Notification preferences and the Activity feed still work.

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

**Signed review of undeployed backend changes.** Disable demo mode and build with `MOBILE_BACKEND=local`. Keep synthetic credentials off the persistent site. Run `node scripts/test-local-auth.mjs --seed-review` on the isolated workstation backend. Search [Mailpit](http://127.0.0.1:18025) for the printed suffix to find the synthetic host, voter, outsider and deletion accounts. Sign in with fresh codes. Use only the deletion account for erasure, then confirm the other three accounts can still exercise the original round links.

1. Reopen the app to check session restore. As voter, find the saved **Karaoke playlist** ballot in Profile and **Last song of the night** under To vote.
2. As host, send a photo with ordered template questions. Interrupt and resume the upload. Check signed invitation return and denied outsider access.
3. Vote with a zero. Recover a lost reply, reopen the saved ballot and verify named host results. Report or block the sender and verify access loss after blocking.
4. For account changes, check [deletion](http://127.0.0.1:8080/delete-account) with a fresh code on a disposable account. Verify actual [haptics](runbooks/android-push-release-check.md#haptic-feedback-on-a-phone) on a handset during release qualification.

### Native journeys

Run `./scripts/dev mobile:verify` first. It checks generated client code, icons, types, lint and automated tests. Run device journeys separately. A release fixture can demonstrate UI behavior. Only a signed run can verify permissions, revocation and server recovery.

For a signed-in Android **Local** build with Home available and no unsaved draft, run the following from the repository root with one connected test device. This journey opens Profile on a cold launch, opens New round, then uses Back twice to reach Home.

```sh
maestro test apps/mobile/e2e/android-tabs.yaml
```

Use disposable accounts and synthetic photos for the remaining [Maestro flows](../apps/mobile/e2e). Supply the named inputs using Maestro environment variables. Keep sign-in codes and private details out of logs. For undeployed backend work, follow the [isolated stack instructions](#signed-local-smoke).

| Flow | Starting state and inputs | Pass condition |
| --- | --- | --- |
| `create-group.yaml` | An accepted friend matching `friendLabel` and an unused `groupName` | The group survives a restart. |
| `template-cover.yaml` | A synthetic photo in the system picker, its `fixturePhoto` label, the platform’s `cropConfirm` label and a new `templateName` | The phone template saves, then reopens for cover removal without losing its question. |
| `publish-photo.yaml` | A prepared photo draft with a question, `roundTitle` and an eligible `friendLabel` | The rotated photo sends and the expected round opens. |
| `retry-delivery.yaml` | Interrupt a disposable upload first, restore connectivity and supply `roundTitle` | The original draft reaches the sent screen. Check the original job and single publication separately on the server. |
| `switch-account.yaml` then `verify-next-account.yaml` | Two accounts with distinct private templates. Supply `privateName` and `secondEmail`, then the fresh `secondCode`, `secondPrivateName` and `privateName` | Only the second account’s private template appears. |

For a rendering comparison, keep the phone, build mode, fixture, appearance and gesture sequence fixed. Confirm the selected tab after a cold launch before counting frames. Alternate baseline and candidate runs, then compare slow frames, p95 frame time, CPU, process memory, graphics memory and surface count. Record sample sizes and distinguish a change in React render counts from a measured change on the device.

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

Use a distinct Compose project, identity volume and key directory for an isolated rehearsal. If its loopback ports differ from the defaults, point the script at them with `LOCAL_AUTH_CHECK_API_PORT`, `LOCAL_AUTH_CHECK_AUTH_PORT`, `LOCAL_AUTH_CHECK_ADMIN_PORT` and `LOCAL_AUTH_CHECK_MAIL_PORT`. For mobile testing the device host must already expose that stack on the standard [client ports](../README.md#connect-a-local-client).

Only for undeployed backend changes, install a release-mode Local build compiled with `MOBILE_BACKEND=local` on a dedicated, unlocked Android Emulator or iOS Simulator. Start with the app signed out and Maestro on PATH. Use `MOBILE_BACKEND=local ./scripts/dev android:ports [serial]` for the Android forwards. Run from the device host’s repository root. The test runner also needs access to the disposable Kratos admin listener for fixture cleanup. Verify that private access before running the harness on another host. The app itself only needs the [client ports](../README.md#connect-a-local-client).

```sh
MOBILE_BACKEND=local MAESTRO_DEVICE=emulator-5554 node scripts/test-local-auth.mjs --mobile-smoke
```

On macOS, substitute the booted iOS Simulator UUID. The script seeds a private invitation, reads the sign-in code from Mailpit, and checks the saved zero immediately and after relaunch. It also checks the host summary and completion activity, then accepts a request and removes the friendship through the signed API while the corresponding native directories stay open. It verifies recipient eligibility at each stage. Leave teardown of the workstation stack to the operator. Qualify handset push delivery using the signed release procedure. [Mobile verification evidence](adr/done/mobile-rehearsal-evidence.md#test-harness-verification--8-december-2026) · [Handset checks](runbooks/android-push-release-check.md#private-beta-release)

## RAM-backed builds on Fedora

On Linux the build scripts use `~/.local/bin/ram-build` when available. Run one heavy build at a time and keep it outside capacity measurements. Use `MOBILE_ANDROID_CPUSET` for a pinned Android build.
