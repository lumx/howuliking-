---
name: mobile-build
description: Build and verify Local Expo clients on Android emulators and the Mac iOS Simulator for how u liking? development.
---

Follow the [development environment rules](../../../AGENTS.md#environments). Test Android on any emulator host and iOS on the Mac. Keep the workstation backend unless the user explicitly changes it. Run dedicated accessibility checks only when explicitly requested.

For JS-only local work, reuse an installed client where it supports the native modules in the change. Regenerate the API client after a contract change. [Local commands](../../../README.md#run-locally)

For native changes, build the affected Local client on its device host. Use `./scripts/dev android local` or `./scripts/dev ios local` for development. For a build without Metro, use `./scripts/dev android:apk` and `./scripts/dev android:install "$ANDROID_SERIAL"`, or `./scripts/dev ios:release` on the Mac. Verify the Local profile and connection to the disposable workstation backend with [mobile-debug](../mobile-debug/SKILL.md).

When changing a dependency override, run a frozen install and both the full and production pnpm audits. Exercise the consumer that loads the changed dependency. For changes to Jest instrumentation or file matching, use a coverage run with a source file that produces a coverage row. Run [mobile verification](../mobile-verify/SKILL.md) for the affected code.
