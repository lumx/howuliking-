---
name: mobile-build
description: Build or reuse the correct local Expo artifact for simulators, emulators and the signed physical Android rehearsal.
---

# Mobile build

- For the physical Firebase rehearsal, reuse the signed dev APK with `scripts/mac-device install [ADB_SERIAL]` (USB by default, explicit transport for paired Wi-Fi) and the prepared dev simulator app with `scripts/mac-device simulator [UDID]`. Rebuild only when the app or build inputs change. [Rehearsal build instructions](../../../docs/runbooks/android-push-release-check.md#macbook-with-one-android-phone)

- For JavaScript or TypeScript edits with an installed development client, run `pnpm typecheck` and reuse Metro with `./scripts/dev mobile local`. Build again when native dependencies or Expo native configuration change, or when the change needs release-mode verification.
- For a development client, run `./scripts/dev ios local` or `./scripts/dev android local`. Boot the target first. If native Expo settings changed, run `APP_PROFILE=local pnpm --filter @howuliking/mobile exec expo prebuild --platform ios` or the equivalent for Android before building.
- For an iOS release-mode check without Metro, run `./scripts/dev ios:release [simulator-udid]`. It builds and installs on a booted simulator. If more than one is booted, use the UDID reported by `./scripts/dev mobile:doctor ios`.
- For an Android release-mode check without Metro, run `./scripts/dev android:apk`. It selects JDK 17, uses the host emulator ABI and Gradle caches, and saves a local-profile APK to `.dev/mobile/android-local.apk`. Add `--offline` when dependencies are cached or `--prebuild` after changes to native Expo settings. Set `MOBILE_ANDROID_JAVA_HOME` or `MOBILE_ANDROID_ABI` if your emulator setup needs a different JDK path or ABI.
- Install the APK with `./scripts/dev android:install [serial]`. This replaces the local build in place and forwards the API, auth and staged-upload ports. Pass an explicit serial for a USB-connected device.
