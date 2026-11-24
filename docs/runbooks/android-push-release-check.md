# Signed Android push release check

**Physical-device verification is pending.** The local fixture exercises registration, queueing, retries and revocation. This rehearsal checks the signed Android build, Google Play services, the matching Firebase project and the system notification tray together. Keep live customer delivery disabled until the release gates pass.

On 23 November 2026 a cold Activity link opened sign-in on the Android Emulator and iPhone Simulator. Both returned to the Notifications feed after an email-code login through local Kratos and the API. These runs entered through the app URL. The tray tap and provider-delivery rows below remain open.

For the split-host workstation run, use the [device DNS, TLS, native sender and profiling instructions](workstation-benchmarks.md#physical-android-and-iphone-simulator). The physical Android is the Firebase target and the iPhone Simulator on the Mac is the second account.

## Set up an isolated rehearsal

Use a release-signed internal Android build from the candidate commit, a physical phone with Google Play services and Android 13 or later, and two synthetic accounts. Record the commit, build number, package ID, Android version, device model, test date and operator. Record the signing-certificate fingerprint and Firebase project alias from the release configuration. Use nonproduction credentials and a separate database containing only rehearsal accounts.

Build the dev variant with the matching `GOOGLE_SERVICES_ANDROID` file and phone-reachable HTTPS API and auth origins. Confirm the installed package is `com.howuliking.app.dev`. Verify the packaged manifest disables FCM auto-init and declares the notification permission. Start with a fresh install and app notifications at their initial setting.

Apply every candidate Flyway migration to the direct primary, point the API and sender at the rehearsal primary and Redis, and enable `RATING_PUSH_ENABLED=true` on the API. On the dedicated sender use `SPRING_PROFILES_ACTIVE=dev`, `RATING_PUSH_WORKER_ENABLED=true`, the matching `RATING_FIREBASE_PROJECT_ID` and application default credentials authorized to send in that project. Confirm worker readiness and the private metrics scrape. Generate every event through the app or authenticated API so the test covers the producer and worker. [Deployment and recovery](../adr/0005-push-notification-service.md#deployment-recovery-and-scaling)

For a USB-only local rehearsal select the physical serial explicitly with `./scripts/dev android:ports <serial>`. The local app reaches the API on 8080, Kratos on 4433 and staged uploads on 9090 over ADB. For the signed dev profile use the phone-reachable HTTPS API, auth and private bucket’s signed upload origin.

## Run and record

| Check | Action and pass evidence |
| --- | --- |
| Consent and first launch | Sign in on a fresh install. Before profile setup completes, verify there is no permission prompt, token request or registration. After setup, check the once-per-account permission offer. Before granting it, confirm there is still no token request or registration. Use redacted instrumented observations when verifying SDK behavior and distinguish a Firebase installation ID from an FCM registration token. Record any identifiers or provider contact observed by type only. Deny the prompt on first opt-in. Generate an event and verify Activity works and the phone gets no push. |
| Permission and registration | Allow notifications through Android Settings, return to the app and explicitly enable **Push on this phone**. Verify one current registration for this session. Background, reconnect and relaunch. The existing registration should remain current without a second binding. |
| Actual arrival and copy | Generate a friend request, accept it, invite the second account to a round, cast the first ballot and close the round. Check the intended recipient for each. For an additional ballot, expect no second first-vote alert. Compare provider acceptance with observed tray arrival in the background. Check lock-screen text for names, scores, photos or private round content. Record foreground Activity separately. |
| Tap and authorization | Tap a friend alert while the app is backgrounded and from a cold start after dismissing it from Recents. Both open Notifications. Tap a round alert in each state and check the authorized round. Keep a tray alert, sign out, then tap it and complete sign-in. Check the return destination. Repeat using another account and after declining an invite or blocking the sender. Only currently authorized content may appear. |
| Multiple installations and old events | Start with one subscribed phone. Stop the rehearsal sender, generate an invite, then subscribe a second installation on the same account. Resume the sender. The first phone should receive the queued invite once in this uninterrupted run. The second should receive only subsequent eligible events. Disable the category after queueing another event. Confirm suppression on both phones and continued in-app Activity. Record the second installation type. Mark independent real-device arrival pending if only one handset was available. |
| Withdrawal and token lifecycle | Turn off push on one phone. Generate another eligible event and verify only the other subscribed phone receives it. Repeat with OS notifications disabled and reopen the app. Test withdrawal while offline, then reconnect and confirm removal. Exercise token rotation on the same installation with a controlled provider refresh and verify subsequent delivery uses one current binding. Record an uninstall/reinstall separately as a new installation requiring opt-in. If a same-install refresh cannot be observed, leave rotation pending. |
| Operational evidence | Correlate one synthetic API request to the worker trace and provider outcome. Record accepted count, observed arrivals and manual taps separately. Check queue recovery and the Redis and sender dashboards. Keep account IDs, device tokens, credentials and payload contents out of the evidence. Use the synthetic collector to check the active grant, duplicate callbacks, matching invite ballot and withdrawal in both stores. Keep live measurement disabled until its separate sign-off in [ADR 0006](../adr/0006-beta-product-analytics.md). [Sender monitoring](../../README.md#notification-service-monitoring) |

## Sign-off

For each row record **pass / fail / pending**, UTC time, build, expected and observed outcome, and a redacted evidence reference. A missing observation stays pending. Stop the rehearsal sender after the test and disable rehearsal enqueueing. Hold live Android delivery for any outstanding consent, recipient, delivery or routing failure.

Android sign-off: **pending** · Build: ___ · Operator/date: ___ · Evidence: ___

Before enabling production push, also verify hosted alert delivery and recovery and complete the workstation run of at least 1,000 warm full batches per condition. The P96 target is 500 ms of sender processing per 25-device batch. Record Firebase wait separately. A signed iPhone and matching APNs credentials have their own delivery gate. [Release checklist](../../TODO.md) · [Workstation protocol](../adr/0001-workstation-beta-and-performance-testing.md#push-sender-qualification)
