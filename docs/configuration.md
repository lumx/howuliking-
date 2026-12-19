# Configuration

Spring reads settings at startup. Expo embeds public settings at build time. For a running site, check the installed release and private overrides. Use the links below for source defaults.

## Choosing a profile

The [launcher](../scripts/dev) selects an explicit argument, then `SPRING_PROFILES_ACTIVE` or `APP_PROFILE`, then `local`. Match the issuer, keys, database, storage, app identity and origins within each environment.

| Profile | Spring | Expo |
| --- | --- | --- |
| `local` | [Workstation Compose](../compose.yaml) with synthetic data, Kratos, Mailpit, S3Mock and fixture push | `.local` app ID suffix, `howuliking-local` scheme, loopback HTTP |
| `dev` | [Deployed settings](../backend/src/main/resources/application-deployed.yaml) and [dev override](../backend/src/main/resources/application-dev.yaml) | `.dev`, `howuliking-dev`, HTTPS. The `workstation` build targets the invited site. |
| `prod` | Deployed settings with production identity | `com.howuliking.app`, `howuliking`, HTTPS. [Live store](adr/todo/0014-promote-the-running-workstation.md) keeps the persistent site and server-controlled admission. |

Root [dotenv](../.env.example) is sourced as shell assignments by the local backend launcher and can override inherited values. Local [mobile dotenv](../apps/mobile/.env.example) belongs in `apps/mobile`. Set `EXPO_NO_DOTENV=1` for direct Expo commands with hosted profiles. Use synthetic values for development. Reserve Hetzner, live credentials and distribution signing for explicit release work.

## Isolated rewrite settings

