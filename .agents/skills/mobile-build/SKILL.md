---
name: mobile-build
description: Build how u liking? Local Expo clients and signed invited-beta APKs, and verify in-place Android upgrades.
---

For JS-only local work, reuse an installed client where it supports the native modules in the change. Regenerate the API client after a contract change. [Local commands](../../../README.md#run-locally)

For the invited beta, compare the checkout with the source of the last verified APK and the installed backend. A newer mobile release can contain changes absent from main. Set the version code above the previous signed APK, then build with `scripts/android-device-apk workstation`. Run `scripts/workstation-apk-check --previous PREVIOUS.apk CANDIDATE.apk` against the generated sources with the site's signing fingerprint. [Release inputs and signing](../../../docs/runbooks/android-push-release-check.md#private-beta-release)

On the selected emulator, record the installed package version and first-install time, upgrade in place, reopen a signed-in route and verify the same installation. Distinguish emulator results from handset push delivery. Keep a versioned APK and checksum together. [Artifact handoff](../../../docs/runbooks/android-push-release-check.md#share-the-verified-android-apk)
