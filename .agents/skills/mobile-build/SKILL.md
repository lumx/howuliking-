---
name: mobile-build
description: Build or reuse Expo artifacts for local devices, signed rehearsals and invited-beta mobile releases.
---

# Mobile build

## Invited beta

Require working push configuration in each release candidate. Follow the [private beta release procedure](../../../docs/runbooks/android-push-release-check.md#private-beta-release) for artifact checks, handset verification and distribution.

**Android.** From the repo root, use JDK 25 for OpenAPI generation. Set `ANDROID_HOME` and `MOBILE_ANDROID_JAVA_HOME` to the SDK and a full JDK on Linux. JDK 17 is the documented baseline. The full Android Studio JBR JDK 25 was also verified with this repo's Gradle 9.4.1 release build. Have the release secret store supply the signing file paths and Firebase client file path expected by [the build script](../../../scripts/android-device-apk). The native config plugin pins the Firebase project ID to `how-u-liking` and validates the project and package in the supplied Firebase client file. The staged build sets `MOBILE_FIREBASE_ANDROID_ENABLED=true` so React Native autolinking keeps the Firebase app and messaging modules enabled after the temporary client-file path is unset.

```sh
./scripts/dev api:generate
./scripts/android-device-apk workstation
```

The script installs dependencies once in its staging workspace and writes the signed APK to `.dev/mobile/android-workstation.apk`. Reuse the pnpm store, Maven dependencies and Gradle wrapper and dependency caches across trusted builds. Keep isolated staging directories and signing inputs out of the caches.

**iOS.** Use EAS's managed macOS build and dependency caches. Use the `live-store` EAS profile for TestFlight. It requires the Firebase client plist for `com.howuliking.app`, production APNs signing, and the repository's OpenAPI generation hook with JDK 25. For the `.dev` bundle on registered devices, use the internal `workstation` profile with the matching preview plist. From the repo root run:

```sh
(cd apps/mobile && eas build --platform ios --profile live-store --non-interactive)
```

**Build credentials.** Use the CI secret store for the Android keystore, password and `EXPO_TOKEN`. Materialize Android signing files outside the checkout with owner-only permissions and delete them after signing. Supply the Firebase client plist through an EAS file variable and keep Apple signing and submission keys in the Expo or Apple credential store. Give the R2 upload step its own bucket-scoped credentials. Keep the Firebase sender credential on the workstation. Keep credentials out of build logs, source control, `EXPO_PUBLIC_*`, caches and artifacts.

## Local development and rehearsals

- For the physical Firebase rehearsal, reuse the signed dev APK with `scripts/mac-device install [ADB_SERIAL]` (USB by default, explicit transport for paired Wi-Fi) and the prepared dev simulator app with `scripts/mac-device simulator [UDID]`. Rebuild only when the app or build inputs change. [Rehearsal build instructions](../../../docs/runbooks/android-push-release-check.md#macbook-with-one-android-phone)

- For JavaScript or TypeScript edits with an installed development client, run `pnpm typecheck` and reuse Metro with `./scripts/dev mobile local`. Build again when native dependencies or Expo native configuration change, or when the change needs release-mode verification.
- For a development client, run `./scripts/dev ios local` or `./scripts/dev android local`. Boot the target first. If native Expo settings changed, run `APP_PROFILE=local pnpm --filter @howuliking/mobile exec expo prebuild --platform ios` or the equivalent for Android before building.
- For an iOS release-mode check without Metro, run `./scripts/dev ios:release [simulator-udid]`. It builds and installs on a booted simulator. If more than one is booted, use the UDID reported by `./scripts/dev mobile:doctor ios`.
- For an Android release-mode check without Metro, run `./scripts/dev android:apk`. It selects JDK 17, uses the host emulator ABI and Gradle caches, and saves a local-profile APK to `.dev/mobile/android-local.apk`. Add `--offline` when dependencies are cached or `--prebuild` after changes to native Expo settings. Set `MOBILE_ANDROID_JAVA_HOME` or `MOBILE_ANDROID_ABI` if your emulator setup needs a different JDK path or ABI.
- Install the APK with `./scripts/dev android:install [serial]`. This replaces the local build in place and forwards the API, auth and staged-upload ports. Pass an explicit serial for a USB-connected device.
