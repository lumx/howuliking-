---
name: mobile-build
description: Build or reuse Expo artifacts for local devices, signed rehearsals, and invited-beta mobile releases. Publish verified Android beta APKs to Cloudflare.
---

# Mobile build

## Workstation beta iterations

For an installable beta on Android, the signed workstation APK includes both arm64 phones and x86_64 emulators. One build serves both. Use the existing emulator for an in-place update. A disposable AVD is useful for a separate clean-install check.

1. From the repository root, inspect the current changes including untracked native modules, migrations and lockfiles. Identify the last tester APK and compare its version code with `apps/mobile/app.json`. Use `./scripts/dev api:generate client` before local type checks when the contract changed or the client is missing. Run the mobile type check and affected tests. Check backend and sender compatibility when testing features that write a new event or need a migration.
2. To reuse an APK, run `scripts/workstation-apk-check CANDIDATE.apk` with `ANDROID_HOME` set. It checks the signature, source hash, package version, both ABIs, compiled Firebase components and endpoint configuration. Rebuild when inputs or the selected signing or Firebase configuration changed. For a new numbered candidate, add `--previous PREVIOUS.apk` to verify that the trusted signer is the same and the version code increases. This check also runs during release packaging.
3. Build from the current checkout using the Android instructions below. Keep the prior numbered artifact before replacing the build output. Copy the verified APK to a versioned filename for the tester and record its SHA-256 from the checker output.
4. Use `adb devices -l` and `adb -s "$serial" emu avd name` to select the requested emulator. If it is stopped, reopen the saved AVD with its desktop window and wait for `sys.boot_completed` to read `1`. Record the installed package version, then run:

   ```sh
   adb -s "$serial" install -r "$apk"
   adb -s "$serial" shell am start -W -n com.howuliking.app.dev/.MainActivity
   adb -s "$serial" shell dumpsys package com.howuliking.app.dev | grep -E 'version(Name|Code)=|firstInstallTime='
   ```

   Confirm the expected screen is visible and leave the emulator open. A signature conflict or downgrade needs the matching candidate. Preserve the existing installation and session.

5. Finish each successful Android beta release build by publishing the verified, versioned APK and its SHA-256 checksum to Cloudflare. Use the private R2 release bucket and the commit-and-build path in the [private beta release procedure](../../../docs/runbooks/android-push-release-check.md#private-beta-release). If the workstation uses its temporary Cloudflare share, publish the same versioned files there and record the share expiry. Download the APK through the resulting expiring link and compare its SHA-256 with the verified local APK. Include the version, build number, link, and expiry in the release handoff. If publishing or verification fails, keep the signed APK and report the blocker so the upload can be retried with the same file.

## Invited beta

Require working push configuration in each release candidate. Follow the [private beta release procedure](../../../docs/runbooks/android-push-release-check.md#private-beta-release) for artifact checks, handset verification and distribution.

**Android.** From the repo root, use JDK 25 for OpenAPI generation. Use the pnpm version pinned in the root package manifest. Set `ANDROID_HOME` and `MOBILE_ANDROID_JAVA_HOME` to the SDK and a full JDK on Linux. JDK 17 is the documented baseline. The full Android Studio JBR JDK 25 was also verified with this repo's Gradle 9.4.1 release build. Have the release secret store supply the signing file paths and Firebase client file path expected by [the build script](../../../scripts/android-device-apk). The native config plugin pins the Firebase project ID to `how-u-liking` and validates the project and package in the supplied Firebase client file. The staged build sets `MOBILE_FIREBASE_ANDROID_ENABLED=true` so React Native autolinking keeps the Firebase app and messaging modules enabled after the temporary client-file path is unset.

```sh
./scripts/android-device-apk workstation
```

The script regenerates the TypeScript client before selecting the Gradle JDK. It installs dependencies once in its staging workspace and writes the signed APK to `.dev/mobile/android-workstation.apk`. Reuse the pnpm store, Maven dependencies and Gradle wrapper and dependency caches across trusted builds. Keep isolated staging directories and signing inputs out of the caches.

**iOS.** Use EAS's managed macOS build and dependency caches. Use the `live-store` EAS profile for TestFlight. It requires the Firebase client plist for `com.howuliking.app`, production APNs signing, and JDK 25 in the EAS build environment. The post-install hook generates the TypeScript client before native compilation. For the `.dev` bundle on registered devices, use the internal `workstation` profile with the matching preview plist. From the repo root run:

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
