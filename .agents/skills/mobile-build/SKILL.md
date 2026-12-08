---
name: mobile-build
description: Build or reuse Expo apps for local devices and signed beta releases.
---

# Mobile build

- **Local builds.** Confirm the profile and target device. Reuse an installed development client for JS and TS edits. Follow the local commands when you need a new client or a release-mode build. [Local build commands](../../../README.md#run-locally)
- **Verification.** Regenerate the API client when the contract changes or the client is missing. Run the affected tests and type-check. Use the signed smoke for sign-in, invitation return, and ballot persistence. [Test commands](../../../README.md#verify) · [Signed smoke](../../../README.md#signed-local-smoke)
- **Beta releases.** Verify the candidate against the current source and previous signed APK. Check an in-place upgrade and handset push before distribution. Publish the versioned artifact and checksum only when the user has authorized distribution. [Build, verification, and distribution](../../../docs/runbooks/android-push-release-check.md#private-beta-release)
