# how u liking?

A private game for friends on iPhone and Android. Share a photo from a moment you hosted, ask friends to rate it from 0 to 5, and watch scores update as they vote.

For the prepared Fedora 45 session, connect the approved Android phone by USB and open **how u liking? (Local)**. On the phone, find submitted votes under **Profile → Your activity** and the prepared host result under **My rounds**. The desktop emulator holds the companion account. [Practice instructions](docs/runbooks/extended-device-rehearsal.md#using-the-prepared-fedora-practice-session)

## Run locally

Use Java 25, Node.js 22.13 or newer, pnpm 12, and Podman with a Compose provider. Use Xcode and the iPhone Simulator for iOS. For Android, install Android Studio, an Android phone emulator, Android SDK platform tools with `adb` on your PATH, and the SDK requested by Gradle. Start your Podman machine on macOS before bringing up the local services.

On macOS, use a 4 GiB Podman machine for daily development. To resize an existing machine, wait until its workloads can be interrupted, then run the following commands. The resize preserves named volumes. Use 6 GiB for heavier checks such as full observability, and 8 GiB if those checks hit memory pressure or out-of-memory failures.

```sh
podman machine stop
./scripts/dev observability:size 4 --apply
podman machine start
```

1. Copy [`.env.example`](.env.example) to `.env` and [`apps/mobile/.env.example`](apps/mobile/.env.example) to `apps/mobile/.env` if the files do not exist. The defaults run on this Mac. Replace any existing remote auth overrides with the local settings in the examples.
2. Install dependencies, start the daily Compose stack, and generate the API client.

   ```sh
   pnpm install --frozen-lockfile
   ./scripts/dev up
   ./scripts/dev api:generate
   ```

3. Build the local app.

   ```sh
   ./scripts/dev ios local
   ```

   For Android, boot a phone emulator before running the command below. It forwards the local API and auth ports to the emulator.

   ```sh
   ./scripts/dev android local
   ```

Create a test account or sign in using a synthetic email address. Read the code in the [local Mailpit inbox](http://127.0.0.1:18025). The Mac and the USB-forwarded Android app reach Spring on port 8080 and S3Mock on 9090 directly. Only sign-in uses local Nginx on port 4433. It adds `Cache-Control: no-store`, which the pinned Kratos release omits on successful registration and login. Spring account cleanup uses the Kratos admin listener on port 4434. Both ports bind to loopback. `./scripts/dev auth:down` stops the auth stack and keeps the local identity volume. Generated keys live in the ignored `.data/auth` directory. Compose prepares an owner-only signing key in a dedicated volume for Kratos, and Spring reads the exported public verification document.

If the former `howuliking-auth` project is still running, stop its containers before the first consolidated startup. Compose reuses `howuliking-auth_identities`, the signing files under `.data/auth`, and the existing `howuliking_postgres` and `howuliking_s3mock` volumes.

The local iOS profile generates a simulator-only Keychain entitlement. If you have a generated iOS project from an earlier checkout, refresh it with `APP_PROFILE=local pnpm --filter @howuliking/mobile exec expo prebuild --platform ios` before rebuilding the simulator app.

Use `./scripts/dev mobile:doctor [ios|android]` to check local services and simulator connectivity, and `./scripts/dev mobile:relaunch {ios|android} [simulator-id]` to restart the app while keeping its data. On Android, `./scripts/dev android:ports [serial]` forwards the API, Kratos and staged uploads over ADB. Pass the physical USB serial explicitly for the device rehearsal.

For a release-mode check without Metro, run `./scripts/dev ios:release [simulator-udid]` to build and install on a booted iOS simulator. On Android, run `./scripts/dev android:apk`, then `./scripts/dev android:install [serial]`. Set `MOBILE_ANDROID_ABI` to the connected device’s ABI when it differs from the emulator default. The local APK uses the selected ABI and lives in `.dev/mobile/android-local.apk`. Use `--offline` when Gradle dependencies are cached and `--prebuild` when Android native Expo settings change. On Linux, set `MOBILE_ANDROID_CPUSET` to put the local APK build on specific CPUs during a concurrent benchmark. [Workstation capacity checks](docs/runbooks/workstation-benchmarks.md#android-build-contention--3-december-2026)

The Maven reactor packages the API, notification worker, shared event contract and one migration job. The root Dockerfile builds the `api-local`, `notification-service` and `migrate` targets from source. Build the hosted API with `docker build --target api .` and select `dev` or `prod` at runtime.

Daily startup uses one PostgreSQL database and schema. The migration job validates its Flyway history and applies pending versions on the primary. The API, notification service and privacy workers connect through PgDog. The API and notification service share Redis for push. Compose uses the fixture sender. To debug the API on the Mac, run `./scripts/dev deps:up`, then `./scripts/dev backend local`. Keep that terminal open while debugging. Stop the host process before returning to `./scripts/dev up`. Run `./scripts/dev migrate` to apply the same job independently. [Sender architecture](docs/adr/done/0005-push-notification-service.md) · [Privacy worker](docs/runbooks/privacy-worker.md)

Local builds leave push delivery off. To exercise registration on the simulators, start the local backend with `RATING_PUSH_ENABLED=true ./scripts/dev up` and build with `LOCAL_PUSH_FIXTURE=true ./scripts/dev ios:release` or `LOCAL_PUSH_FIXTURE=true ./scripts/dev android:apk --prebuild`. The fixture uses the OS permission dialog and a synthetic token. The local backend never starts the Firebase worker. Omit the fixture flag to check push-unavailable behavior. Notification preferences and the Activity feed still work. Local backend logs rotate under `backend/.data/logs/backend.log`. To surface errors only in the terminal while keeping the full application log:

```sh
set -o pipefail
./scripts/dev backend local 2>&1 | awk '/(^\[ERROR\]|[[:space:]]ERROR[[:space:]])/ { print; fflush() }'
```

API failures include an `X-Request-ID` header. Controller failures and Spring Security denials include the same ID in the Problem Details body. Hosted application logs use Spring Boot’s structured JSON format.

Compose builds the patched PostgreSQL, S3Mock, Kratos, OpenModerate and GlitchTip images locally on first use. Keep their local tags versioned when changing a recipe. The PostgreSQL and S3Mock integration tests build from the same Dockerfiles. The [image inventory](docs/public-beta-security-review.md#container-image-scan) records the scanned platforms, advisories and verification.

The local backend stores photos in the `howuliking-local` bucket at `http://127.0.0.1:9090` using dummy credentials. S3Mock keeps objects in a named Podman volume across `./scripts/dev down` and `./scripts/dev up`. The backend serves photos through the authenticated media endpoint.

### Local photo moderation

Run `./scripts/dev moderation:up` to start OpenModerate. A running Compose API switches to its private endpoint, and subsequent `./scripts/dev up` calls keep it enabled. Check `curl --fail http://127.0.0.1:8000/health` and wait for `model_loaded` before uploading. The first image build downloads the model. Run `./scripts/dev moderation:down` to restore the local JPEG-only path. Stopping the full stack also resets moderation for the next startup. For host debugging, set `RATING_MODERATION_URL=http://127.0.0.1:8000` and the matching API key before starting the debugger. [OpenModerate server documentation](https://github.com/karammm/openmoderate-image-moderation/blob/v1.1.6/docs/guide/server.md)

### Legacy local photos

For a checkout with legacy local photos, stop Spring before switching storage. Copy each legacy UUID-named JPEG into the bucket using the same filename as its object key and `image/jpeg` as its content type. Download and compare the copies before starting Spring. Retain the source files.

### Review the local app

For a UI walkthrough with populated fixtures, open a local development client using `EXPO_PUBLIC_DEMO_MODE=true ./scripts/dev mobile local`. Use a synthetic address and any six-digit code at the demo sign-in, then finish the demo profile. On a fresh demo, vote on **Karaoke warm-up** with three scores including zero to bring the count to three. Reopen your saved ballot from **Profile → Your activity**. **Sunday sing-along** shows a closed ballot whose group averages are private. **Notifications → Throwback playlist** shows a missed voting window. In **My rounds**, open **Friday night duet** for named host ballots and **Open mic rehearsal** for a round with zero votes. Try hiding it and restoring it through **Include hidden**. The app loads the starter fixtures once and keeps demo votes, hidden rounds, templates, groups, preferences, and the demo profile on the device across reloads and sign-ins.

To add a demo round, choose a photo, add questions, pick demo recipients and send from **New round**. The round opens in **My rounds** with its photo, selected deadline, and unique audience count. Demo rounds and edits stay on this device. Use a signed local session to send real invitations and exercise the server. Deleting the demo account or clearing app storage removes its saved data. [Demo settings](docs/configuration.md#mobile-build-settings-and-shipped-policy)

For a signed rehearsal, start the local services above and launch the app with demo mode disabled. Android needs `adb reverse` for API, authentication, and signed uploads on ports 8080, 4433, and 9090. The local Android scripts set up those mappings. Find the latest sign-in code for each test account in the local mail sink. [Mailpit](http://127.0.0.1:18025)

```sh
node scripts/test-local-auth.mjs --seed-review
```

The command prints local host, voter, and outsider addresses plus links to a round with a saved ballot and a round still open for voting. It leaves the synthetic accounts and rounds available for sign-in and never prints login codes.

1. Sign in as the seeded host or voter using a fresh Mailpit code. Close and reopen each app to check session restore. As the voter, open **Karaoke playlist** in **Profile → Your activity** to see a saved ballot and **Last song of the night** in **Home → To vote** to try voting.
2. As host, open **New round** and check that it shows **Add a question**. Choose a photo, enter a title, and add one question. Try selecting a saved or starter template and check that its questions appear in order. Send the round to the voter. Open its link as the outsider and check that it shows an unavailable screen. The seed command sets up the friendship. To test friend requests, register two new synthetic accounts.
3. As voter, open the new round from **Home → To vote** or the **Notifications** bell, submit scores including a zero, and reopen the saved ballot from **Profile → Your activity**. Check the host's results in **Home → My rounds**. Use **Round options** to report the round and the options beside a friend’s name to report or block that account. Check that blocking revokes access to the shared round.
4. Open **Profile → Settings and privacy → Haptic feedback**. Preview the four patterns and change their intensity. Use a physical phone to judge the vibration. The [mobile design guide](docs/design/README.md#haptic-feedback) describes the control layout, and the [device rehearsal](docs/runbooks/extended-device-rehearsal.md#haptic-feedback-on-a-phone) covers the upload and final-vote checks.
5. Use a disposable account to read the terms during setup, try the public [deletion page](http://127.0.0.1:8080/delete-account), and check **Profile → Settings and privacy → Delete account** with a fresh Mailpit code.

The migration job connects to `postgres:5432`. The API and worker connect to `pgdog:6432`. The Mac can reach the primary on loopback port 5437 and PgDog on 6432. If you change local credentials to include URL-reserved characters, set `RATING_PGDOG_UPSTREAM_URL` with those characters percent-encoded. Use `./scripts/dev status` and `./scripts/dev logs` to inspect the stack. `./scripts/dev down` stops the services and keeps the data volume. Once the development app is installed, `./scripts/dev mobile local` starts Metro.

## Photo uploads and storage

Drag a round photo to position it, pinch to resize it, or twist two fingers to rotate it. Zooming out leaves a black background around the photo. Use **Text**, **Emoji**, and **Layers** below the photo to add and edit overlays. Framing and overlays stay in the local draft. When you tap **Send round**, the app renders the main JPEG on the device and removes location metadata before upload. The app sends its thumbnail crop with the upload reservation. Small originals are accepted. The exported JPEG is at least 80 px per edge.

| Image | Maximum dimensions | Maximum size | Used for |
| --- | --- | --- | --- |
| Round detail | 1440 px per edge, selected frame aspect ratio | 600 KiB | Ballots and round details |
| Round thumbnail | 160 × 160 px | 32 KiB | Trailing 48 dp image centered in the Home row |
| Profile picture | 256 × 256 px | 96 KiB | The owner's profile and accepted friends' views |

The send screen shows **Prepare photo** and **Upload and send round**, with progress on the photo and recovery beside the steps. The app reserves an upload with the JPEG’s exact length and SHA-256 checksum, then transfers it directly to private staging with a signed PUT. iOS uses file-backed background transfers and Android uses WorkManager. Relaunch checks the original job and resumes missing transfers. The worker validates the upload, generates its thumbnail and publishes the round with invitations and Activity. Older clients complete their two-file transfer. The invited beta generates a center-cropped thumbnail for those uploads. The voting timer starts at publication. An exact closing date and time stays fixed and must still be in the future when the round publishes. [Upload API](backend/openapi/openapi.yaml)

The backend stores approved detail images and thumbnails together for authenticated delivery. Older rounds with one stored image use that image for both views. Profile photo processing uses the same queue. The current avatar is replaced only when the user saves the profile with an approved photo.

The media endpoint checks access on every fetch and returns `Cache-Control: no-store, private`. The app clears its temporary display files when the screen loses focus or the app goes into the background. It fetches images again on focus or resume. Saving profile text alone preserves the current picture. An explicit removal clears it, and an expired upload can be retried with the selected photo.

Staging cleanup runs after the signed URLs expire. Failed publication attempts keep a cleanup record until their private objects can be deleted. A periodic sweep checks committed media and active cleanup records before removing orphaned approved objects. Unattached approved photos become eligible for cleanup after one day. Account deletion cancels pending uploads, revokes media access immediately, and schedules removal of existing photos.

## Environment profiles

The [configuration and decision reference](docs/configuration.md) maps each profile to its inputs and defaults. It also covers client timing, API limits, worker leases, retention and beta acceptance criteria.

| Profile | Backend | Expo |
| --- | --- | --- |
| `local` | Default. Podman PostgreSQL, Kratos, Mailpit, and S3Mock. | Local development client with app ID `com.howuliking.app.local`. Uses `apps/mobile/.env` and defaults to `http://localhost:8080`. |
| `dev` | Deployment-only PostgreSQL, Kratos, private S3-compatible object storage, self-hosted OpenModerate, and optional Firebase Cloud Messaging. | Internal build with app ID `com.howuliking.app.dev`. EAS reads the `preview` environment. |
| `prod` | Same integrations as dev, with separate production resources and credentials. | Store build with bundle ID `com.howuliking.app`. EAS reads the `production` environment. |

For a hosted backend, set `SPRING_PROFILES_ACTIVE=dev` or `SPRING_PROFILES_ACTIVE=prod` on the same container image. Use local fixtures when verifying these profiles on your Mac. These profiles require `RATING_JDBC_URL`, `RATING_DB_USER`, `RATING_DB_PASSWORD`, `RATING_JWT_ISSUER`, `RATING_PUBLIC_URL`, `RATING_JWT_JWKS`, `RATING_AUTH_ADMIN_URL`, `RATING_AUTH_ADMIN_TOKEN`, and `RATING_REDIS_URL` for that environment. Set `RATING_OTLP_TRACES_URL` when exporting traces. Run the `migrate` image first with `RATING_MIGRATION_JDBC_URL`, `RATING_MIGRATION_USER`, `RATING_MIGRATION_PASSWORD` and the same `RATING_DB_SCHEMA` as the applications. When the runtime role differs from the migration owner, provision its schema, table and sequence privileges for existing and future objects.

### Database connections

Java 25 virtual threads handle blocking servlet requests. Spring Boot manages Hikari with up to eight connections per app instance (`RATING_DB_POOL_SIZE`) and zero minimum idle. Hikari and the example PgDog configs each allow three seconds for pool checkout. The app's JDBC socket read timeout is eight seconds (`RATING_DB_SOCKET_TIMEOUT_SECONDS`). PgDog pools PostgreSQL server connections, with up to eight per database/user pair in the local config. Keep the combined connection budget below the provider limit with capacity left for Flyway and operations. Readiness checks run a query through the application pool and require the primary.

Set `RATING_PHOTO_WORKERS` per app instance based on CPU, memory, object storage, and moderation capacity. It defaults to four. Workers use short primary database operations to claim and finish jobs. They release database connections during storage and moderation calls. Run Flyway against the direct primary before starting a new application version.

For both hosted applications, adapt [the hosted example](config/pgdog/hosted.example.toml), supply `users.toml` through secret storage, and point `RATING_JDBC_URL` to the private PgDog listener. Enable verified TLS on both connections and set `RATING_MIGRATION_JDBC_URL` to the direct primary JDBC URL. The example supports adding a managed replica. Authorization, writes, media access, and live results use the primary. PgDog can route an explicit read-only transaction to a replica even with `prefer_primary`, so transactions that read permissions or freshly committed data use the default transaction access mode. Reserve `/* pgdog_role: replica */` for queries that can tolerate lag, such as offline reports. Verify replay lag and failover in hosted `dev` before enabling replica queries. [PgDog routing](https://docs.pgdog.dev/features/load-balancer/manual-routing/) · [Read-only transactions](https://docs.pgdog.dev/features/load-balancer/transactions/)

### Hosted photo storage

Invited workstation photos use private SeaweedFS on the capped SSD. [Workstation media setup](docs/runbooks/application-chart.md#invited-workstation-media) On Hetzner, use separate private Object Storage buckets and credentials for synthetic and live data. Match `RATING_STORAGE_ENDPOINT` and `RATING_STORAGE_REGION` to the bucket’s location (for example, `https://fsn1.your-objectstorage.com` and `fsn1`). Supply `RATING_STORAGE_BUCKET`, `RATING_STORAGE_ACCESS_KEY`, and `RATING_STORAGE_SECRET_KEY` through backend secrets. Uploads use the signed Hetzner host. Approved reads go through Spring with shared caching off. Verify the signer and bucket policy before enabling tester uploads. [ADR 0002](docs/adr/done/0002-private-beta-photo-storage.md)

Host OpenModerate on the backend's private container network without publishing its port. Set `RATING_MODERATION_URL` to its private origin (for example `http://openmoderate:8000`) and set `RATING_MODERATION_API_KEY` to the secret supplied as `OPENMODERATE_API_KEY` on the model container. Use HTTPS if the request crosses hosts. Hosted profiles require these settings. In enforced mode a model outage leaves the upload pending for retry. The invited workstation publishes validated media and records the model outcome afterward. Measure the selected model's throughput and review its decisions on labeled examples before enabling public uploads.

The [moderation prototype runbook](docs/runbooks/moderation-prototype.md) covers shadow decisions and the opt-in publication check. The [image benchmark](docs/runbooks/moderation-stock-image-benchmarks.md) includes per-model results and commands for replaying them on a stock RTX 3090.

Hosted backend URLs for the public site, Kratos admin proxy, storage, JWT issuer, and JWKS must use HTTPS. The backend container requires exactly one hosted profile. Photo uploads share a PostgreSQL-backed limit of 10 attempts per account per minute. Clients that hit the limit receive HTTP 429 with a `Retry-After` header.

Roll out the new backend and mobile builds together. The mobile upload API now uses `/v1/media/uploads`. The authenticated photo download API continues to serve existing media.

Signed URLs expire 15 minutes after reservation. An unused URL creates no object. The worker gives in-flight transfers five extra minutes to finish before expiring incomplete jobs, then sweeps staging keys for expired, cancelled, failed, and completed jobs. Verify hosted signed PUTs with matching and mismatched lengths, content types, and checksums, plus staging reads and deletes, before enabling the beta deployment. Configure a lifecycle rule to expire keys under `staging/` after two days as a fallback. Keep approved media outside that rule. [Hetzner lifecycle policies](https://docs.hetzner.com/storage/object-storage/howto-protect-objects/manage-lifecycle/)

In EAS, set HTTPS URLs for `EXPO_PUBLIC_API_URL` and `EXPO_PUBLIC_AUTH_URL` and a matching public `EXPO_PUBLIC_CRASH_DSN` separately for `preview` and `production`. Run `eas build --platform ios --profile dev` or `eas build --platform ios --profile prod` from `apps/mobile`. Use `workstation` and `live-store` for the configured beta site and its separate crash projects. Store only public client settings in Expo.

Use the `local` profile for day-to-day Xcode and Metro work. Release-profile commands skip local Expo dotenv files. Regenerate the iOS project after an Expo SDK upgrade or before switching profiles with `APP_PROFILE=local pnpm --filter @howuliking/mobile exec expo prebuild --clean --platform ios`. Substitute the target profile and set `EXPO_NO_DOTENV=1` for dev or prod. This replaces the generated iOS directory.

The invited workstation provisions private Grafana dashboards for the application, its dependencies and the telemetry services. [Dashboard access and automated checks](docs/runbooks/workstation-observability.md)

## Local observability

For the physical Android and iPhone Simulator session, use `scripts/mac-device observe` once and `scripts/mac-device check` before connecting. The signed dev APK, real sender and synthetic Umami instance use the Mac rehearsal project. [Device session checklist](docs/runbooks/android-push-release-check.md#macbook-with-one-android-phone)

Run `./scripts/dev observability:up metrics` after starting the backend to add Prometheus and Grafana. Use `traces` for Alloy, Loki and Tempo, `infra` for infrastructure metrics and test alerts, or `crash` for GlitchTip. The `full` profile starts all four groups. Use `./scripts/dev observability:down full` to stop the optional services. See [ADR 0003](docs/adr/todo/0003-privacy-and-gdpr.md) for the trace-enabled launcher, crash build variables, consent, and release checks.

### Notification service monitoring

After daily startup, run `OBS_REDIS_METRICS=true ./scripts/dev observability:up metrics` to add Redis metrics. The launcher provisions a shared credential for the API, worker and Prometheus. The optional infra and trace targets follow the groups you start and stop. To send traces from both applications, run `./scripts/dev observability:up traces`, then `RATING_TRACING_EXPORT=true ./scripts/dev up`. The host-debug launcher switches the API scrape to the Mac. Set `RATING_LOG_FILE_FORMAT=logstash` for the host process to send structured logs to Alloy.

Open **Public beta → Push notification delivery** in Grafana. The dashboard shows local P96, the exact proportion within 500 ms, provider wait, queue age, outcomes and sender resources. Use the internal worker paths `/actuator/health/liveness` and `/actuator/health/readiness` for probes. Metrics require the same bearer token as the API scrape. Compose keeps port 8081 on its private network. [Local dashboard](http://localhost:3000/d/push-delivery) · [Troubleshooting and trace lookup](docs/adr/done/0005-push-notification-service.md#operating-the-sender)

Open **Redis health and capacity** to see whether Prometheus can reach the exporter, whether the exporter can reach Redis, and how much memory, CPU and network the shared instance uses. For a push incident, follow the dashboard link to **Push notification delivery** and compare hint and poll wake-ups, device claims and queue age over the same time range. The Redis exporter is optional, private, and scraped every 30 seconds. Keep `OBS_REDIS_METRICS=true` on subsequent metrics launches while monitoring Redis. [Local Redis dashboard](http://localhost:3000/d/redis-health)

For local Compose runs without a sender, leave `NOTIFICATION_METRICS_TARGETS` empty. The production Helm release requires one API and one notification-service replica and discovers their metrics automatically when site monitoring is enabled. For a multi-replica local rehearsal, configure one stable host and port per process, comma-separated. Rerun the metrics launcher after changing explicit targets. Hosted workers can set `RATING_LOG_FILE` to a stable per-replica path on the volume Alloy tails. Local Compose uses the container hostname to avoid concurrent writes to one file. Retire logs from decommissioned replicas according to the deployment’s retention policy.

## GDPR worker

The API records authenticated export and deletion requests in PostgreSQL. The standalone `privacy-worker` Maven project runs archive generation and maintenance in separate private processes, using the same queue records as the API. Both connect through PgDog. Deploy the worker image independently of the API image. [Build, recovery and monitoring](docs/runbooks/privacy-worker.md)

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

Spring tests use Testcontainers for PostgreSQL and S3Mock. On macOS, start the Podman machine. The launcher uses an explicit `DOCKER_HOST` when set and discovers the Podman socket when `/var/run/docker.sock` is absent. The release checks require Helm, PyYAML 6.0.3, and Docker or `CONTAINER_ENGINE=podman`. CI pins the Helm version and sets `WORKSTATION_REQUIRE_ANDROID_TOOLS=1` to require the Android signature tooling. [CI checks](.github/workflows/checks.yml)

### Test fixtures

- For API changes, extend the feature suite and reuse the PostgreSQL configuration and MockMvc helpers. Use the photo fixture for cases that need signed transfers or approved media. Use the worker queue fixture for migration and delivery scenarios. [API fixture](backend/src/test/java/app/howuliking/ApiMvcFixture.java) · [Photo and round fixture](backend/src/test/java/app/howuliking/AppFlowFixture.java) · [Worker fixture](notification-service/src/test/java/app/howuliking/notifications/PushQueueFixture.java)
- For mobile changes, prefer rendered tests that exercise the route, provider or accessible control. Reuse the Jest native setup, provider mount and in-memory storage where they fit. Use the scripted fetch helper to drive the generated API client with explicit responses. [Jest setup](apps/mobile/jest.config.cjs) · [Mobile fixtures](apps/mobile/test)
- Keep shared wire examples in the round API fixture. The Java suite checks what Spring emits and the mobile suite checks what the generated client reads from the same examples. Cover input variants in a focused table and use native smoke for the end-to-end handoff. [Shared examples](scripts/fixtures/round-api.json) · [API checks](backend/src/test/java/app/howuliking/RoundBallotApiTest.java) · [Client checks](apps/mobile/test/round-api.ui.test.ts)

Run `./scripts/dev moderation:verify` to exercise the desktop review desk with synthetic data. The command uses Python 3, Tk and Pillow, plus Xvfb and xauth on headless Linux. The full project check includes this suite. [Moderation console](apps/moderation/README.md)

### API contract and code generation

Edit [the OpenAPI contract](backend/openapi/openapi.yaml) first when changing a mobile endpoint. Run `./scripts/dev api:generate` to regenerate the Spring interfaces and DTOs and the TypeScript Fetch client. Use `api:generate java` or `api:generate client` when you only need one output. Generation uses the pinned Maven plugin and clears its output folders so removed operations and models disappear. It runs with the JDK and Maven dependencies available. Maven regenerates Java during the backend build, and the signed APK and EAS build regenerate the mobile client during their build. The generated outputs are ignored by Git.

- Define API enum values once under `components.schemas` and reference the named type from query parameters and DTOs. Import the generated types in controllers and mobile. Keep UI labels, display order and preferences beside the controls. Preserve shipped wire values. Discover uses `x-enum-varnames` so Spring's query binding accepts the existing lowercase values.
- Reuse parameter, response and header components when their constraints agree. A paginated response has typed `items` and a continuation cursor. Pass the cursor unchanged with the same filters and sort. Keep each endpoint's cursor limit and end-of-list behavior compatible with installed apps.
- For future changes, reuse the template visibility enum across inputs and the problem response shape for new documented errors. Check whether each idempotency key is required and which limits apply before sharing its parameter definition. Keep signed uploads, session refresh and authorization in the existing transport and service layers.

Run `./scripts/dev check` after contract changes. For an enum or parameter migration, verify the existing wire values and the server's rejection of unsupported values through Spring MVC. Flyway migrations live under `db-migrations/src/main/resources/db/migration`.

### Signed local smoke

On a disposable local stack with Kratos, Mailpit, Spring, and self-registration enabled, run `node scripts/test-local-auth.mjs`. It uses synthetic accounts to exercise real email codes, signed tokens, protected images, upload retries, email changes, revocation, and deletion. [Local stack setup](#run-locally)

When the smoke uploads photos, give the runner at least 25 minutes. The signed PUT window and staging grace alone take about 20 minutes, followed by the worker sweep and final assertions. The API denies the deleted account immediately.

Use a distinct Compose project, identity volume and key directory for an isolated rehearsal. If its loopback ports differ from the defaults, point the script at them with `LOCAL_AUTH_CHECK_API_PORT`, `LOCAL_AUTH_CHECK_AUTH_PORT`, `LOCAL_AUTH_CHECK_ADMIN_PORT` and `LOCAL_AUTH_CHECK_MAIL_PORT`. Point the Local app at the same stack.

For the native smoke, install a release-mode Local build on a dedicated, unlocked Android Emulator or iOS Simulator. Start with the app signed out and Maestro on PATH. Use `./scripts/dev android:ports [serial]` for the Android forwards. Run from the repository root.

```sh
MAESTRO_DEVICE=emulator-5554 node scripts/test-local-auth.mjs --mobile-smoke
```

On macOS, substitute the booted iOS Simulator UUID. The script seeds a private invitation, reads the sign-in code from Mailpit, and checks the saved zero immediately and after relaunch. It also checks the host summary and completion activity, then accepts a request and removes the friendship through the signed API while the corresponding native directories stay open. It verifies recipient eligibility at each stage. Tear down the disposable stack when finished. Qualify handset push delivery using the signed release procedure. [Mobile verification evidence](docs/adr/done/mobile-rehearsal-evidence.md#test-harness-verification--8-december-2026) · [Handset checks](docs/runbooks/android-push-release-check.md#private-beta-release)

## Architecture decisions and performance testing

For API and backend operations, start with the [backend operations index](docs/runbooks/README.md). It separates the existing persistent k3d beta, fresh native K3s workstation installs, isolated rehearsals and cloud cutover.

Prepare the signed Android candidate and Helm bundle on the Mac, then commission the Amsterdam workstation using the [invite-only release checklist](docs/adr/done/0012-workstation-invited-release.md). For database setup, Helm deployment, unattended emulator checks, physical Android FCM delivery, Google Play review and the deferred Apple checklist, follow the [workstation commissioning ADR](docs/adr/done/0013-workstation-acceptance-and-store-review.md).

The [invited beta architecture](ARCHITECTURE_REVIEW.md#persistent-workstation-for-invited-and-public-releases) follows a request from Cloudflare to the workstation, shows Helm and secret ownership, and accounts for CPU, RAM, GPU and storage across the live and rehearsal clusters. [Infrastructure security audit](docs/public-beta-security-review.md#invited-workstation-infrastructure-review--28-november-2026) · [Editable diagrams](docs/diagrams/README.md) · [Chart site settings](docs/runbooks/application-chart.md)

The [workstation benchmark runbook](docs/runbooks/workstation-benchmarks.md#single-api-compose-control) covers the Mac Compose control, one then two native MacBook API processes using Linux infrastructure, and the matched one- and two-pod Linux measurements. It includes private networking, staged load, real versus fixture moderation and fault recovery. The [architecture diagrams](ARCHITECTURE_REVIEW.md) show the client, storage and database routes for all three placements. The [architecture decisions](docs/adr/README.md) record the release criteria.

For a database upgrade, check the ballot-to-recipient preflight and the documented delete behavior. [PostgreSQL model and upgrade](docs/adr/done/0007-relational-integrity-and-deletion.md) · [Invite-only beta review](docs/workstation-beta-review.md)

## Private beta mobile releases

Build the signed Android workstation APK for the invited cohort and verify an in-place upgrade before sharing the versioned download and checksum through Cloudflare. The APK uses the existing invite-only API and sign-in origins. Firebase push configuration is required in the artifact. Delivery also requires device permission and the tester's explicit opt-in. Qualify handset delivery and store builds separately. [Build and handset checks](docs/runbooks/android-push-release-check.md#private-beta-release) · [Cloudflare distribution](docs/runbooks/android-push-release-check.md#share-the-verified-android-apk)

Signed Android release records include the [build 27 dependency update](docs/releases/android-0.1.25.md), [build 28 appeal rehearsal](docs/releases/android-0.1.26.md) and [build 29 creator notifications](docs/releases/android-0.1.27.md).

## Configure store builds

Use `live-store` for the closed Play track and TestFlight, and promote the tested store artifacts on the same workstation. The registration operator can open or close public sign-up independently. [Store promotion checklist](docs/adr/todo/0014-promote-the-running-workstation.md)

- Set `RATING_INSTALL_URL` to an HTTPS page with links to both stores and set a monitored `RATING_SUPPORT_EMAIL` for each hosted profile. Use the same HTTPS origin for `RATING_PUBLIC_URL` and `EXPO_PUBLIC_API_URL`. The public support, privacy, terms, and account deletion pages live at `/support`, `/privacy`, `/terms`, and `/delete-account`.
- Set `RATING_IOS_APP_ID` to the Apple Team ID followed by the matching iOS bundle ID. Set `RATING_ANDROID_PACKAGE_ID` to the matching Android application ID and `RATING_ANDROID_CERT_SHA256` to the colon-delimited SHA-256 fingerprint of the app signing certificate. If Play App Signing is in use, take the fingerprint from the app signing certificate in Play Console. Serve `/.well-known/apple-app-site-association` and `/.well-known/assetlinks.json` directly over HTTPS. Both app profiles derive their associated host from `EXPO_PUBLIC_API_URL`. [Android App Links setup](https://developer.android.com/training/app-links/configure-assetlinks)
- Verify the configured moderation policy with a flagged image and a service outage. The invited workstation publishes both cases and records evidence. Enforced profiles withhold publication.
- Register both release application IDs in Firebase. Upload the matching APNs key and supply `GoogleService-Info.plist` and `google-services.json` as the EAS file variables `GOOGLE_SERVICES_IOS` and `GOOGLE_SERVICES_ANDROID`. Set `RATING_PUSH_ENABLED=true` on API instances. On the dedicated sender, select `SPRING_PROFILES_ACTIVE=dev` or `prod`, set `RATING_PUSH_WORKER_ENABLED=true` and `RATING_FIREBASE_PROJECT_ID`, and provide Google Application Default Credentials with FCM permission. Verify push on signed Android and iPhone builds before distribution. [Mobile push release procedure](docs/runbooks/android-push-release-check.md#private-beta-release) [Firebase iOS setup](https://firebase.google.com/docs/cloud-messaging/ios/get-started) · [Firebase Android setup](https://firebase.google.com/docs/cloud-messaging/android/get-started) · [Firebase Admin credentials](https://firebase.google.com/docs/admin/setup)
- Verify live email, account deletion, camera access, and signed Universal Links and App Links before sending builds to reviewers. See [store copy, disclosure and review notes](apps/mobile/store/README.md).

Configure `RATING_REDIS_URL` for both processes and a primary-routed `RATING_JDBC_URL` for the sender. Redis wakes senders. PostgreSQL resolves eligible installations and retains pending intents and retries through an outage. A worker failure after Firebase accepts a message can lead to a second alert with the same logical dispatch ID. [Worker configuration and rollout](docs/adr/done/0005-push-notification-service.md#deployment-recovery-and-scaling)

### Support and moderation

The invited-workstation code collects automated observations and user reports. The owner desktop groups reports about the same target and brings threats and unauthorized photo reports to the top. An allowlisted reviewer must be available to triage reports before the cohort expands. [Moderator desktop](apps/moderation/README.md#review) · [Beta rollout](docs/runbooks/application-chart.md#invited-workstation-moderation)

Monitor the configured support inbox and the in-app report queue. Investigate reports about appearance scoring, bullying, unauthorized photos, or other prohibited content. The existing single-owner mode accepts an allowlisted account with a signed email-code session. Other deployments require a Kratos `aal2` session. The owner can inspect model observations at `GET /v1/moderation/flags` and open a case from the desktop. An authorized reviewer reads `GET /v1/moderation/reports/page` and resolves a report with `PATCH /v1/moderation/reports/{id}`. Use `{"action":"DISMISS"}` when a report does not establish a violation or `{"action":"REMOVE"}` to apply the relevant removal or suspension. Keep private content and credentials out of email and logs.

For an emailed deletion request, confirm control of the address on the account. When the user can access the app, guide them to the fresh-code deletion flow. Otherwise, locate the verified identity's UUID in the private identity console. An allowlisted moderator with MFA can call `DELETE /v1/moderation/accounts/{id}` for that UUID. The backend records the operator, revokes access and queues the same photo and identity cleanup used by in-app deletion. Confirm completion once the job has a `completed_at` timestamp in `account_deletions`. Keep encrypted backups for 30 days and moderation reports for 90 days after submission.

The API checks the title and 1–10 nonblank questions on direct round creation and before reserving a round upload. On ballot submission it loads the round’s ordered question IDs once, checks for exactly one integer from 0 to 5 per ID, and reuses the order for score storage and totals. Validation adds no separate count query. An identical retry returns the saved ballot.

The mobile app revalidates a focused closed round every 15 seconds and hides private content when its 30-second authorization window expires. A send supports up to 100 active recipients per round. Friends, requests, groups, blocks, templates, notifications and round history support server-side search and cursor paging. PostgreSQL stores round summaries and Activity. Firebase can deliver event notifications when enabled. [Privacy and list sizes](docs/adr/done/0004-closed-round-privacy-and-beta-capacity.md) · [Beta capacity gates](docs/adr/in-progress/0001-workstation-beta-and-performance-testing.md#public-beta-release-gate)

## Backup retention

After restoring a logical backup at schema V26 or later, keep all API writers and notification workers stopped. Set `RESTORED_DATABASE` to the restored primary database and run the command below with its schema name before applying new writes. It resolves pending intents against the backup’s original registrations and prepares surviving registrations for new events. Then reconcile consent changes, session revocations and account deletions since the backup, and review possible replay of sends already accepted before restarting workers. Physical backup recovery retains the existing transaction history. [Push recovery details](docs/adr/done/0005-push-notification-service.md#deployment-recovery-and-scaling)

```sh
psql -X -d "${RESTORED_DATABASE:?set the restored database}" -v schema=howuliking -f scripts/restore-push-audience.sql
```

The mobile app keeps unfinished round photos on the device. iOS excludes the app's Documents directory from backup, and Android disables app backup. On upgrade, the app keeps both prepared JPEGs for each pending round in their original locations so background transfers can resume. It removes abandoned avatar preparations at startup. New avatar preparations use the app cache.

Android and iOS release builds include crash reporting. Turn on **Crash reports** in **Settings and privacy → Diagnostic sharing** to start capture on that installation. The first upgrade from a build that saved consent in ordinary preferences requires a fresh opt-in. Later in-place upgrades keep the choice. Devices with older builds that omitted the crash project need an app update. [Release verification](docs/runbooks/android-push-release-check.md#mobile-crash-reporting)

At schema V29 and later use the application and Umami logical backup wrappers, which exclude raw product analytics. Keep both exporters and dashboard access closed during recovery and reconcile from the current authoritative choices before enabling them. [Analytics backup and restore](docs/runbooks/umami.md#backup-and-restore-rehearsal)

On Hetzner, store encrypted backups in a dedicated directory. Back up PostgreSQL, the identity store, and photo storage. Keep any credentials needed to decrypt or restore them in separate secret storage. Name each completed encrypted archive `howuliking-PROFILE-YYYY-MM-DDTHH-mm-ssZ.tar.age` with the `dev` or `prod` profile and its UTC creation time. Verify the backup and a restore before scheduling `node scripts/prune-backups.mjs BACKUP_DIRECTORY` daily. Use `--dry-run` to review the 30-day cutoff. Apply the same retention to offsite copies and monitor backup and prune failures.

## Auth policy and incident runbook

Local Kratos uses RS256, 15-minute JWTs, 30-day provider sessions, and 10-minute email codes. Spring requires a code used in the last five minutes for account deletion. Online mobile sign-out revokes the signed session ID at the API and the provider. Tokens without a session ID and sessions revoked only at Kratos can remain usable until the JWT expires, including Spring Security's clock tolerance. Deleted and suspended accounts are denied by the API even when the JWT remains valid. [Spring JWT timestamp validation](https://docs.spring.io/spring-security/reference/servlet/oauth2/resource-server/jwt.html#oauth2resourceserver-jwt-validation)

The mobile app persists the Kratos session credential in Expo SecureStore and keeps the API JWT in memory. On iOS the app keeps a non-secret installation marker in backup-excluded AsyncStorage. The first upgrade from a build without that marker and every reinstall require a fresh sign-in. Later in-place updates keep the saved session.

For Hetzner, provision separate identity stores, signing keys, SMTP settings, and public auth origins for each deployed profile. Use the pinned local Kratos configuration as the starting point. Use production credentials and a dedicated Kratos PostgreSQL database and login, and run outside development mode. Set the Kratos public base URL and Spring `RATING_JWT_ISSUER` to the same exact HTTPS issuer, including the trailing slash. Serve only public JWK material from `RATING_JWT_JWKS` and configure `RATING_JWT_SIGNING_ALGORITHMS` to match. Give Kratos alone access to the private signing keys. Keep the admin listener private behind an HTTPS proxy that validates the backend bearer credential and restricts access to the backend network. The local admin listener relies on loopback. Keep deployed app links, email delivery, and issuer/JWKS verification in the release gate.

- **Affected session or account.** Use Kratos session logout for one current session or revoke sessions through the private Kratos admin API. Verify that revoked sessions cannot mint JWTs. For urgent account-wide API denial, an allowlisted moderator with MFA can resolve an account report with `REMOVE`. Confirm denial with an otherwise valid JWT.
- **Routine signing-key rollover.** Publish the standby public key, then activate its private key in Kratos. Check that Spring accepts a token signed by each key. After the final old token's lifetime plus clock tolerance has elapsed, remove the old public key and verify the key set served to every instance.
- **Compromised signing key.** Restrict authenticated traffic at ingress, block direct access, activate a safe key, and remove the compromised public key from the trusted JWKS. Confirm JWKS cache invalidation and restart all API instances. Reopen traffic after every instance returns `401` for a still-valid probe signed by the old key and accepts a replacement token.

Use the checked-in Kratos claims mapper for hosted JWT issuance, including `sid` and `session_end`. Set `Cache-Control: private, no-store` at hosted auth ingress and bypass caching for authentication routes. The pinned Kratos version omits `no-store` on successful code registration and sign-in. Before releasing, use synthetic accounts to verify the response header on registration, sign-in, and JWT issuance through ingress, and verify that online sign-out immediately denies an already-issued API JWT. In the built iOS app, verify that AsyncStorage is excluded from backup. In the Android release artifact, verify that SecureStore preferences are excluded from legacy backup, cloud backup, and device transfer. Check ingress, Kratos, Spring, device, and crash logs for redaction of credentials and auth payloads.

Record the environment, build ID, public key IDs, timestamps, request IDs, and pass/fail results in the [release checklist](TODO.md). Keep the probes in memory and omit credentials, JWT claims, account identifiers, and raw SDK responses from the evidence.
