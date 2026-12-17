---
name: mobile-build
description: Build or install the Local Expo app, start Metro, or build and share a signed Android beta APK from workstation SeaweedFS.
---

## Signed Android beta

For Android releases and APK download requests, always use the [workstation release procedure](../../../docs/runbooks/android-push-release-check.md#private-beta-release). Build with `scripts/android-device-apk workstation`. After verification, [publish the APK and checksum](../../../docs/runbooks/android-push-release-check.md#share-the-verified-android-apk) with `scripts/workstation-apk-share` to the Helm-managed SeaweedFS bucket. Return both verified seven-day links and the expiry to the requester. Never substitute Cloudflare R2, a temporary tunnel or a public bucket. If the route is unavailable, keep the artifacts and report the blocker.

## Local development

Use the [device host](../../../README.md#connect-a-local-client) with the workstation backend. Run `./scripts/dev fast ios` or `./scripts/dev fast android` for mocked source checks. For JS or style changes reuse a compatible development client with `./scripts/dev mobile local`. For UI smoke use `EXPO_PUBLIC_DEMO_MODE=true ./scripts/dev mobile local`. Disable demo mode for signed flows and follow [test environments and cleanup](../../../docs/development.md#test-environments-and-cleanup). After a test, stop only Metro processes started for that run. Preserve requested builds and sessions.

| Target | Development build | Local build without Metro |
| --- | --- | --- |
| Android on any supported host | `./scripts/dev android local` | `./scripts/dev quiet android:apk` then `./scripts/dev android:install "$ANDROID_SERIAL"` |
| iOS Simulator on Mac | `./scripts/dev ios local` | `./scripts/dev quiet ios:release "$SIMULATOR_UDID"` |

Android APK builds need JDK 17 (`MOBILE_ANDROID_JAVA_HOME`). Match `MOBILE_ANDROID_ABI` to the emulator. Append `--prebuild` after native changes or `--offline` with cached dependencies. For stale iOS entitlements, refresh with `APP_PROFILE=local pnpm --filter @howuliking/mobile exec expo prebuild --platform ios`.

[Connection and session checks](../mobile-debug/SKILL.md) · [Source checks](../mobile-verify/SKILL.md)
