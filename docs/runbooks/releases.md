# Releases and recovery

The owner manages releases on the workstation. [Check the installed site](README.md#existing-persistent-k3d-beta) before changing it.

## Private beta mobile releases

Build the signed Android workstation APK for the invited cohort and verify an in-place upgrade before sharing the versioned download and checksum through Cloudflare. The APK uses the existing invite-only API and sign-in origins. Firebase push configuration is required in the artifact. Delivery also requires device permission and the tester's explicit opt-in. Qualify handset delivery and store builds separately. [Build and handset checks](android-push-release-check.md#private-beta-release) · [Cloudflare distribution](android-push-release-check.md#share-the-verified-android-apk)

See [Android release records](../releases) for each build’s version, signing evidence and device coverage. [Build 31](../releases/android-0.1.29.md) · [Build 30](../releases/android-0.1.28.md)

## Public admission

Before upgrading or rolling back a site with runtime admission, run `scripts/workstation-admission closed --context k3d-howuliking-beta --namespace howuliking-beta` with the installed context and namespace. Verify closed status. Closing deletes the `app-public-registration` ConfigMap. Keep registration closed during migration, policy changes and recovery, especially before reverting to older admission logic.

1. Run the [media ownership preflight](#media-ownership-preflight), apply migrations through V78 and reapply `config/workstation/moderation-worker.sql` before starting the worker. Readiness requires the new column grant on `hold_for_review`. Review the existing exhausted backlog and retry outstanding cases. Existing observation records do not trigger retroactive holds.
2. Configure a monitored `RATING_SUPPORT_EMAIL`, the controller's `RATING_OPERATOR_NAME` and reviewed `RATING_PRIVACY_DETAILS` covering legal bases by purpose, transfers and safeguards. Verify the rendered pages, mailbox receipt and reply, assisted data export and deletion with synthetic data. Missing details appear as TODOs. Get privacy sign-off before opening.
3. Set `RATING_MODERATOR_IDS` and test MFA with a staffed reviewer. Use the private API over the trusted network with an allowlisted AAL2 session. Under `/v1/moderation/appeals`, GET the queue, GET `{id}` or `{id}/photo` for evidence, POST `{id}` with an outcome of `UPHELD` or `OVERTURNED` and a reason, or POST `{id}/retry` for an exhausted check. Verify denial without MFA. Keep the single-owner browser console disabled and the review API private.
4. In the production site values set `production.publicAdmission`, `production.runtimeAdmission`, `production.observability`, `asyncModeration.enabled` and `asyncModeration.autoRemove` to true. Set `production.alertmanagerRoute` to `staffed`. Disable `production.moderationWeb.enabled`, `production.deferModeration`, `privateBetaModeration.singleOwner` and `privateBetaModeration.observeOnly`. Verify alerts reach the on-call reviewer and exercise failure, retry and restoration. Asynchronous content may be visible before a decision or retry exhaustion. The public worker holds exhausted content through retries until a verdict.
5. Only after service checks and release approval, run the same admission command with `open`. It checks the installed policy and rendered privacy notice before creating the qualified marker. Verify the public status. Invited releases ignore this marker. Close registration before relaxing any settings.

## Media ownership preflight

Before V78, check the direct application primary with a read-only role. Both counts must be zero.

```sql
select count(*) as invalid_active_photos from howuliking.rounds r
where r.status <> 'DELETED' and r.asset_id is not null
  and not exists (select from howuliking.media_assets m where m.owner_id=r.owner_id and m.id=r.asset_id);
select count(*) as invalid_avatars from howuliking.accounts a
where a.avatar_id is not null
  and not exists (select from howuliking.media_assets m where m.owner_id=a.id and m.id=a.avatar_id);
```

If either count is positive, stop and investigate ownership before rollout. V78 clears stale references on deleted rounds only. Schedule a quiet window for the index builds and foreign key validation. Verify a backup first and keep registration closed until checks pass. After rollout, verify publishing, avatar replacement and erasure with synthetic accounts.

## Configure store builds

Use `live-store` for the closed Play track and TestFlight, and promote the tested store artifacts on the same workstation. The registration operator can open or close public sign-up independently. [Store promotion checklist](../adr/todo/0014-promote-the-running-workstation.md)

- Set `RATING_INSTALL_URL` to an HTTPS page with links to both stores and set a monitored `RATING_SUPPORT_EMAIL` for each hosted profile. Use the same HTTPS origin for `RATING_PUBLIC_URL` and `EXPO_PUBLIC_API_URL`. The public support, privacy, terms, and account deletion pages live at `/support`, `/privacy`, `/terms`, and `/delete-account`.
- Set `RATING_IOS_APP_ID` to the Apple Team ID followed by the matching iOS bundle ID. Set `RATING_ANDROID_PACKAGE_ID` to the matching Android application ID and `RATING_ANDROID_CERT_SHA256` to the colon-delimited SHA-256 fingerprint of the app signing certificate. If Play App Signing is in use, take the fingerprint from the app signing certificate in Play Console. Serve `/.well-known/apple-app-site-association` and `/.well-known/assetlinks.json` directly over HTTPS. Both app profiles derive their associated host from `EXPO_PUBLIC_API_URL`. [Android App Links setup](https://developer.android.com/training/app-links/configure-assetlinks)
- Verify the configured moderation policy with a flagged image and a service outage. The invited workstation publishes both cases and records evidence. Synchronous enforcement withholds publication. See [public admission](#public-admission) for asynchronous holds.
- Register both release application IDs in Firebase. Upload the matching APNs key and supply `GoogleService-Info.plist` and `google-services.json` as the EAS file variables `GOOGLE_SERVICES_IOS` and `GOOGLE_SERVICES_ANDROID`. Set `RATING_PUSH_ENABLED=true` on API instances. On the dedicated sender, select `SPRING_PROFILES_ACTIVE=dev` or `prod`, set `RATING_PUSH_WORKER_ENABLED=true` and `RATING_FIREBASE_PROJECT_ID`, and provide Google Application Default Credentials with FCM permission. Verify push on signed Android and iPhone builds before distribution. [Mobile push release procedure](android-push-release-check.md#private-beta-release) [Firebase iOS setup](https://firebase.google.com/docs/cloud-messaging/ios/get-started) · [Firebase Android setup](https://firebase.google.com/docs/cloud-messaging/android/get-started) · [Firebase Admin credentials](https://firebase.google.com/docs/admin/setup)
- Verify live email, account deletion, camera access, and signed Universal Links and App Links before sending builds to reviewers. See [store copy, disclosure and review notes](../../apps/mobile/store/README.md).

Configure `RATING_REDIS_URL` for both processes and a primary-routed `RATING_JDBC_URL` for the sender. Redis wakes senders. PostgreSQL resolves eligible installations and retains pending intents and retries through an outage. A worker failure after Firebase accepts a message can lead to a second alert with the same logical dispatch ID. [Worker configuration and rollout](../adr/done/0005-push-notification-service.md#deployment-recovery-and-scaling)

### Support and moderation

The invited-workstation code collects automated observations and user reports. The owner desktop groups reports about the same target and brings threats and unauthorized photo reports to the top. An allowlisted reviewer must be available to triage reports before the cohort expands. [Moderator desktop](../../apps/moderation/README.md#review) · [Beta rollout](application-chart.md#invited-workstation-moderation)

Monitor the configured support inbox and the in-app report queue. Investigate reports about appearance scoring, bullying, unauthorized photos, or other prohibited content. The existing single-owner mode accepts an allowlisted account with a signed email-code session. Other deployments require a Kratos `aal2` session. The owner can inspect model observations at `GET /v1/moderation/flags` and open a case from the desktop. An authorized reviewer reads `GET /v1/moderation/reports/page` and resolves a report with `PATCH /v1/moderation/reports/{id}`. Use `{"action":"DISMISS"}` when a report does not establish a violation or `{"action":"REMOVE"}` to apply the relevant removal or suspension. Keep private content and credentials out of email and logs.

For an emailed deletion request, confirm control of the address on the account. When the user can access the app, guide them to the fresh-code deletion flow. Otherwise, locate the verified identity's UUID in the private identity console. An allowlisted moderator with MFA can call `DELETE /v1/moderation/accounts/{id}` for that UUID. The backend records the operator, revokes access and queues the same photo and identity cleanup used by in-app deletion. Confirm completion once the job has a `completed_at` timestamp in `account_deletions`. Keep encrypted backups for 30 days and moderation reports for 90 days after submission.

The API checks the title and 1–10 nonblank questions on direct round creation and before reserving a round upload. On ballot submission it loads the round’s ordered question IDs once, checks for exactly one integer from 0 to 5 per ID, and reuses the order for score storage and totals. Validation adds no separate count query. An identical retry returns the saved ballot.

The mobile app revalidates a focused closed round every 15 seconds and hides private content when its 30-second authorization window expires. A send supports up to 100 active recipients per round. Friends, requests, groups, blocks, templates, notifications and round history support server-side search and cursor paging. PostgreSQL stores round summaries and Activity. Firebase can deliver event notifications when enabled. [Privacy and list sizes](../adr/done/0004-closed-round-privacy-and-beta-capacity.md) · [Beta capacity gates](../adr/in-progress/0001-workstation-beta-and-performance-testing.md#public-beta-release-gate)

## Backup retention

After restoring a logical backup at schema V26 or later, keep all API writers and notification workers stopped. Set `RESTORED_DATABASE` to the restored primary database and run the command below with its schema name before applying new writes. It resolves pending intents against the backup’s original registrations and prepares surviving registrations for new events. Then reconcile consent changes, session revocations and account deletions since the backup, and review possible replay of sends already accepted before restarting workers. Physical backup recovery retains the existing transaction history. [Push recovery details](../adr/done/0005-push-notification-service.md#deployment-recovery-and-scaling)

```sh
psql -X -d "${RESTORED_DATABASE:?set the restored database}" -v schema=howuliking -f scripts/restore-push-audience.sql
```

The mobile app keeps unfinished round photos on the device. iOS excludes the app's Documents directory from backup, and Android disables app backup. On upgrade, the app keeps both prepared JPEGs for each pending round in their original locations so background transfers can resume. It removes abandoned avatar preparations at startup. New avatar preparations use the app cache.

Android and iOS release builds include crash reporting. Turn on **Crash reports** in **Settings and privacy → Diagnostic sharing** to start capture on that installation. The first upgrade from a build that saved consent in ordinary preferences requires a fresh opt-in. Later in-place upgrades keep the choice. Devices with older builds that omitted the crash project need an app update. [Release verification](android-push-release-check.md#mobile-crash-reporting)

At schema V29 and later use the application and Umami logical backup wrappers, which exclude raw product analytics. Keep both exporters and dashboard access closed during recovery and reconcile from the current authoritative choices before enabling them. [Analytics backup and restore](umami.md#backup-and-restore-rehearsal)

On Hetzner, store encrypted backups in a dedicated directory. Back up PostgreSQL, the identity store, and photo storage. Keep any credentials needed to decrypt or restore them in separate secret storage. Name each completed encrypted archive `howuliking-PROFILE-YYYY-MM-DDTHH-mm-ssZ.tar.age` with the `dev` or `prod` profile and its UTC creation time. Verify the backup and a restore before scheduling `node scripts/prune-backups.mjs BACKUP_DIRECTORY` daily. Use `--dry-run` to review the 30-day cutoff. Apply the same retention to offsite copies and monitor backup and prune failures.

## Auth policy and incident runbook

Local Kratos uses RS256, 15-minute JWTs, 30-day provider sessions, and 10-minute email codes. Spring requires a code used in the last five minutes for account deletion. Online mobile sign-out revokes the signed session ID at the API and the provider. Tokens without a session ID and sessions revoked only at Kratos can remain usable until the JWT expires, including Spring Security's clock tolerance. Deleted and suspended accounts are denied by the API even when the JWT remains valid. [Spring JWT timestamp validation](https://docs.spring.io/spring-security/reference/servlet/oauth2/resource-server/jwt.html#oauth2resourceserver-jwt-validation)

The mobile app persists the Kratos session credential in Expo SecureStore and keeps the API JWT in memory. On iOS the app keeps a non-secret installation marker in backup-excluded AsyncStorage. The first upgrade from a build without that marker and every reinstall require a fresh sign-in. Later in-place updates keep the saved session.

For Hetzner, provision separate identity stores, signing keys, SMTP settings, and public auth origins for each deployed profile. Use the pinned local Kratos configuration as the starting point. Use production credentials and a dedicated Kratos PostgreSQL database and login, and run outside development mode. Set the Kratos public base URL and Spring `RATING_JWT_ISSUER` to the same exact HTTPS issuer, including the trailing slash. Serve only public JWK material from `RATING_JWT_JWKS` and configure `RATING_JWT_SIGNING_ALGORITHMS` to match. Give Kratos alone access to the private signing keys. Keep the admin listener private behind an HTTPS proxy that validates the backend bearer credential and restricts access to the backend network. The local admin listener relies on loopback. Keep deployed app links, email delivery, and issuer/JWKS verification in the release gate.

- **Affected session or account.** Use Kratos session logout for one current session or revoke sessions through the private Kratos admin API. Verify that revoked sessions cannot mint JWTs. For urgent account-wide API denial, an allowlisted moderator with MFA can resolve an account report with `REMOVE`. Confirm denial with an otherwise valid JWT.
- **Routine signing-key rollover.** Publish the standby public key, then activate its private key in Kratos. Check that Spring accepts a token signed by each key. After the final old token's lifetime plus clock tolerance has elapsed, remove the old public key and verify the key set served to every instance.
- **Compromised signing key.** Restrict authenticated traffic at ingress, block direct access, activate a safe key, and remove the compromised public key from the trusted JWKS. Confirm JWKS cache invalidation and restart all API instances. Reopen traffic after every instance returns `401` for a still-valid probe signed by the old key and accepts a replacement token.

Use the checked-in Kratos claims mapper for hosted JWT issuance, including `sid` and `session_end`. Set `Cache-Control: private, no-store` at hosted auth ingress and bypass caching for authentication routes. The pinned Kratos version omits `no-store` on successful code registration and sign-in. Before releasing, use synthetic accounts to verify the response header on registration, sign-in, and JWT issuance through ingress, and verify that online sign-out immediately denies an already-issued API JWT. In the built iOS app, verify that AsyncStorage is excluded from backup. In the Android release artifact, verify that SecureStore preferences are excluded from legacy backup, cloud backup, and device transfer. Check ingress, Kratos, Spring, device, and crash logs for redaction of credentials and auth payloads.

Record the environment, build ID, public key IDs, timestamps, request IDs, and pass/fail results in the [release checklist](../../TODO.md). Keep the probes in memory and omit credentials, JWT claims, account identifiers, and raw SDK responses from the evidence.

## Asynchronous moderation rollout

Apply pending Flyway migrations on the application primary, through V78 after the [media ownership preflight](#media-ownership-preflight). Run `workstation-db grants`. Provision the worker role with the bundled `config/workstation/moderation-worker.sql` using psql on that primary. Set its password privately and add the login to the primary PgDog pool. Its two connections claim work and record decisions. Keep old API binaries out of the serving pool before enabling removals because they predate reversible holds.

Provision `app-moderation` in the same secret store as the other application services. Include the primary JDBC URL, schema, worker login, Redis URL, scrape token, storage endpoint, region, bucket, path-style setting and a storage identity with read access to published photos, including legacy keys. Supply the OpenModerate origin and API key. Mirror the active revision-zero screened terms until the first database rule activation. Include the SingGuard key when using the private visual endpoint. Set `asyncModeration.originCaConfigMap` to the public storage CA ConfigMap where needed. Keep worker provider credentials out of the API secret after legacy replicas drain.

When using the generic bootstrap loop in the production secrets guide, add `app-moderation` to the case that reads `$PRIVATE_INPUT_DIR/$name.json` before seeding.

1. Enable `asyncModeration.enabled` with `autoRemove: false`. Use the same candidate image digest for the API and worker. The API validates the signed upload, derives the thumbnail, then commits the publication and review records together. The API publishes the review UUID on Redis Pub/Sub channel `howuliking.moderation.ready.v1` after commit. The worker subscribes on that channel. A five-second primary-database poll recovers missed messages.
2. Check the worker's private readiness endpoint on port 8083. Compare API publication and ballot p95/p99 under the same traffic and media mix. Check the age of the oldest queued review, retry exhaustion and the reviewer's findings. Charts and the image support separate scaling of API and worker pods.
3. Ship the client with **Settings → Moderation decisions**. Enable `asyncModeration.autoRemove` when the observed decisions and latency meet the site's release criteria. An independent positive result applies a hold. On the invited site, after eight incomplete attempts the item stays live and appears under **Appeals → Checks requiring attention**. Once a provider recovers, the reviewer can retry it there.
4. To suspend new automatic removals, set `asyncModeration.autoRemove: false` on the worker. Keep the V74-aware API serving. Already removed items keep their disposition and creators retain appeal access. Resolve individual false positives in the private moderation console.

Observation findings leave voting open and create no creator Activity item. With removal enabled, the worker commits a `MODERATION_DECISION` Activity item with the hold. Resolving an appeal adds `MODERATION_APPEAL_RESULT`. A compatible app requests these items with `includeModeration=true`, refreshes on foreground and polls the unread count about every 30 seconds. Opening the notification fetches the reason and appeal status from the authenticated decisions endpoint. The in-app inbox works independently of device push. Earlier approval receipts remain readable. [Build 29 release history](../releases/android-0.1.27.md) Successful checks and decisions to keep a reported round finish silently. Eligible devices receive removal and appeal alerts under Round and moderation updates. Tapping removal opens its image-free decision and appeal form. Reapply the worker grants from this release before starting the updated worker.

On 10 December 2026 the invited beta upgraded to revision 52, chart 0.16.0 and schema V74 in observation mode. With the recovery poll temporarily set to ten minutes, a closed synthetic round's review remained queued for six seconds. Publishing its review ID directly on Redis reached one subscriber and the worker recorded `ALLOWED` within 0.2 seconds. The check found zero creator Activity items and removed its fixture. The API publisher is covered separately by the signed-upload Redis integration test.

The worker exports `rating_moderation_oldest_pending_seconds`, outcome counters and the publication-to-takedown timer. The API exports hint delivery outcomes. Use the primary to check outcomes over a comparable window, with a separate count of pending appeals.

```sql
select surface, count(*) as removals,
       count(*) filter (where appealed_at is not null and resolution is null) as pending_appeals,
       count(*) filter (where resolution = 'OVERTURNED') as overturned,
       count(*) filter (where resolution is not null) as resolved
from howuliking.moderation_reviews
where state = 'REMOVED' and decided_at >= now() - interval '7 days'
group by surface;
```

On 10 December 2026 a loopback comparison used the same candidate JAR, separate fresh databases, a 50 ms upload poll and a private image-check fixture taking 250 ms per request. Each mode ran ten warm-up rounds followed by 100 measured signed image publications and ballots. Publication includes both signed transfers and client observation of the completed round. The generator waited for each ballot before starting its next round.

| Elapsed time in ms | Previous path p95 / p99 | Asynchronous p95 / p99 |
| --- | ---: | ---: |
| API upload reservation | 12 / 32 | 12 / 16 |
| Upload through publication | 700 / 2,655 | 115 / 131 |
| Ballot submission | 18 / 38 | 13 / 17 |

This synthetic run measures one sequential publisher on a shared workstation. Record the site's production concurrency, queue age and publication-to-takedown distribution during observation.
