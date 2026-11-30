# Signed Android push release check

**The Mac rehearsal passed background and cold tray taps, voting, Android hosting, installation withdrawal, stale-invite access checks and analytics erasure on Android 17 on 24 November 2026.** The ten-minute secure-lock check was deferred. [Handset results and remaining gates](extended-device-rehearsal.md#results-and-exit) The local fixture exercises registration, queueing, retries and revocation. This rehearsal checks the signed Android build, Google Play services, the matching Firebase project and the system notification tray together. Keep live customer delivery disabled until the release gates pass.

The 30 November Fedora Local rehearsal used in-app Activity with external push disabled. It verified offline local sign-out and found the emulator’s provider session still active 32 seconds after reconnect. Secure-lock delivery still needs a fresh send to an authorized recipient on the matching isolated push environment. [Device and provider evidence](extended-device-rehearsal.md#fedora-continuation--30-november-2026)

On 23 November 2026 a cold Activity link opened sign-in on the Android Emulator and iPhone Simulator. Both returned to the Notifications feed after an email-code login through local Kratos and the API. These runs entered through the app URL. The handset ledger records subsequent Android tray taps and Firebase delivery.

For the split-host workstation run, use the [device DNS, TLS, native sender and profiling instructions](workstation-benchmarks.md#physical-android-and-iphone-simulator). The physical Android is the Firebase target and the iPhone Simulator on the Mac is the second account.

## MacBook with one Android phone

The Mac runs all backend services. The iPhone Simulator hosts the round and the physical Android receives FCM. Use a zsh login shell in the repository. The project settings in `~/.zprofile` end in `_HOW_U_LIKING_ENV`.

| When | Operator action | Evidence |
| --- | --- | --- |
| Before connecting | On the prepared Mac run `scripts/mac-device check`. After a shutdown, run `scripts/mac-device observe` first. | The check refreshes the container sample, checks the three HTTPS origins, four dashboards, seven scrape targets and recent Umami export, then follows one denied API request through Loki and Tempo. Allow about a minute for tail sampling. |
| At the desk | Open [Push delivery](http://127.0.0.1:3000/d/push-delivery?from=now-15m&to=now), [synthetic Umami](http://127.0.0.1:3302) and [Mailpit](http://127.0.0.1:18025). Both dashboards use the local `admin` login. Password files are `.data/mac-device/observability/grafana-password` and `.data/umami/mac-device/admin-password`. | Use the dashboard menu to keep the same time window across API logs, photo and product activity, push and Redis. Healthy-trace sampling is 100% for this device session. |
| Connect | Unlock the phone. For USB, authorize debugging and run `scripts/mac-device install`. For paired Wi-Fi debugging, use `scripts/mac-device install "<wireless serial>"` with the online wireless entry from `adb devices -l`. If it is missing, use `adb connect` with the address and connection port shown in Wireless debugging. Sign in using the voter from `.data/mac-device/handset-accounts.txt`. The simulator is signed in as the host and has a photo ready. Dismiss or answer its analytics choice before starting the round. | Record the UTC start, APK build, handset model and Android version. The installer forwards 18443 for API, 18444 for auth and 18445 for signed uploads. |
| First friend request | Finish Android onboarding and decline the notification permission. Send a friend request from the simulator. Check Android Activity and accept the request. Then grant OS permission and enable **Push on this phone**. | Activity appears with delivery off. After explicit opt-in the same installation has one current registration. |
| One invite and one vote | On Android opt in to product measurement. Background the app. On the simulator publish a photo round inviting the voter. Observe the Android tray, tap once, cast the ballot and view the result on the simulator. | Record provider acceptance, observed arrival, destination and committed vote separately. In Grafana select the handset time window, expand the sender event from `worker.log` and follow **Trace**. In Umami check the invite open and attributed ballot after the next export. |
| Privacy and follow-up | Withdraw product consent and verify erasure for the test visitor after reconciliation. Use the matrix below for cold-start taps, revoked access, and token or session lifecycle. A second independent handset is required for the two-phone arrival claim. End with `scripts/mac-device stop`. | Record remaining rows individually. Mobile diagnostics and fatal crash capture each have a separate consent control. The prepared Firebase builds have crash capture disabled. [Crash and symbolication checks](../adr/todo/0003-privacy-and-gdpr.md) |

**Preflight on 24 November 2026.** The simulator passed sign-in, Notifications and process relaunch. Disposable accounts completed the photo and vote flow. The fixture sender produced an accepted batch with a Loki record and a Tempo link to the API origin. The synthetic analytics exporter mirrored one duplicate-submitted event once, then erased the event and visitor on withdrawal. The diagnostics view passed opt-in, deduplication and erasure. A local test alert reached Mailpit and a synthetic envelope appeared in GlitchTip. Fixture sender records use `preflight.log`. The final handset run uses the dev Firebase sender.

For a fresh rehearsal database, provision the two synthetic identities with `scripts/admit-beta-account.mjs`. Keep the sender credential private to the worker. Its single Firebase permission is `cloudmessaging.messages.create`.

The signed APK is already prepared. After app, Firebase or endpoint changes, run `./scripts/dev api:generate` and rebuild with `scripts/android-device-apk`. Both Android registrations share `how-u-liking`: `com.howuliking.app.dev` for this session and `com.howuliking.app` for public beta. Keep the private signing files backed up. The first public build omits the Firebase file. For a later push-enabled release, map `GOOGLE_SERVICES_ANDROID_PROD_HOW_U_LIKING_ENV` to `GOOGLE_SERVICES_ANDROID` and use the distribution signing process. [FCM pricing](https://firebase.google.com/pricing)

### Rebuild the iPhone Simulator app

From the mobile workspace in an isolated checkout with dependencies installed and the API client generated, build the simulator variant with these settings. The simulator-specific Keychain group is needed for native session storage. The output directory is the original checkout's ignored `.dev/mobile` directory.

```sh
export APP_PROFILE=dev EXPO_NO_DOTENV=1 NODE_ENV=production
export EXPO_PUBLIC_API_URL=https://localhost:18443 EXPO_PUBLIC_AUTH_URL=https://localhost:18444
unset GOOGLE_SERVICES_IOS GOOGLE_SERVICES_ANDROID
pnpm exec expo prebuild --platform ios --no-install
(cd ios && pod install)
entitlements=ios/howulikingDev/howulikingDev.entitlements
group=SIMULATOR.com.howuliking.app.dev
plutil -replace application-identifier -string "$group" "$entitlements"
plutil -replace keychain-access-groups -json "[\"$group\"]" "$entitlements"
pnpm exec expo run:ios --device generic --configuration Release --no-bundler --output ./simulator-output
ditto ./simulator-output/howulikingDev.app "$REHEARSAL_REPO/.dev/mobile/ios-dev-simulator.app"
```

Set `REHEARSAL_REPO` to the original checkout before copying. Run `scripts/mac-device simulator` from that checkout. For a fresh simulator, add the sample to Photos with `xcrun simctl addmedia booted scripts/fixtures/review-karaoke-square.jpg`.

## Set up an isolated rehearsal

Use a release-signed internal Android build from the candidate commit, a physical phone with Google Play services and Android 13 or later, and two synthetic accounts. Record the commit, build number, package ID, Android version, device model, test date and operator. Record the signing-certificate fingerprint and Firebase project alias from the release configuration. Use nonproduction credentials and a separate database containing only rehearsal accounts.

Build the dev variant with the matching `GOOGLE_SERVICES_ANDROID` file and phone-reachable HTTPS API and auth origins. Confirm the installed package is `com.howuliking.app.dev`. Verify the packaged manifest disables FCM auto-init and declares the notification permission. Start with a fresh install and app notifications at their initial setting.

Apply every candidate Flyway migration to the direct primary, point the API and sender at the rehearsal primary and Redis, and enable `RATING_PUSH_ENABLED=true` on the API. On the dedicated sender use `SPRING_PROFILES_ACTIVE=dev`, `RATING_PUSH_WORKER_ENABLED=true`, the matching `RATING_FIREBASE_PROJECT_ID` and application default credentials authorized to send in that project. Confirm worker readiness and the private metrics scrape. Generate every event through the app or authenticated API so the test covers the producer and worker. [Deployment and recovery](../adr/done/0005-push-notification-service.md#deployment-recovery-and-scaling)

For a USB-only local rehearsal select the physical serial explicitly with `./scripts/dev android:ports <serial>`. The local app reaches the API on 8080, Kratos on 4433 and staged uploads on 9090 over ADB. For the signed dev profile use the phone-reachable HTTPS API, auth and private bucket’s signed upload origin.

## Run and record

After the first physical round passes, use the [extended device rehearsal](extended-device-rehearsal.md) for agent assignments, the longer sequence and its results.

| Check | Action and pass evidence |
| --- | --- |
| Consent and first launch | Sign in on a fresh install. Before profile setup completes, verify there is no permission prompt, token request or registration. After setup, check the once-per-account permission offer. Before granting it, confirm there is still no token request or registration. Use redacted instrumented observations when verifying SDK behavior and distinguish a Firebase installation ID from an FCM registration token. Record any identifiers or provider contact observed by type only. Deny the prompt on first opt-in. Generate an event and verify Activity works and the phone gets no push. |
| Permission and registration | Allow notifications through Android Settings, return to the app and explicitly enable **Push on this phone**. Verify one current registration for this session. Background, reconnect and relaunch. The existing registration should remain current without a second binding. |
| Actual arrival and copy | Generate a friend request, accept it, invite the second account to a round, cast the first ballot and close the round. Check the intended recipient for each. For an additional ballot, expect no second first-vote alert. Compare provider acceptance with observed tray arrival in the background. Check lock-screen text for names, scores, photos or private round content. Record foreground Activity separately. |
| Tap and authorization | Tap a friend alert while the app is backgrounded and from a cold start after dismissing it from Recents. Both open Notifications. Tap a round alert in each state and check the authorized round. Keep a tray alert, sign out, then tap it and complete sign-in. Check the return destination. Repeat using another account and after declining an invite or blocking the sender. Only currently authorized content may appear. |
| Multiple installations and old events | Start with one subscribed phone. Stop the rehearsal sender, generate an invite, then subscribe a second installation on the same account. Resume the sender. The first phone should receive the queued invite once in this uninterrupted run. The second should receive only subsequent eligible events. Disable the category after queueing another event. Confirm suppression on both phones and continued in-app Activity. Record the second installation type. Mark independent real-device arrival pending if only one handset was available. |
| Withdrawal and token lifecycle | Turn off push on one phone. Generate another eligible event and verify only the other subscribed phone receives it. Repeat with OS notifications disabled and reopen the app. Test withdrawal while offline, then reconnect and confirm removal. Exercise token rotation on the same installation with a controlled provider refresh and verify subsequent delivery uses one current binding. Record an uninstall/reinstall separately as a new installation requiring opt-in. If a same-install refresh cannot be observed, leave rotation pending. |
| Operational evidence | Correlate one synthetic API request to the worker trace and provider outcome. Record accepted count, observed arrivals and manual taps separately. Check queue recovery and the Redis and sender dashboards. Keep account IDs, device tokens, credentials and payload contents out of the evidence. Use the synthetic collector to check the active grant, duplicate callbacks, matching invite ballot and withdrawal in both stores. Keep live measurement disabled until its separate sign-off in [ADR 0006](../adr/todo/0006-beta-product-analytics.md). [Sender monitoring](../../README.md#notification-service-monitoring) |

## Sign-off

For each row record **pass / fail / pending**, UTC time, build, expected and observed outcome, and a redacted evidence reference. A missing observation stays pending. Stop the rehearsal sender after the test and disable rehearsal enqueueing. Hold live Android delivery for any outstanding consent, recipient, delivery or routing failure.

Android sign-off: **pending** · Build: ___ · Operator/date: ___ · Evidence: ___

Before enabling production push, also verify hosted alert delivery and recovery and complete the workstation run of at least 1,000 warm full batches per condition. The P96 target is 500 ms of sender processing per 25-device batch. Record Firebase wait separately. A signed iPhone and matching APNs credentials have their own delivery gate. [Release checklist](../../TODO.md) · [Workstation protocol](../adr/in-progress/0001-workstation-beta-and-performance-testing.md#push-sender-qualification)
