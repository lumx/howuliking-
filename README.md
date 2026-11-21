# how u liking?

A private game for friends on iPhone and Android. Share a photo from a moment you hosted, ask friends to rate it from 0 to 5, and watch scores update as they vote.

## Run locally

Use Java 25, Node.js 22.13 or newer, pnpm 12, and Podman with a Compose provider. Use Xcode and the iPhone Simulator for iOS. For Android, install Android Studio, an Android phone emulator, Android SDK platform tools with `adb` on your PATH, and the SDK requested by Gradle. Start your Podman machine on macOS before bringing up the local services.

1. Copy [`.env.example`](.env.example) to `.env` and [`apps/mobile/.env.example`](apps/mobile/.env.example) to `apps/mobile/.env` if the files do not exist. The defaults run on this Mac. Replace any existing remote auth overrides with the local settings in the examples.
2. Install dependencies, start PostgreSQL, S3Mock, and the local auth services, and generate the API client.

   ```sh
   pnpm install --frozen-lockfile
   ./scripts/dev up
   ./scripts/dev auth:up
   ./scripts/dev api:generate
   ```

3. Run the backend in one terminal and build the local app in another.

   ```sh
   ./scripts/dev backend local
   ```

   ```sh
   ./scripts/dev ios local
   ```

   For Android, boot a phone emulator before running the command below. It forwards the local API and auth ports to the emulator.

   ```sh
   ./scripts/dev android local
   ```

