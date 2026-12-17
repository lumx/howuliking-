# Releases and recovery

The owner manages releases on the workstation. [Check the installed site](README.md#existing-persistent-k3d-beta) before changing it.

## Private beta mobile releases

Build the signed Android workstation APK for the invited cohort and verify an in-place upgrade before sharing the versioned download and checksum from workstation SeaweedFS. The APK uses the existing invite-only API and sign-in origins. Firebase push configuration is required in the artifact. Delivery also requires device permission and the tester's explicit opt-in. Qualify handset delivery and store builds separately. [Build and handset checks](android-push-release-check.md#private-beta-release) · [Signed SeaweedFS downloads](android-push-release-check.md#share-the-verified-android-apk)

[Signed Android builds and APK checksums](../releases/README.md)

## Public admission

Before upgrading or rolling back a site with runtime admission, run `scripts/workstation-admission closed --context k3d-howuliking-beta --namespace howuliking-beta` with the installed context and namespace. Verify closed status. Closing deletes the `app-public-registration` ConfigMap. Keep registration closed during migration, policy changes and recovery, especially before reverting to older admission logic.

1. Run the [media ownership preflight](#media-ownership-preflight), apply all pending migrations on the direct primary and refresh API grants. Apply [V82](../../db-migrations/src/main/resources/db/migration/V82__activity_account_groups.sql) before starting the API and sender, even with store review disabled. Both depend on the account-group checks in the Activity view. Reapply `config/workstation/moderation-worker.sql` before starting the worker. Readiness requires the new column grant on `hold_for_review`. Review the existing exhausted backlog and retry outstanding cases. Existing observation records do not trigger retroactive holds.
2. Configure a monitored `RATING_SUPPORT_EMAIL`, the controller's `RATING_OPERATOR_NAME` and reviewed `RATING_PRIVACY_DETAILS` covering legal bases by purpose, transfers and safeguards. Verify the rendered pages, mailbox receipt and reply, assisted data export and deletion with synthetic data. Missing contact details disable the email actions and an incomplete notice fails the store check. Get privacy sign-off before opening.
3. Configure the [reviewer Access application and individual account mappings](../../apps/moderation/README.md#public-beta-reviewers). Test MFA with a staffed reviewer. Use the dedicated reviewer hostname for both dashboards and the administrative API. Under `/v1/moderation/appeals`, GET the queue, GET `{id}` or `{id}/photo` for evidence, POST `{id}` with an outcome of `UPHELD` or `OVERTURNED` and a reason, or POST `{id}/retry` for an exhausted check. Verify denial without MFA. Verify denial for an unlisted identity and a revoked reviewer.
4. Verify [Redis TLS and ACLs](../configuration.md#workstation-redis) with the invited site still closed. For the candidate render, layer [values-public-beta.yaml](../../config/workstation/values-public-beta.yaml) last, after the invited and private site values. Replace the store overlay. Keep the approved sender, images, worker secrets and reviewer team and audience in private values. The public overlay sets `production.redisTls`, `production.publicAdmission`, `production.runtimeAdmission`, `production.moderationWeb.enabled`, `production.observability`, `asyncModeration.enabled` and `asyncModeration.autoRemove` to true. It selects the `staffed` alert route and disables `privateBetaModeration.prePublish`, `production.deferModeration`, `privateBetaModeration.singleOwner` and `privateBetaModeration.observeOnly`. Verify alerts reach the on-call reviewer and exercise failure, retry and restoration. Asynchronous content may be visible before a decision or retry exhaustion. The public worker holds exhausted content through retries until a verdict.
5. Complete an [off-host recovery rehearsal](production-secrets.md#verify-an-off-host-recovery-set) with delivery disabled. Record measured recovery time and data loss, authorization and denial results, and replay of revocations, consent changes and deletions. Retain the on-call acknowledgement of a synthetic alert and the [image review](#release-image-review) for the candidate.
6. After approval, create a private JSON object outside the checkout. Use string fields `context`, `namespace` and `apiImage` matching the selected cluster context, release namespace and complete installed `images.api` reference including its digest. Set `releaseSha256` to the output of `scripts/workstation-admission fingerprint --context k3d-howuliking-beta --namespace howuliking-beta` for the installed site. This covers the full Helm manifest and hooks. Set `expiresAt` to the approval deadline in ISO 8601 format with a time zone. Renew approval after expiry or a release change. Include the [rehearsal evidence](#rehearsal-evidence) below. Run `scripts/workstation-admission verify --context k3d-howuliking-beta --namespace howuliking-beta --evidence "$PRIVATE_INPUT_DIR/public-admission.json"` against the installed candidate. This checks the [running candidate](#running-candidate-checks) without changing registration.
7. For the persistent k3d site run `scripts/workstation-admission open --context k3d-howuliking-beta --namespace howuliking-beta --evidence "$PRIVATE_INPUT_DIR/public-admission.json"`. Substitute the installed context and namespace for other sites. Verify the public status. Only the qualified marker reaches the cluster. Invited releases ignore it. Closing always works without evidence.

### Running candidate checks

Run `scripts/workstation-check reviewer-routes --context k3d-howuliking-beta --namespace howuliking-beta` to check the anonymous boundary without following sign-in redirects. Both consoles and the reports, appeals and GDPR staff APIs must redirect to the configured Access team on the reviewer host and return 404 on the app API. The user profile requires app authentication and the identity admission endpoint stays reachable. A redirect alone cannot prove MFA or authenticated access.

Both `verify` and `open` compare the public privacy page with the asynchronous moderation policy. The notice must explain that content may appear while checks are pending. A private store notice describing pre-publication checks blocks opening.

The helper reads Kubernetes deployments for the API, moderation worker, notification service, Alertmanager and any dedicated privacy workers. It checks release images, completed rollouts, reviewer policy, holds on exhausted reviews, push mode, privacy job ownership and the staffed alert configuration. It also checks the image and count of ready API pods and requires all four admission metrics from each pod with successful scrapes less than 90 seconds old. Wait for rollout and fresh scrapes before retrying. These checks cannot establish whether a reviewer received an alert or a user received a notification. Keep separate delivery evidence.

### Rehearsal evidence

The current API removes five deprecated directory reads. Verify that every supported mobile build uses the paged operations described in the [architecture review](../../ARCHITECTURE_REVIEW.md#api-and-query-review). Upgrade affected clients before rollout. Coordinate the API rollback with client support.

Keep `offHostRestoreRecord`, `alertAckRecord`, `imageReviewRecord`, `moderationRecord` and `analyticsRecord` as nonempty private record IDs. If analytics is disabled, reference the configuration review confirming that the exporter is off. Keep credentials, personal information and raw logs out of the evidence. The helper validates reported results and the installed release binding. An approver must independently verify provenance, the accepted recovery budgets and the actual records.

| JSON field | Evidence required |
| --- | --- |
| `recovery` | Record measured `downtimeSeconds` and `dataLossSeconds` against agreed nonnegative integer limits `maxDowntimeSeconds` and `maxDataLossSeconds`. Verify permitted and denied access. Set each confirmed result to JSON true for `offHost`, `deliveryDisabled`, `accessChecked`, `revocationsReplayed`, `withdrawalsReplayed` and `erasuresReplayed`. |
| `moderation` | Record JSON true for each verified result in `accessRequired`, `unlistedDenied`, `revokedDenied`, `mfaDeniedWithoutStepUp`, `reviewerAccess`, `outageHold`, `retry`, `appeal`, `restoration` and `visibilityApproved`. The last field records acceptance that public content may appear while checks are pending. Retain the staffed acknowledgement separately. |
| `faultReport` | Embed the full JSON output of the [sustained synthetic drill](workstation-benchmarks.md) with the exact digest-pinned API image on both deployments. The admission helper checks replica lag, primary recovery, eight stalled uploads, at least 60 sustained samples with matching `streamingSamples`, a positive `maxActive` and the [30-minute thresholds](../adr/in-progress/0001-workstation-beta-and-performance-testing.md#public-beta-release-gate). The fault fixture substitutes the moderation provider. Verify the public worker configuration separately. |

Compare pool waits with [analytics staging](umami.md#live-beta-export) during a slow destination and replica restart. Confirm withdrawals converge after recovery. Keep admission closed if the checks fail. Closing requires no evidence.

## Release image review

On Linux, build with Docker’s local `default` context, Buildx and Skopeo. Run the following after [creating the three candidate bundles](../adr/done/0012-workstation-invited-release.md#release-commands). Use the same `out` directory, a private evidence directory and current Trivy databases. Skopeo must be installed. Keep the reports outside the transferred bundles.

```sh
umask 077
result=0
for bundle in linux-amd64 monitoring-amd64 identity-amd64; do
  scripts/workstation-images scan "$out/$bundle" > "$PRIVATE_INPUT_DIR/$bundle.scan.json" || result=1
done
test "$result" = 0
```

Check each exit status. Missing coverage, checksum failure or a different manifest digest blocks qualification. High and critical findings produce a report and a nonzero exit. Review the scanner and database dates, package inventory and findings for each digest. Remediate and rescan or document an explicit decision with an owner, rationale and expiry for each exception. Compare the final deployed image list against the reviewed digests, including overrides and any separately sourced images. Reopen review after any change. Never treat a missing or partial report as clearance.

## Media ownership preflight

Before V79, check the direct application primary with a read-only role. Both counts must be zero.

```sql
select count(*) as invalid_active_photos from howuliking.rounds r
where r.status <> 'DELETED' and r.asset_id is not null
  and not exists (select from howuliking.media_assets m where m.owner_id=r.owner_id and m.id=r.asset_id);
select count(*) as invalid_avatars from howuliking.accounts a
where a.avatar_id is not null
  and not exists (select from howuliking.media_assets m where m.owner_id=a.id and m.id=a.avatar_id);
```

If either count is positive, stop and investigate ownership before rollout. V79 clears stale references on deleted rounds only. Schedule a quiet window for the index builds and foreign key validation. Verify a backup first and keep registration closed until checks pass. After rollout, verify publishing, avatar replacement and erasure with synthetic accounts.

## Check the private beta before enrollment

Run [the public page check](#check-store-pages) first. After rolling out the invited release with [photo checks](#store-beta-photo-checks) and [reviewer access](application-chart.md#store-reviewer-access), use the existing workstation context and the commissioning APK fingerprint. From the workstation checkout run the following.

```sh
scripts/workstation-check store-preflight --context k3d-howuliking-beta --namespace howuliking-beta \
  --connector-container howuliking-beta-cloudflared --rehearsal-cert "$APK_SHA256_FINGERPRINT"
```

This checks the six public pages, the release and its running workloads, pre-publication moderation, both reviewer switches, origin certificate, commissioning links and closed registration. It needs no Play certificate and accepts subscriptions-only mode. It leaves the invitation policy unchanged. Complete the synthetic reviewer sign-in and photo rehearsals separately. After enrollment the signed `store` check still requires the Play signing fingerprint and Firebase delivery. Verify actual delivery and invitation links on both signed builds.

## Check store pages

Run `scripts/workstation-check store-pages` from the checkout or `./workstation-check store-pages` from the release bundle. This signed-out check needs only public HTTPS access. It reads the homepage, terms, child safety, support, privacy and deletion pages. It compares the published operator, privacy details and support mailbox with the release settings. It also checks for terms version 2, unfinished copy, a ready privacy notice describing checks before sharing and an explicit deletion request. It leaves registration unchanged. The full `store` check runs it again.

Review the [public page settings](../../config/workstation/store-pages.json) included with the release. They describe the Kosovo private beta. The file contains only public copy. Never add keys, credentials or the private forwarding address. To preview all six pages in the checkout, run `backend/mvnw -pl backend -am test -Dsurefire.failIfNoSpecifiedTests=false -Dtest=LinkPagesViewTest -DpreviewStorePages=true` and serve `backend/target/store-pages` as a static site on loopback.

After review, merge the three fields into the existing private `app-api` bundle for the installed namespace. Preserve all unrelated keys. Packaging alone leaves the running site unchanged. Follow [secret refresh and workload rotation](production-secrets.md#rotation-and-recovery) for the API, then repeat the check.

| Setting | Published value |
| --- | --- |
| `RATING_SUPPORT_EMAIL` | Monitored mailbox for abuse reports, privacy requests and account deletion. Reserved example domains disable the email links. |
| `RATING_OPERATOR_NAME` | Name of the individual or organization responsible for the data. The default app title leaves the notice incomplete. |
| `RATING_PRIVACY_DETAILS` | Reviewed explanation of the legal basis for each purpose, international transfers and applicable safeguards. |

Check the legal basis for core account and round features, safety reviews, support, privacy requests and each optional measurement choice. Verify provider locations, transfer terms and how users can obtain safeguards for the network edge, transactional mail, inbound routing, receiving inbox, push and any remote storage. The [invited workstation](../adr/done/0015-private-beta-moderation.md) runs its image checks privately. Recheck the deployed destinations before finalizing the notice. [EDPB guidance](https://www.edpb.europa.eu/sme/be-compliant/process-personal-data-lawfully_en)

Send a plain test message from an address separate from the forwarding destination. Check receipt in the destination inbox and confirm the sender address a tester would see before replying. Forwarding alone does not provide an outbound support identity. Verify [assisted deletion](#support-and-moderation) with a disposable account. The HTTP check cannot establish these outcomes or legal sufficiency.

Confirm the draft legal bases, support correspondence retention and the transfer arrangements for each provider before publishing. The private server location alone does not determine where traffic, messages and notification data are processed. Check applicable authorizations and safeguards under [Kosovo Law 06/L-082](https://gzk.rks-gov.net/ActDocumentDetail.aspx?ActID=18616). For EU invitations also review [GDPR territorial scope, notices and transfers](https://eur-lex.europa.eu/eli/reg/2016/679/oj/eng) and the [Commission’s adequacy list](https://commission.europa.eu/law/law-topic/data-protection/international-dimension-data-protection/adequacy-decisions_en). Update the public text with verified destinations and applicable mechanisms. [Google Play account deletion](https://support.google.com/googleplay/android-developer/answer/13327111?hl=en) · [Apple account deletion](https://developer.apple.com/support/offering-account-deletion-in-your-app/)

## Store beta photo checks

Keep public registration closed and invite adults only. Release the API and mobile clients with terms version 2 together. Older clients cannot accept the new terms. Confirm a version 1 account can read the updated terms, cannot post before accepting them and can post after accepting. Preserve prior consent records until the user accepts. Rehearse on an isolated Linux workstation with synthetic accounts, private model fixtures and external delivery off. Run `./scripts/dev backend:verify -pl backend -am -Dtest=StoreBetaTextPolicyTest,StoreBetaTemplateTest,PhotoMalwareScannerTest,PrePublishChecksTest,PrePublishFlowTest,PhotoPublicationTest,ModerationRulesTest,ModerationRuleCacheTest,PublicationModerationEnforcementTest,OwnerModerationTest` and `./scripts/dev release:check`. The latter runs the pinned scanner image offline with a harmless test signature. Verify the signed database and API connection separately in the isolated store rehearsal.

1. Layer the packaged `values-store-beta.yaml` after `values-invited.yaml` on top of `values-production.yaml`. Keep the [private site settings](application-chart.md#invited-workstation-moderation) consistent with this overlay. Verify the [private scanner and updater](application-chart.md#private-photo-scanner), pinned CPU OCR image and private SingGuard address. If moving from the separate review worker, restore the provider credentials in `app-api` before switching. The upload worker needs `RATING_MODERATION_API_KEY` and `RATING_VISUAL_SHADOW_KEY`. Keep credentials out of release files.
2. Check pending uploads, old reviews and already visible content before cutover. Pause submissions and drain old writers, including any post-publication worker, before enabling the new API. Apply migration V80 before starting the new API. Keep old writers stopped during settings changes because they cannot preserve the new fields. Closing registration alone leaves existing accounts active. Keep submissions paused during rollback to a version that can publish unchecked photos. Existing publications stay visible under their current access rules. New attachments require version 2 pre-publication evidence. Re-upload unattached files approved before malware scanning.
3. Verify `RATING_MODERATION_PRE_PUBLISH=true` on all API replicas with the [cluster check](README.md#existing-persistent-k3d-beta). Confirm the deployed privacy page describes private checks. Verify the active owner rules with synthetic examples. Built-in safety checks run even when the owner’s starters only count matches. Check saved revisions for legacy substring rules before inviting testers. A new store site should allow “Ugliest sweater contest” and block “Rate her body”. Test “Rate my face” in a private round and on its photo. Confirm it passes there and fails on a profile photo and online templates. Check a link-only template with a targeted insult, then try listing it in Discover. Confirm the attempt fails and the link stays unchanged. Check earlier listings separately because the change does not rescan them.
4. Exercise a clean round, a flagged image, a thumbnail-only flag, flagged photo text and a provider outage. Verify no photo, invite, Activity or push is delivered while pending or rejected. Cancel a pending upload, restart the app and confirm the draft is available. Verify recovery delivers a passing round exactly once. Check an avatar rejection leaves the prior avatar unchanged. Verify denied access by a different account and revocation after blocking. Inspect staging cleanup after signed URLs expire.
   - On the isolated stack, check a clean JPEG, an avatar and a legacy two-file upload. Use a harmless test signature for one synthetic file at a time. Confirm a detection stops publication and removes the worker’s temporary files. Check that staging deletion retries after a storage interruption.
   - Interrupt the private scanner, verify that new jobs remain private, then restore it. Check cancellation, timeout and successful recovery. Submit a report on a published fixture, remove it in the owner console and check that both photo sizes are inaccessible to the host and guest. Rehearse the appeal and verify that blocking still prevents access after restoration.
5. In the isolated rehearsal, use [Beta settings](../../apps/moderation/README.md#beta-settings) to preview and save a stricter cutoff and disable self-ratings. Confirm the new checks block a synthetic image at the cutoff and a private self-rating request. Verify a stale form fails and a suspended owner cannot read or save. Restore the earlier settings, confirm a phrase edit preserves them and check the intended values on all replicas.

The built-in text policy alone flagged 18 of 25 examples marked for review and four benign quotations in the [64 synthetic examples](../../backend/src/main/resources/moderation/filter-evaluation.json). It caught one of nine harmful cases in the [separate challenge set](../../scripts/fixtures/moderation-text-challenge.json). These are wording checks, with no site overrides or additional Discover filtering. They do not measure photo detection or real-world safety. Test the urgent report path and removal of a reported post that passes the filters. Review reports for context, including implied coercion, consent and coordinated harassment.

Blocked uploads do not create review cases or retain a review copy. Support can investigate a reported false positive without requesting the photo by email. Handle reported publications and appeals through the [owner console](../../apps/moderation/README.md). Keep the [post-publication worker rollout](#asynchronous-moderation-rollout) separate from this profile.

## Configure store builds

Use `live-store` for the closed Play track and TestFlight, and promote the tested store artifacts on the same workstation. The registration operator can open or close public sign-up independently. [Store promotion checklist](../adr/todo/0014-promote-the-running-workstation.md)

- Set `RATING_INSTALL_URL` to an HTTPS page with links to both stores and set a monitored `RATING_SUPPORT_EMAIL` for each hosted profile. Use the same HTTPS origin for `RATING_PUBLIC_URL` and `EXPO_PUBLIC_API_URL`. The public support, privacy, terms, and account deletion pages live at `/support`, `/privacy`, `/terms`, and `/delete-account`.
- Set `RATING_IOS_APP_ID` to the Apple Team ID followed by the matching iOS bundle ID. Set `RATING_ANDROID_PACKAGE_ID` to the matching Android application ID and `RATING_ANDROID_CERT_SHA256` to the colon-delimited SHA-256 fingerprint of the app signing certificate. If Play App Signing is in use, take the fingerprint from the app signing certificate in Play Console. Serve `/.well-known/apple-app-site-association` and `/.well-known/assetlinks.json` directly over HTTPS. Both app profiles derive their associated host from `EXPO_PUBLIC_API_URL`. [Android App Links setup](https://developer.android.com/training/app-links/configure-assetlinks)
- Verify [store beta photo checks](#store-beta-photo-checks) before distribution. The store check rejects observation-only releases.
- Register both release application IDs in Firebase. Upload the matching APNs key and supply `GoogleService-Info.plist` and `google-services.json` as the EAS file variables `GOOGLE_SERVICES_IOS` and `GOOGLE_SERVICES_ANDROID`. Set `RATING_PUSH_ENABLED=true` on API instances. On the dedicated sender, select `SPRING_PROFILES_ACTIVE=dev` or `prod`, set `RATING_PUSH_WORKER_ENABLED=true` and `RATING_FIREBASE_PROJECT_ID`, and provide Google Application Default Credentials with FCM permission. Verify push on signed Android and iPhone builds before distribution. [Mobile push release procedure](android-push-release-check.md#private-beta-release) [Firebase iOS setup](https://firebase.google.com/docs/cloud-messaging/ios/get-started) · [Firebase Android setup](https://firebase.google.com/docs/cloud-messaging/android/get-started) · [Firebase Admin credentials](https://firebase.google.com/docs/admin/setup)
- Verify live email, account deletion, camera access, and signed Universal Links and App Links before sending builds to reviewers. See [store copy, disclosure and review notes](../../apps/mobile/store/README.md).

Configure `RATING_REDIS_URL` for both processes and a primary-routed `RATING_JDBC_URL` for the sender. Redis wakes senders. PostgreSQL resolves eligible installations and retains pending intents and retries through an outage. A worker failure after Firebase accepts a message can lead to a second alert with the same logical dispatch ID. [Worker configuration and rollout](../adr/done/0005-push-notification-service.md#deployment-recovery-and-scaling)

### Support and moderation

The owner desktop groups reports about the same target and prioritizes threats, child safety concerns and unauthorized photos. The app submits **Child safety concern** in the urgent safety category and marks the report text with that reason. Test this path with a synthetic report and no attachment. A blocked upload does not open a case automatically. An allowlisted reviewer must be available to triage reports before the cohort expands. [Moderator desktop](../../apps/moderation/README.md#review) · [Beta rollout](application-chart.md#invited-workstation-moderation)

Monitor the configured support inbox and the in-app report queue. Investigate reports about nonconsensual appearance scoring, comparisons, bullying, unauthorized photos, or other prohibited content. The existing single-owner mode accepts an allowlisted account with a signed email-code session. Other deployments require a Kratos `aal2` session. The owner can inspect model observations at `GET /v1/moderation/flags` and open a case from the desktop. An authorized reviewer reads `GET /v1/moderation/reports/page` and resolves a report with `PATCH /v1/moderation/reports/{id}`. Use `{"action":"DISMISS"}` when a report does not establish a violation or `{"action":"REMOVE"}` to apply the relevant removal or suspension. Keep private content and credentials out of email and logs.

For an emailed deletion request, [record the request and verify ownership](gdpr-requests.md#formal-requests-and-operational-checks). Offer the fresh-code flow in the app if convenient. Keep the email route available without reinstalling. Never request a sign-in code, a private photo or an export link by email.

For assisted deletion, locate the verified identity's UUID in the private identity console. An allowlisted moderator with a Kratos `aal2` session can call `DELETE /v1/moderation/accounts/{id}` for that UUID over the private connection. Verify that both the owner’s email-only session and the browser console are denied. Keep the public moderation API closed. The backend records the operator, revokes access and queues the same photo and identity cleanup used by in-app deletion. Confirm completion once the job has a `completed_at` timestamp in `account_deletions`. Keep encrypted backups for 30 days and moderation reports for 90 days after submission.

The API checks the title and 1–10 nonblank questions on direct round creation and before reserving a round upload. On ballot submission it loads the round’s ordered question IDs once, checks for exactly one integer from 0 to 5 per ID, and reuses the order for score storage and totals. Validation adds no separate count query. An identical retry returns the saved ballot.

The mobile app revalidates a focused closed round every 15 seconds and hides private content when its 30-second authorization window expires. A send supports up to 100 active recipients per round. Friends, requests, groups, blocks, templates, notifications and round history support server-side search and cursor paging. PostgreSQL stores round summaries and Activity. Firebase can deliver event notifications when enabled. [Privacy and list sizes](../adr/done/0004-closed-round-privacy-and-beta-capacity.md) · [Beta capacity gates](../adr/in-progress/0001-workstation-beta-and-performance-testing.md#public-beta-release-gate)

## Backup retention

After restoring a logical backup at schema V26 or later, keep all API writers and notification workers stopped. Set `RESTORED_DATABASE` to the restored primary database and run the command below with its schema name before applying new writes. It resolves pending intents against the backup’s original registrations, skips expired and in-app-only events and prepares surviving registrations for new events. The sender checks visibility and round deadlines again at dispatch. See the [synthetic recovery drills](workstation-benchmarks.md#check-sustained-load-and-recovery). Then reconcile consent changes, session revocations and account deletions since the backup, and review possible replay of sends already accepted before restarting workers. Physical backup recovery retains the existing transaction history. [Push recovery details](../adr/done/0005-push-notification-service.md#deployment-recovery-and-scaling)

```sh
psql -X -d "${RESTORED_DATABASE:?set the restored database}" -v schema=howuliking -f scripts/restore-push-audience.sql
```

The mobile app keeps unfinished round photos on the device. iOS excludes the app's Documents directory from backup, and Android disables app backup. On upgrade, the app keeps both prepared JPEGs for each pending round in their original locations so background transfers can resume. It removes abandoned avatar preparations at startup. New avatar preparations use the app cache.

Android and iOS release builds include crash reporting. Turn on **Crash reports** in **Settings and privacy → Diagnostic sharing** to start capture on that installation. The first upgrade from a build that saved consent in ordinary preferences requires a fresh opt-in. Later in-place upgrades keep the choice. Devices with older builds that omitted the crash project need an app update. [Release verification](android-push-release-check.md#mobile-crash-reporting)

At schema V29 and later use the application and Umami logical backup wrappers, which exclude raw product analytics. Keep both exporters and dashboard access closed during recovery and reconcile from the current authoritative choices before enabling them. [Analytics backup and restore](umami.md#backup-and-restore-rehearsal)

On Hetzner, store encrypted backups in a dedicated directory. Back up PostgreSQL, the identity store, and photo storage. Keep any credentials needed to decrypt or restore them in separate secret storage. Name each completed encrypted archive `howuliking-PROFILE-YYYY-MM-DDTHH-mm-ssZ.tar.age` with the `dev` or `prod` profile and its UTC creation time. Verify the backup and a restore before scheduling `node scripts/prune-backups.mjs BACKUP_DIRECTORY` daily. Use `--dry-run` to review the 30-day cutoff. Apply the same retention to offsite copies and monitor backup and prune failures.

## Auth policy and incident runbook

Local Kratos uses RS256, 15-minute JWTs, 30-day provider sessions, and 10-minute email codes. Spring requires a code used in the last five minutes for account deletion and recovery of a previous sign-out. Missing or malformed `sid` or `session_end` claims result in HTTP 401. Online mobile sign-out revokes the signed session ID at the API and the provider. Revocation at Kratos alone can leave a valid JWT usable until expiry plus clock tolerance. Deleted and suspended accounts are denied by the API even when the JWT remains valid. [Spring JWT timestamp validation](https://docs.spring.io/spring-security/reference/servlet/oauth2/resource-server/jwt.html#oauth2resourceserver-jwt-validation)

The mobile app persists the Kratos session credential in Expo SecureStore and keeps the API JWT in memory. On iOS the app keeps a non-secret installation marker in backup-excluded AsyncStorage. The first upgrade from a build without that marker and every reinstall require a fresh sign-in. Later in-place updates keep the saved session.

Deploy the [private session routes](application-chart.md) and API before the mobile update. After local sign-out the app retains only the account and session IDs and a cleanup deadline in SecureStore for outstanding revocations. It removes the record after confirmation or once the provider expiry plus one day has elapsed. Reconnection alone cannot authorize recovery. On signed builds, sign out offline, terminate the app, relaunch and sign in to the same account with a new email code. Confirm the warning survives restart, the old JWT and provider session both fail and a second session still works. Repeat with stalled push cleanup and a lost server response. Verify that signing in to another account never revokes the first account's session.

For Hetzner, provision separate identity stores, signing keys, SMTP settings, and public auth origins for each deployed profile. Use the pinned local Kratos configuration as the starting point. Use production credentials and a dedicated Kratos PostgreSQL database and login, and run outside development mode. Set the Kratos public base URL and Spring `RATING_JWT_ISSUER` to the same exact HTTPS issuer, including the trailing slash. Serve only public JWK material from `RATING_JWT_JWKS` and configure `RATING_JWT_SIGNING_ALGORITHMS` to match. Give Kratos alone access to the private signing keys. Keep the admin listener private behind an HTTPS proxy that validates the backend bearer credential and restricts access to the backend network. The local admin listener relies on loopback. Keep deployed app links, email delivery, and issuer/JWKS verification in the release gate.

- **Affected session or account.** Use Kratos session logout for one current session or revoke sessions through the private Kratos admin API. Verify that revoked sessions cannot mint JWTs. For urgent account-wide API denial, an allowlisted moderator with MFA can resolve an account report with `REMOVE`. Confirm denial with an otherwise valid JWT.
- **Routine signing-key rollover.** Publish the standby public key, then activate its private key in Kratos. Check that Spring accepts a token signed by each key. After the final old token's lifetime plus clock tolerance has elapsed, remove the old public key and verify the key set served to every instance.
- **Compromised signing key.** Restrict authenticated traffic at ingress, block direct access, activate a safe key, and remove the compromised public key from the trusted JWKS. Confirm JWKS cache invalidation and restart all API instances. Reopen traffic after every instance returns `401` for a still-valid probe signed by the old key and accepts a replacement token.

Use the checked-in Kratos claims mapper for hosted JWT issuance, including `sid` and `session_end`. Set `Cache-Control: private, no-store` at hosted auth ingress and bypass caching for authentication routes. The pinned Kratos version omits `no-store` on successful code registration and sign-in. Before releasing, use synthetic accounts to verify the response header on registration, sign-in, and JWT issuance through ingress, and verify that online sign-out immediately denies an already-issued API JWT. In the built iOS app, verify that AsyncStorage is excluded from backup. In the Android release artifact, verify that SecureStore preferences are excluded from legacy backup, cloud backup, and device transfer. Check ingress, Kratos, Spring, device, and crash logs for redaction of credentials and auth payloads.

Record the environment, build ID, public key IDs, timestamps, request IDs, and pass/fail results in the [release checklist](../../TODO.md). Keep the probes in memory and omit credentials, JWT claims, account identifiers, and raw SDK responses from the evidence.

## Asynchronous moderation rollout

Run the [media ownership preflight](#media-ownership-preflight) before V79 and apply all pending Flyway migrations on the application primary. Follow the [public admission requirements](#public-admission) for the candidate API. Run `workstation-db grants`. Provision the worker role with the bundled `config/workstation/moderation-worker.sql` using psql on that primary. Set its password privately and add the login to the primary PgDog pool. Its two connections claim work and record decisions. Keep old API binaries out of the serving pool before enabling removals because they predate reversible holds.

Provision `app-moderation` in the same secret store as the other application services. Include the primary JDBC URL, schema, worker login, Redis URL, scrape token, storage endpoint, region, bucket, path-style setting and a storage identity with read access to published photos, including legacy keys. Supply the OpenModerate origin and API key. Mirror the active revision-zero screened terms until the first database rule activation. Include the SingGuard key when using the private visual endpoint. Set `asyncModeration.originCaConfigMap` to the public storage CA ConfigMap where needed. Keep worker provider credentials out of the API secret after legacy replicas drain.

The generic bootstrap loop reads `$PRIVATE_INPUT_DIR/app-moderation.json`. Prometheus reads the worker’s own scrape token. Verify the moderation scrape before enabling automatic removal.

1. Enable `asyncModeration.enabled` with `autoRemove: false`. Use the same candidate image digest for the API and worker. The API validates the signed upload, derives the thumbnail, then commits the publication and review records together. The API publishes the review UUID on Redis Pub/Sub channel `howuliking.moderation.ready.v1` after commit. The worker subscribes on that channel. A five-second primary-database poll recovers missed messages.
2. Check the worker's private readiness endpoint on port 8083. Compare API publication and ballot p95/p99 under the same traffic and media mix. Check the age of the oldest queued review, retry exhaustion and the reviewer's findings. Charts and the image support separate scaling of API and worker pods.
3. Ship the client with **Settings → Moderation decisions**. Keep `asyncModeration.autoRemove=false` while tuning models with the invited cohort. A later enforcement release must explicitly disable `privateBetaModeration.observeOnly` before enabling automatic removal. Verify the decision quality and latency first. An independent positive result applies a hold. On the invited site, after eight incomplete attempts the item stays live and appears under **Appeals → Checks requiring attention**. Once a provider recovers, the reviewer can retry it there.
4. To suspend new automatic removals, set `asyncModeration.autoRemove: false` on the worker. Keep the V74-aware API serving. Already removed items keep their disposition and creators retain appeal access. Resolve individual false positives in the private moderation console.

Observation findings leave voting open and create no creator Activity item. With removal enabled, the worker commits a `MODERATION_DECISION` Activity item with the hold. Resolving an appeal adds `MODERATION_APPEAL_RESULT`. A compatible app requests these items with `includeModeration=true`, refreshes on foreground and polls the unread count about every 30 seconds. Opening the notification fetches the reason and appeal status from the authenticated decisions endpoint. The in-app inbox works independently of device push. Earlier approval receipts remain readable. Successful checks and decisions to keep a reported round finish silently. Eligible devices receive removal and appeal alerts under Round and moderation updates. Tapping removal opens its image-free decision and appeal form. Reapply the worker grants from this release before starting the updated worker.

Check that a synthetic observation completes without creating a creator Activity item. Test Redis wake-up and recovery polling separately.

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

Track production concurrency, queue age and publication-to-takedown time during observation. [December fixture timings and rollout checks](https://github.com/lumx/howuliking-/blob/3d6a930a3177f7632196e9161021f1110ad711e8/docs/runbooks/releases.md#asynchronous-moderation-rollout)
