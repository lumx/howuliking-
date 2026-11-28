# 0014 — Promote the running workstation release

**Accepted · 26 November 2026.** The first store release serves invited accounts. Open native self-registration separately for the larger public beta. Both use the same Amsterdam installation if its measured capacity, uptime and tested recovery meet the release criteria. The workstation, its disks, power and internet connection form one failure domain. A move to a second site remains a separate infrastructure change.

## Commission once, before the store beta

- [ ] Complete the Fedora, storage, secret recovery, cellular and load checks in [ADR 0013](0013-workstation-acceptance-and-store-review.md). Restore encrypted off-host copies of the application and identity databases, approved photos and OpenBao into an isolated site. Check the same identity, ballot, photo and privacy choices. Verify alerts reach the operator and record measured recovery time, data loss window, upload capacity and disk headroom before admitting a larger audience.
- [ ] Install the chart with the production and invited-site overlays in namespace `howuliking-live`, release `app`. Keep its HTTPS hosts, issuer, signing keys, primary databases, bucket, and live Umami instance across both releases. Keep external push disabled. Enabling Firebase in a future store binary requires a newly signed mobile version. Use the production app scheme `howuliking` for invitation landing pages. Provide a working installation page, monitored support address, reviewer login and a sample round. On a restore or reused namespace, inspect the admission ConfigMap with the tunnel offline and clear any old open marker before exposing the site. Restrict Kratos to its private Service and verify NetworkPolicy enforcement on Fedora.
- [ ] Before commissioning the Play candidate, copy the SHA-256 **app-signing key certificate** from Play Console into `production.playSigningSha256` in the private site values. The ingress publishes separate statements for the signed rehearsal APK and Play package. An empty setting uses the existing backend association for the workstation rehearsal. Supplying the real fingerprint after initial installation requires a preparatory Helm upgrade before starting the store beta. [Android Digital Asset Links](https://developer.android.com/training/app-links/configure-assetlinks)
- [ ] From `apps/mobile`, build the Android candidate with `eas build --platform android --profile live-store` using the registered upload key. Record its version code and AAB checksum, and install through Play closed testing. The store identity is `com.howuliking.app`. The bundled `.dev` APK remains a commissioning tool and has its own on-device session. Use the Play build from the first formal tester cohort.
- [ ] With an invited account, complete email sign-in, a verified HTTPS invitation, voting, photo moderation and account deletion on a cellular device. Confirm a fresh address cannot register and the reviewer can sign in. Rehearse the open → closed path below with synthetic data on an isolated installation. Keep the live site closed during review.

## Promote the candidate

1. Run `./workstation-check store --context "$APP_CONTEXT" --play-cert "$PLAY_CERT"` and record the Helm revision. This checks the live workload and Grafana health, production hosts, Play signing association, closed admission and zero external senders. Use a persistent tester to check an existing session, round, photo and analytics choice.
2. Select the same tested AAB/version code from the Play release library for the production track. Complete review, release and record the version served by Play. On a phone off Wi-Fi, repeat the continuity and invite-only checks and rerun the store check with `--expect-revision "$TESTED_REVISION"`. Store publication requires no Helm command, database initialization, DNS edit or new mobile build. [Play release workflow](https://support.google.com/googleplay/android-developer/answer/9859348?hl=en)
3. After Apple enrollment, build the unsuffixed distribution candidate with the same profile, register Associated Domains and qualify the exact TestFlight build on a physical iPhone. Select that build for App Review. Keep Apple signing, APNs and review as separate release gates. [Select an App Store build](https://developer.apple.com/help/app-store-connect/manage-builds/choose-a-build-to-submit/)

## Open and close self-registration later

The operator owns one ConfigMap, `app-public-registration`, outside the Helm release. Only the presence of its `open` file enables registration. The optional directory mount gives Nginx the new policy on Kubernetes’ next projection update. Each native flow start and submission checks it. The sign-in screen reads the same policy on focus and foreground, and defaults to invitation-only if the request fails. Login stays available in either state. [Kubernetes ConfigMap propagation](https://kubernetes.io/docs/concepts/configuration/configmap/#mounted-configmaps-are-updated-automatically)

```sh
./workstation-admission open --context "$APP_CONTEXT"
./workstation-check public --admission open --play-cert "$PLAY_CERT"
```

- [ ] After the command reports success, return to the sign-in screen on the same store build. A new address should receive a code and complete profile setup. Check email delivery limits, error rate, moderation queue age and disk headroom against the rehearsed load. Verify an existing tester can still sign in and access the same round.
- [ ] To close admission, run `./workstation-admission closed --context "$APP_CONTEXT"`. Verify the control disappears on foreground, both registration start and a pending submission are denied, and existing accounts and sessions still work. Allow time for projection before announcing the policy. Record the Helm revision before and after.
- [ ] Keep the live Umami database, consent history and 90-day retention in place when changing audience. Verify consent withdrawal and deletion. A later host migration requires a fenced transfer, reconciliation and recovery rehearsal for each live store. [Analytics continuity](0006-beta-product-analytics.md#5-promote-the-live-beta)

## Laptop evidence

- [x] The EAS resolver selected the production identity and store distribution for both platforms. Expo resolved all five build profiles. The store profile omitted Firebase even when fixture client-file variables were present.
- [x] The rendered TLS origin, real Kratos and Mailpit completed a native email-code registration. Closing the marker denied a pending submission and a fresh flow. The original session still returned the same identity. The origin served both expected Android association statements.
- [x] The same local Android release APK showed invited sign-in, account creation and invited sign-in again across foreground transitions. One iOS simulator build showed the same three states across relaunches. The mobile type-check and 105 mobile tests passed.
- [x] In a disposable Kubernetes cluster, creating and deleting the optional ConfigMap changed the rendered ingress response from closed to open and back. The ingress pod UID and restart count stayed the same. The store check also rejected a mismatched revision, signing fingerprint and enabled sender in fixtures.