Create a test account or sign in using a synthetic email address. Read the code in the [local Mailpit inbox](http://127.0.0.1:18025). The local auth ingress serves Kratos on port 4433 and sets `Cache-Control: no-store` on its responses. Spring account cleanup uses the Kratos admin listener on port 4434. Both ports bind to loopback. `./scripts/dev auth:down` stops the auth stack and keeps the local identity volume. Generated signing keys live in the ignored `.data/auth` directory.

The local iOS profile generates a simulator-only Keychain entitlement. If you have a generated iOS project from an earlier checkout, refresh it with `APP_PROFILE=local pnpm --filter @howuliking/mobile exec expo prebuild --platform ios` before rebuilding the simulator app.

Use `./scripts/dev mobile:doctor [ios|android]` to check local services and simulator connectivity, and `./scripts/dev mobile:relaunch {ios|android} [simulator-id]` to restart the app while keeping its data. On Android, `./scripts/dev android:ports [emulator-serial]` restores local port forwarding without rebuilding.

For a release-mode check without Metro, run `./scripts/dev ios:release [simulator-udid]` to build and install on a booted iOS simulator. On Android, run `./scripts/dev android:apk`, then `./scripts/dev android:install [emulator-serial]`. The local APK uses the emulator ABI and lives in `.dev/mobile/android-local.apk`. Use `--offline` when Gradle dependencies are cached and `--prebuild` when Android native Expo settings change.

Local builds leave push delivery off. Notification preferences and the Activity feed still work. Local backend logs rotate under `backend/.data/logs/backend.log`. To surface errors only in the terminal while keeping the full application log:

```sh
set -o pipefail
./scripts/dev backend local 2>&1 | awk '/(^\[ERROR\]|[[:space:]]ERROR[[:space:]])/ { print; fflush() }'
```

API failures include an `X-Request-ID` header. Controller failures and Spring Security denials include the same ID in the Problem Details body. Hosted application logs use Spring Boot’s structured JSON format.

The local backend stores photos in the `howuliking-local` bucket at `http://127.0.0.1:9090` using dummy credentials. S3Mock keeps objects in a named Podman volume across `./scripts/dev down` and `./scripts/dev up`. The backend serves photos through the authenticated media endpoint.

For a checkout with legacy local photos, stop Spring before switching storage. Copy each legacy UUID-named JPEG into the bucket using the same filename as its object key and `image/jpeg` as its content type. Download and compare the copies before starting Spring. Retain the source files.

### Review the local app

Both review builds use the local services above. Android needs `adb reverse` for ports 8080 and 4433, which `./scripts/dev android local` sets up. Use [Mailpit](http://127.0.0.1:18025) for the latest sign-in code for each test account.

```sh
node scripts/test-local-auth.mjs --seed-review
```

The command prints local host, voter, and outsider addresses plus links to a round with a saved ballot and a round still open for voting. It leaves the synthetic accounts and rounds available for sign-in and never prints login codes.

1. Sign in as the seeded host or voter using a fresh Mailpit code. Close and reopen each app to check session restore. As the voter, open **Karaoke playlist** in **Profile → Your activity** to see a saved ballot and **Last song of the night** in **Home → To vote** to try voting.
2. As host, take or choose a photo, save and select a template, and send a new round to the voter. Open its link as the outsider and check that it shows an unavailable screen. The seed command sets up the friendship. To test friend requests, register two new synthetic accounts.
3. As voter, open the new round from **Home → To vote** or the **Notifications** bell, submit scores including a zero, and reopen the saved ballot from **Profile → Your activity**. Check the host's results in **Home → My rounds**. Use **More** to report the round and **Friends → Options** to report or block the other account. Check that blocking revokes access to the shared round.
4. Use a disposable account to read the terms during setup, try the public [deletion page](http://127.0.0.1:8080/delete-account), and check **Profile → Settings and privacy → Delete account** with a fresh Mailpit code.

Flyway creates the `howuliking` schema on startup and connects directly to PostgreSQL at `127.0.0.1:5437`. The app uses PgDog at `127.0.0.1:6432`. Both point to the same local PostgreSQL instance. If you change local credentials to include URL-reserved characters, set `RATING_PGDOG_UPSTREAM_URL` with those characters percent-encoded. Use `./scripts/dev status` and `./scripts/dev logs` to inspect the stack. `./scripts/dev down` stops the services and keeps the data volume. Once the development app is installed, `./scripts/dev mobile local` starts Metro.

## Photo uploads and storage

The app resizes and compresses images to JPEG on the device and removes location metadata before upload. It prepares two images for a round and one for a profile picture. The minimum resolution is 80 px per edge.

| Image | Maximum dimensions | Maximum size | Used for |
| --- | --- | --- | --- |
| Round detail | 1440 px per edge, original aspect ratio | 600 KiB | Ballots and round details |
| Round thumbnail | 160 × 160 px | 32 KiB | Home feed rows |
| Profile picture | 256 × 256 px | 96 KiB | The owner's profile and accepted friends' views |

The backend validates the prepared files, screens them when moderation is enabled, and stores the accepted bytes in private object storage. Round thumbnails are stored alongside detail images so another device can fetch the smaller variant. Older rounds with one stored image use that image for both views. Use the [OpenAPI contract](backend/openapi/openapi.yaml) for multipart fields and retries.

The media endpoint checks access on every fetch and returns `Cache-Control: no-store, private`. The app clears its temporary display files when the screen loses focus or the app goes into the background. It fetches images again on focus or resume. Saving profile text alone preserves the current picture. An explicit removal clears it, and an expired upload can be retried with the selected photo.

Unattached uploads become eligible for cleanup after one day. Cleanup marks them unavailable and releases the upload key before deleting the objects. Failed deletions are retried. Account deletion revokes media access immediately and schedules removal of both round variants and profile pictures.

## Environment profiles

| Profile | Backend | Expo |
| --- | --- | --- |
| `local` | Default. Podman PostgreSQL, Kratos, Mailpit, and S3Mock. | Local development client with app ID `com.howuliking.app.local`. Uses `apps/mobile/.env` and defaults to `http://localhost:8080`. |
| `dev` | Deployment-only PostgreSQL, Kratos, private S3-compatible object storage, AWS Rekognition, and Firebase Cloud Messaging. | Internal build with app ID `com.howuliking.app.dev`. EAS reads the `preview` environment. |
| `prod` | Same integrations as dev, with separate production resources and credentials. | Store build with bundle ID `com.howuliking.app`. EAS reads the `production` environment. |

For a hosted backend, set `SPRING_PROFILES_ACTIVE=dev` or `SPRING_PROFILES_ACTIVE=prod` on the same container image. Use local fixtures when verifying these profiles on your Mac. These profiles require `RATING_JDBC_URL`, `RATING_DB_USER`, `RATING_DB_PASSWORD`, `RATING_JWT_ISSUER`, `RATING_PUBLIC_URL`, `RATING_JWT_JWKS`, `RATING_AUTH_ADMIN_URL`, and `RATING_AUTH_ADMIN_TOKEN` for that environment. Configure AWS credentials for Rekognition through the deployment environment.

### Database connections

Java 25 virtual threads handle blocking servlet requests. Spring Boot manages Hikari with up to eight connections per app instance (`RATING_DB_POOL_SIZE`) and zero minimum idle. Hikari and the example PgDog configs each allow three seconds for pool checkout. The app's JDBC socket read timeout is eight seconds (`RATING_DB_SOCKET_TIMEOUT_SECONDS`). PgDog pools PostgreSQL server connections, with up to eight per database/user pair in the local config. Keep the combined connection budget below the provider limit with capacity left for Flyway and operations. Readiness checks run a query through the application pool and require the primary.

Set `RATING_UPLOAD_DB_SLOTS` to the same value on all app instances. Its default is four. PostgreSQL enforces this limit across instances while uploads hold a primary connection during object writes. Keep the limit below PgDog's primary pool capacity for the application user so voting and other API requests have room to run during slow uploads. Run Flyway against the direct primary before starting a new application version.

Hosted beta can start with `RATING_JDBC_URL` pointing directly at the primary. To use PgDog, adapt [the hosted example](config/pgdog/hosted.example.toml), supply `users.toml` through secret storage, and point `RATING_JDBC_URL` to the private PgDog listener. Enable verified TLS on both connections and set `RATING_MIGRATION_JDBC_URL` to the direct primary JDBC URL. The example supports adding a managed replica. Authorization, writes, media access, and live results use the primary. PgDog can route an explicit read-only transaction to a replica even with `prefer_primary`, so transactions that read permissions or freshly committed data use the default transaction access mode. Reserve `/* pgdog_role: replica */` for queries that can tolerate lag, such as offline reports. Verify replay lag and failover in hosted `dev` before enabling replica queries. [PgDog routing](https://docs.pgdog.dev/features/load-balancer/manual-routing/) · [Read-only transactions](https://docs.pgdog.dev/features/load-balancer/transactions/)

### Hosted photo storage

Use separate private object storage buckets and server-side credentials for `dev` and `prod`. Set `RATING_STORAGE_ENDPOINT` to the regional HTTPS origin, `RATING_STORAGE_REGION` to the bucket region, and provide `RATING_STORAGE_BUCKET`, `RATING_STORAGE_ACCESS_KEY`, and `RATING_STORAGE_SECRET_KEY`. For Hetzner Falkenstein, the endpoint is `https://fsn1.your-objectstorage.com` and the region is `fsn1`. Hosted requests use the bucket name in the hostname. Set `RATING_MODERATION_REGION` independently for AWS Rekognition. It defaults to `eu-central-1`. [Hetzner S3 configuration](https://docs.hetzner.com/storage/object-storage/getting-started/using-s3-api-tools/)

Hosted backend URLs for the public site, Kratos admin proxy, storage, JWT issuer, and JWKS must use HTTPS. The backend container requires exactly one hosted profile. Photo uploads share a PostgreSQL-backed limit of 10 attempts per account per minute. Clients that hit the limit receive HTTP 429 with a `Retry-After` header.

Older builds send a single file. The prepared round upload requires a kind and a thumbnail. Coordinate the backend rollout with updated mobile builds, or support the older upload format if those builds need to stay active.

Mobile photo uploads have a 45-second request deadline. A hosted round upload makes two moderation calls and two storage writes in sequence, each with an eight-second timeout. Other mobile API requests use a 20-second deadline. An upload is subject to both the shared limit and a per-instance limit of half its Hikari pool, rounded down to a minimum of one. A busy upload returns a retryable `503`. A retry after an uncertain response reuses the original upload key.

In EAS, set HTTPS URLs for `EXPO_PUBLIC_API_URL` and `EXPO_PUBLIC_AUTH_URL` separately for `preview` and `production`. Run `eas build --platform ios --profile dev` or `eas build --platform ios --profile prod` from `apps/mobile`. Store only public client settings in Expo.

Use the `local` profile for day-to-day Xcode and Metro work. Release-profile commands skip local Expo dotenv files. Regenerate the iOS project after an Expo SDK upgrade or before switching profiles with `APP_PROFILE=local pnpm --filter @howuliking/mobile exec expo prebuild --clean --platform ios`. Substitute the target profile and set `EXPO_NO_DOTENV=1` for dev or prod. This replaces the generated iOS directory.

## Verify

```sh
./scripts/dev check
```

This regenerates the API client, runs Spring integration tests against disposable PostgreSQL and S3Mock containers, and runs the Expo type check and mobile unit tests. On macOS, start the Podman machine before running checks. The launcher uses `/var/run/docker.sock` when present and discovers the Podman machine socket when the standard socket is absent. An explicit `DOCKER_HOST` takes precedence.

Edit [`backend/openapi/openapi.yaml`](backend/openapi/openapi.yaml) to change mobile endpoints. Maven generates Java interfaces and DTOs during the backend build. `./scripts/dev api:generate` also generates the TypeScript Fetch client consumed by `apps/mobile`. Flyway migrations live under `backend/src/main/resources/db/migration`.

With local Kratos, Mailpit, and Spring running on the default ports, run `node scripts/test-local-auth.mjs` to exercise real email codes, verified address changes, signed-token validation, protected round images and profile pictures, upload retries, session revocation, and deletion using synthetic accounts.

The November 20, 2026 local media check passed with 31 backend tests, 18 mobile tests, TypeScript checking, the signed smoke test, and a disposable V17-to-V18 database upgrade. The iPhone release build passed revocation on resume. The Android release build kept the selected profile photo through an expired upload and saved it on retry.

## Configure store builds

- Set `RATING_INSTALL_URL` to an HTTPS page with links to both stores and set a monitored `RATING_SUPPORT_EMAIL` for each hosted profile. Use the same HTTPS origin for `RATING_PUBLIC_URL` and `EXPO_PUBLIC_API_URL`. The public support, privacy, terms, and account deletion pages live at `/support`, `/privacy`, `/terms`, and `/delete-account`.
- Set `RATING_IOS_APP_ID` to the Apple Team ID followed by the matching iOS bundle ID. Set `RATING_ANDROID_PACKAGE_ID` to the matching Android application ID and `RATING_ANDROID_CERT_SHA256` to the colon-delimited SHA-256 fingerprint of the app signing certificate. If Play App Signing is in use, take the fingerprint from the app signing certificate in Play Console. Serve `/.well-known/apple-app-site-association` and `/.well-known/assetlinks.json` directly over HTTPS. Both app profiles derive their associated host from `EXPO_PUBLIC_API_URL`. [Android App Links setup](https://developer.android.com/training/app-links/configure-assetlinks)
- Give the backend AWS credentials with permission for Rekognition image moderation.
- The first public beta uses PostgreSQL-backed Activity with Firebase push disabled. Omit the Firebase service files from this build.
- To enable push in a later build, register its bundle ID and application ID in Firebase. Upload the matching APNs key and supply `GoogleService-Info.plist` and `google-services.json` as the EAS file variables `GOOGLE_SERVICES_IOS` and `GOOGLE_SERVICES_ANDROID`. Set `RATING_PUSH_ENABLED=true` and `RATING_FIREBASE_PROJECT_ID` on the backend and provide Google Application Default Credentials with FCM permission. Verify live push before releasing a push-enabled build. [Firebase iOS setup](https://firebase.google.com/docs/cloud-messaging/ios/get-started) · [Firebase Android setup](https://firebase.google.com/docs/cloud-messaging/android/get-started) · [Firebase Admin credentials](https://firebase.google.com/docs/admin/setup)
- Verify live email, account deletion, camera access, and signed Universal Links and App Links before sending builds to reviewers. See [store copy, disclosure and review notes](apps/mobile/store/README.md).

When running push workers separately, keep `RATING_PUSH_ENABLED=true` on API instances so they enqueue notifications, and set `RATING_PUSH_WORKER_ENABLED=false` there. Workers running with both flags enabled claim deliveries in PostgreSQL. A worker failure after Firebase accepts a message can lead to a retry. Activity stays available in PostgreSQL with push disabled.

### Support and moderation

Monitor the configured inbox and the in-app report queue. Investigate reports about appearance scoring, bullying, unauthorized photos, or other prohibited content. An allowlisted moderator using a Kratos `aal2` session reads `GET /v1/moderation/reports` and resolves a report with `PATCH /v1/moderation/reports/{id}`. Use `{"action":"DISMISS"}` when a report does not establish a violation or `{"action":"REMOVE"}` to apply the relevant removal or suspension. Keep private content and credentials out of email and logs.

For an emailed deletion request, confirm control of the address on the account. When the user can access the app, guide them to the fresh-code deletion flow. Otherwise, locate the verified identity's UUID in the private identity console. An allowlisted moderator with MFA can call `DELETE /v1/moderation/accounts/{id}` for that UUID. The backend records the operator, revokes access and queues the same photo and identity cleanup used by in-app deletion. Confirm completion once the job has a `completed_at` timestamp in `account_deletions`. Keep encrypted backups for 30 days and moderation reports for 90 days after submission.

Foreground polling refreshes scores using conditional HTTP requests. Firebase delivers event notifications, such as an invitation or the first ballot. PostgreSQL stores the round summary and notification queue.

## Backup retention

On Hetzner, store encrypted backups in a dedicated directory. Back up PostgreSQL, the identity store, and photo storage. Keep any credentials needed to decrypt or restore them in separate secret storage. Name each completed encrypted archive `howuliking-PROFILE-YYYY-MM-DDTHH-mm-ssZ.tar.age` with the `dev` or `prod` profile and its UTC creation time. Verify the backup and a restore before scheduling `node scripts/prune-backups.mjs BACKUP_DIRECTORY` daily. Use `--dry-run` to review the 30-day cutoff. Apply the same retention to offsite copies and monitor backup and prune failures.

## Auth policy and incident runbook

Local Kratos uses RS256, 15-minute JWTs, 30-day provider sessions, and 10-minute email codes. Spring requires a code used in the last five minutes for account deletion. Online mobile sign-out revokes the signed session ID at the API and the provider. Tokens without a session ID and sessions revoked only at Kratos can remain usable until the JWT expires, including Spring Security's clock tolerance. Deleted and suspended accounts are denied by the API even when the JWT remains valid. [Spring JWT timestamp validation](https://docs.spring.io/spring-security/reference/servlet/oauth2/resource-server/jwt.html#oauth2resourceserver-jwt-validation)

The mobile app persists the Kratos session credential in Expo SecureStore and keeps the API JWT in memory. On iOS the app keeps a non-secret installation marker in backup-excluded AsyncStorage. The first upgrade from a build without that marker and every reinstall require a fresh sign-in. Later in-place updates keep the saved session.

For Hetzner, provision separate identity stores, signing keys, SMTP settings, and public auth origins for each deployed profile. Use the pinned local Kratos configuration as the starting point. Use production credentials and a persistent identity store, and run outside development mode. Set the Kratos public base URL and Spring `RATING_JWT_ISSUER` to the same exact HTTPS issuer, including the trailing slash. Serve only public JWK material from `RATING_JWT_JWKS` and configure `RATING_JWT_SIGNING_ALGORITHMS` to match. Give Kratos alone access to the private signing keys. Keep the admin listener private behind an HTTPS proxy that validates the backend bearer credential and restricts access to the backend network. The local admin listener relies on loopback. Keep deployed app links, email delivery, and issuer/JWKS verification in the release gate.

- **Affected session or account.** Use Kratos session logout for one current session or revoke sessions through the private Kratos admin API. Verify that revoked sessions cannot mint JWTs. For urgent account-wide API denial, an allowlisted moderator with MFA can resolve an account report with `REMOVE`. Confirm denial with an otherwise valid JWT.
- **Routine signing-key rollover.** Publish the standby public key, then activate its private key in Kratos. Check that Spring accepts a token signed by each key. After the final old token's lifetime plus clock tolerance has elapsed, remove the old public key and verify the key set served to every instance.
- **Compromised signing key.** Restrict authenticated traffic at ingress, block direct access, activate a safe key, and remove the compromised public key from the trusted JWKS. Confirm JWKS cache invalidation and restart all API instances. Reopen traffic after every instance returns `401` for a still-valid probe signed by the old key and accepts a replacement token.

Use the checked-in Kratos claims mapper for hosted JWT issuance, including `sid` and `session_end`. Set `Cache-Control: private, no-store` at hosted auth ingress and bypass caching for authentication routes. The pinned Kratos version omits `no-store` on successful code registration and sign-in. Before releasing, use synthetic accounts to verify the response header on registration, sign-in, and JWT issuance through ingress, and verify that online sign-out immediately denies an already-issued API JWT. In the built iOS app, verify that AsyncStorage is excluded from backup. In the Android release artifact, verify that SecureStore preferences are excluded from legacy backup, cloud backup, and device transfer. Check ingress, Kratos, Spring, device, and crash logs for redaction of credentials and auth payloads.

Record the environment, build ID, public key IDs, timestamps, request IDs, and pass/fail results in the [release checklist](TODO.md). Keep the probes in memory and omit credentials, JWT claims, account identifiers, and raw SDK responses from the evidence.