Mobile builds use the V2 group, template visibility and interaction operations. Both profiles use the [same API](runbooks/application-chart.md#v2-api-cutover). Both profiles use the V91 storage layout with [V92 scoring](runbooks/workstation-postgres.md#batched-round-summaries-and-read-replicas). For a synthetic rehearsal, use Spring profiles `local,rewrite` and an explicit `RATING_REWRITE_JDBC_URL` in a fresh disposable project. Supply isolated app credentials through `RATING_DB_USER` and `RATING_DB_PASSWORD`. The pool schema is `howuliking_v2`. Keep the separate workers on the same isolated database and schema. The [rewrite procedure](runbooks/workstation-benchmarks.md#isolated-rewrite) covers the migration runner and grants. Leave the existing release profiles, origins, keys and data alone.

## Backend deployment settings

Start with [API defaults](../backend/src/main/resources/application.yaml), [local overrides](../backend/src/main/resources/application-local.yaml), [deployment validation](../backend/src/main/java/app/howuliking/HostedConfiguration.java) and [secret provisioning](runbooks/production-secrets.md).

| Change | What must stay aligned |
| --- | --- |
| Links | Match `RATING_PUBLIC_URL` to the API hostname, iOS team and bundle ID, Android package and signing fingerprint. [Association files](../backend/src/main/java/app/howuliking/LinkPages.java) open neutral pages. Authorize the signed-in viewer before disclosing content. |
| Store review | Keep `production.storeReview` off by default. It controls the patched login strategy and `RATING_STORE_REVIEW_ENABLED` together. The signed schema determines group membership. [Provisioning and revocation](runbooks/application-chart.md#store-reviewer-access) |
| Identity | Match `RATING_JWT_ISSUER` exactly, including any trailing slash. Verify [signature, audience, expiry and session claims](../backend/src/main/java/app/howuliking/JwtValidationConfiguration.java) against the correct JWKS. Keep Kratos admin credentials private. Require fresh authentication for deletion and for revoking a previous session. Configure `RATING_AUTH_ADMIN_URL` for the [private identity and session routes](runbooks/application-chart.md) and keep the backend token off public origins. [Session handling](../TOKEN_HANDLING_PLAN.md) |
| PostgreSQL | Migrate the direct primary first with `RATING_MIGRATION_JDBC_URL`. Hosted API and moderation worker startup requires `sslmode=verify-full` on the PostgreSQL URL and any Hikari URL override. Local and synthetic development profiles can use disposable databases. Reapply the explicit `scripts/workstation-db grants` allowlist after migrations on the invited workstation. Route writes, authorization, consistent snapshots and read-after-write there. Keep those transactions read/write. Enable replicas only for lag-tolerant reads. Size per-instance Hikari pools separately from the [shared PgDog pool](../config/pgdog/hosted.example.toml). [Readiness](../backend/src/main/java/app/howuliking/HowULikingApplication.java) must verify the primary. |
| Photos | `RATING_STORAGE_ENDPOINT` serves workers. `RATING_STORAGE_UPLOAD_ENDPOINT` must be reachable by clients. Preserve the signed host, path and headers. Use a private bucket per database. [Workstation SeaweedFS](runbooks/application-chart.md#invited-workstation-media) · [Storage policy](adr/done/0002-private-beta-photo-storage.md) |
| Reviewer access | For public beta set `production.moderationWeb.enabled=true` with the dedicated Access team and audience. Map signed reviewer emails to allowlisted UUIDs using `RATING_MODERATION_WEB_REVIEWERS` and `RATING_MODERATOR_IDS` in the private API secret. [Reviewer routing and revocation](../apps/moderation/README.md#public-beta-reviewers) |
| Moderation | The [store beta](runbooks/releases.md#store-beta-photo-checks) sets `RATING_MODERATION_PRE_PUBLISH=true` with single-owner rules. Use the [private ClamAV service](runbooks/application-chart.md#private-photo-scanner), configure all three content providers and disable asynchronous post-publication review and observation-only mode. The [observation profile](adr/done/0015-private-beta-moderation.md) remains available for separate trials. Require MFA for moderators outside the single-owner email-code beta. |
| Push | Check API enqueue, sender mode, [worker configuration](../notification-service/src/main/resources/application.yaml) and Firebase project together. PostgreSQL owns Activity, subscriptions and claims. Redis wakes senders. Preserve Activity when push is off. [Dispatch and restore](adr/done/0005-push-notification-service.md) |

### Personal data exports

Use a separate private, unversioned `RATING_DATA_EXPORT_BUCKET`. Exclude ZIPs from backups and expire objects after seven days as a fallback. Configure `RATING_PRIVACY_MAIL_FROM`, SMTP auth and TLS for the provider. Permit authenticated identity lookup without exposing credential queries. [Worker settings](../privacy-worker/src/main/resources/application.yaml) · [Export, expiry and erasure](runbooks/gdpr-requests.md)

### Worker concurrency and outbound deadlines

`RATING_PHOTO_WORKERS` is per API instance. Each slot handles up to eight due uploads in succession, claiming one at a time. Tune it against CPU, storage latency, moderation capacity and queue age. For isolated OCR trials the image accepts `OCR_INTRA_OP_THREADS` from 1 to 3, default 2. `RATING_PHOTO_POLL_MS` controls the recovery sweep (default 5,000 ms). The API schedules a local wake-up 150 ms after reservation and when retries come due, grouping deadlines into 50 ms windows. Other replicas and restarted workers recover missed work from PostgreSQL. While a transfer is missing, workers check again after 350 ms for the first two seconds, then after one second until age ten seconds, five seconds until age one minute and 30 seconds thereafter. Missing objects do not consume provider retries. Keep provider calls outside transactions. Use expiring primary leases and recheck ownership before publishing or deleting objects. [Photo jobs](../backend/src/main/java/app/howuliking/media/MediaUploadJob.java)

[Outbound timeouts](../privacy-jobs/src/main/java/app/howuliking/OutboundTimeouts.java) use positive milliseconds. SDK deadlines, signed URL expiry and database leases are independent. Verify [SDK binding](../backend/src/test/java/app/howuliking/media/MediaStorageConfigurationTest.java) and recovery with a stalled provider.

The [internal webhook](runbooks/application-chart.md#internal-upload-webhook) is opt-in. The API defaults to loopback when enabled manually. Helm sets `RATING_PHOTO_WEBHOOK_ENABLED`, `RATING_PHOTO_WEBHOOK_BIND`, `RATING_PHOTO_WEBHOOK_PORT` and the Secret reference for `RATING_PHOTO_WEBHOOK_TOKEN`. With callbacks enabled the initial 150 ms wake-up is replaced by a five-second reservation grace period and immediate callback claims. Keep the recovery sweep enabled.

### Workstation Redis

The invited profile keeps its existing connection settings until the owner enables `production.redisTls`. Public admission requires it. Qualify the switch on an isolated release before changing a running site. All Redis clients and the server must switch together.

- Provide the Redis CA as `redis-ca.crt` in `app-db-ca`. The server certificate must cover the service name `redis`. The TLS listener replaces plaintext on port 6379.
- In TLS mode the chart consumes `tls.crt`, `tls.key`, `users.acl` and `redis.conf` from `app-redis`. Omit legacy `requirepass` and inline user definitions. Disable the default user and restrict each named user to its required commands, keys and channels. Use unique URL-safe passwords in the matching `<user>-password` entries. Keep credentials outside chart values.
- To stage TLS credentials independently, set `production.redisTlsSecret=app-redis-tls` and seed that path in OpenBao. The chart renders both ExternalSecrets. With `production.redisTls=false`, the server and exporter still use `app-redis`. Set `production.redisTls=true` after the staged credential and CA are ready. Keep the legacy Secret available for rollback.
- The API uses `api`, the enabled moderation worker uses `moderation` and only the Firebase sender needs `sender`. Restrict `probe` to PING and `metrics` to the required monitoring commands. Verify readiness, application messaging, exporter health and denial of writes by the monitoring and probe users. Check that unauthenticated and plaintext connections fail.

## Mobile build settings and shipped policy

[Expo configuration](../apps/mobile/app.config.ts) resolves [EAS profiles](../apps/mobile/eas.json). Every `EXPO_PUBLIC_*` value is public. Rebuild for changes to native identity, schemes, entitlements, associated domains or Firebase files.

- Set `EXPO_PUBLIC_API_URL` and `EXPO_PUBLIC_AUTH_URL` separately. Use [demo mode](development.md#review-the-local-app) only for UI smoke. Use [signed sessions](development.md#signed-local-smoke) for authorization and keep credentials in SecureStore.
- Drafts, pending round uploads, send receipts and Android picker recovery records use AES-GCM with a device-bound SecureStore key. Earlier records migrate on read when storage is available. If logout cannot save a revocation marker in either secure location, the app warns the user to sign back in before closing.
- Match `GOOGLE_SERVICES_IOS` or `GOOGLE_SERVICES_ANDROID` to the build. Require installation opt-in before OS permission and token collection. Bound registration by session end and 30 days. Revoke affected bindings on logout or deletion. Check eligibility at event time and authorization before delivery. Keep private content out of notifications.
- [Crash reporting](runbooks/android-push-release-check.md#mobile-crash-reporting) requires installation consent. Keep smoke controls off in distributed builds and symbol-upload tokens private. Diagnostics and [product measurement](adr/todo/0006-beta-product-analytics.md) have separate account choices. Verify tap ownership and deduplicate callbacks. Withdrawal rotates the analytics pseudonym and erases linked events in both stores.

## Versioned limits and why they stay in code

| Policy | Source and compatibility checks |
| --- | --- |
| Request limits and paging | [OpenAPI](../backend/openapi/openapi.yaml), [page sizes](../backend/src/main/java/app/howuliking/PageSizes.java) and [body limits](../backend/src/main/java/app/howuliking/RequestBodyLimit.java). Preserve cursor and enum formats across releases. |
| Retries and concurrency | Keep [lock keys](../backend/src/main/java/app/howuliking/RelationshipLocks.java) and [write fingerprints](../backend/src/main/java/app/howuliking/WriteReplay.java) compatible across replicas. Reconcile uncertain writes before repeating them. Check audience deduplication, question order and totals under concurrent sends and votes. |
| Private views | [Client timing](../apps/mobile/src/client-policy.ts) controls polling and retries. The [privacy deadline](adr/done/0004-closed-round-privacy-and-beta-capacity.md#visibility-of-private-round-content) is 30 seconds from the start of the last successful authorization check, even offline. Clear immediately on denial. |
| Media | [JPEG limits and crop contract](media.md) apply across [device preparation](../apps/mobile/src/prepare-photo.ts), [transfer](../apps/mobile/src/photo-uploads.ts) and [server validation](../backend/src/main/java/app/howuliking/media/PreparedJpeg.java). Preserve legacy two-file uploads and resume interrupted jobs. |

## Background work, cleanup and retention

Coordinate [persisted timestamps](adr/done/0007-relational-integrity-and-deletion.md), worker retries and storage lifecycle rules. Check [session revocation](../backend/src/main/java/app/howuliking/SessionRevocations.java), [account cleanup](../backend/src/main/java/app/howuliking/AccountDeletionService.java) and [dispatch expiry](adr/done/0005-push-notification-service.md#firebase-batching-expiry-and-retries) when changing retention.

Friend links expire after seven days. Every minute the privacy maintenance worker removes up to 250 expired unused or unmeasured links and up to 250 expired measured links whose acceptance is older than the [90-day product report window](../scripts/analytics/beta-product-loop.sql). Account erasure removes links involving either participant regardless of age.

Restore matching identity, app and media backups. Reconcile subsequent deletions and withdrawals before reopening access. Exclude raw events and notification receipts from archives. [Backup retention](runbooks/releases.md#backup-retention) · [Umami restore](runbooks/umami.md#backup-and-restore-rehearsal)

The production `api` build omits Tesseract. Use `api-local` for Compose and `api-ocr` for synthetic Helm trials with local OCR. The invited site uses the separate PP-OCR service when enabled. The subscriptions-only sender keeps its primary readiness check and skips Redis initialization and network access. Firebase delivery still requires a Redis URL.

## Observability settings

- Helm uses `tracing.sampleRate` for the API, sender, moderation and privacy workers. Production defaults to 0.1. Set `tracing.senderSampleRate`, `tracing.moderationSampleRate` or `tracing.privacySampleRate` between 0 and 1 to override it, including zero. Alloy can only retain traces it receives.

- [Development tools](development.md#local-observability) use [Compose budgets](../compose.observability.yaml) and the [launcher](../scripts/observability). Use a separate `OBS_SECRETS_DIR` per project.
- Check authenticated [scrape targets](../config/observability/prometheus.yaml), [Alloy sampling](../config/observability/config.alloy) and [alert rules](../config/observability/alerts.yaml). Keep Redis addresses credential-free. Use request IDs for correlation and exclude them from metric labels.
- The existing k3d beta uses `monitoring.betaInfrastructure=true` and `monitoring.umamiBetaSignals=true` with `monitoring.umamiJournalEnvironment` empty. Both file feeds require their [workstation timers](runbooks/README.md#existing-persistent-k3d-beta). Keep the file inputs disabled on other sites.
- The [OpenBao probes](runbooks/workstation-observability.md#openbao-and-credential-health) use the namespace-specific service certificate and `openbao-ca`. Keep the credential store on the regular Service. The headless Service is for internal member discovery and diagnosis. ExternalSecrets refresh every five minutes.
- The [invited site](runbooks/workstation-observability.md) has its own retention, private dashboard access and alert inbox. [Workstation budgets](runbooks/workstation-resource-budget.md) cover shared resources.

## Local topology, build pins and release boundaries

| Workstation loopback | Ports |
| --- | --- |
| [Client-facing](../README.md#connect-a-local-client) | API 8080, Kratos 4433, S3Mock 9090 |
| Private dependencies | PostgreSQL 5437, PgDog 6432, Kratos admin 4434, Mailpit SMTP 1025 and UI 18025, moderation 8000 |
| Optional monitoring | Grafana 3000, Prometheus 9091, Alertmanager 9094, OTLP 4318, GlitchTip 8010 |

Changing a port can affect the issuer, client, readiness probe, [Android reverse maps](../scripts/mobile-debug) and [smoke tests](../scripts/test-local-auth.mjs). See [CI](../.github/workflows/checks.yml), [workspace](../package.json) and [Android builder](../scripts/android-apk) for toolchain pins. The Android builder uses JDK 17 separately from the Java 25 backend.

### Container endpoints

[Compose](../compose.yaml) uses `pgdog:6432`, `redis:6379`, `kratos:4434` and `s3mock:9090` internally. Keep the device upload origin reachable from the client. Both services send enabled traces to Alloy on port 4318.

## Verifying changes

Resolve `pnpm --filter @howuliking/mobile exec expo config --type public --json` for each profile with synthetic hosted inputs. Check identity, scheme, domain and platform flags against Spring. Test fresh and upgraded disposable schemas. For sender changes cover mixed provider outcomes, claim recovery, token rotation, Redis outage and restore. [Verification commands](../README.md#verify)

## How to read the beta numbers

Use the [capacity gate](adr/in-progress/0001-workstation-beta-and-performance-testing.md#public-beta-release-gate) for load and primary recovery, the [workstation procedure](runbooks/workstation-benchmarks.md) to reproduce them and [product targets](../PRODUCT_BRIEF.md#non-functional-requirements) for usability. A workstation result qualifies only the tested placement.
