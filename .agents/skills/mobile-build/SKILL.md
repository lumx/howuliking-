---
name: mobile-build
description: Build the how u liking? Expo app locally for an iPhone simulator or Android emulator, including standalone Android APKs for release-mode checks.
---

# Mobile build

- For JavaScript or TypeScript edits with an installed development client, run `pnpm typecheck` and reuse Metro with `./scripts/dev mobile local`. Build again when native dependencies or Expo native configuration change, or when the change needs release-mode verification.
- For a development client, run `./scripts/dev ios local` or `./scripts/dev android local`. Boot the target first. If native Expo settings changed, run `APP_PROFILE=local pnpm --filter @howuliking/mobile exec expo prebuild --platform ios` or the equivalent for Android before building.
- For an iOS release-mode check without Metro, run `./scripts/dev ios:release [simulator-udid]`. It builds and installs on a booted simulator. If more than one is booted, use the UDID reported by `./scripts/dev mobile:doctor ios`.
- For an Android release-mode check without Metro, run `./scripts/dev android:apk`. It selects JDK 17, uses the host emulator ABI and Gradle caches, and saves a local-profile APK to `.dev/mobile/android-local.apk`. Add `--offline` when dependencies are cached or `--prebuild` after changes to native Expo settings. Set `MOBILE_ANDROID_JAVA_HOME` or `MOBILE_ANDROID_ABI` if your emulator setup needs a different JDK path or ABI.
- Install the APK with `./scripts/dev android:install [serial]`. This replaces the local build in place and forwards the API, auth and staged-upload ports. Pass an explicit serial for a USB-connected device.
