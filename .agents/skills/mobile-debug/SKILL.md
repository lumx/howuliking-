---
name: mobile-debug
description: Diagnose device connectivity, sign-in, session restore, deep links, downloads and push fixtures in the Local Expo app.
---

Run `./scripts/dev mobile:doctor android` or `./scripts/dev mobile:doctor ios` on Mac. This checks devices and the public API and identity endpoints through Cloudflare. Use an approved account. Verify the [client configuration](../../../README.md#connect-a-local-client) and upload path separately.

| Device | Inspect | Relaunch with saved data |
| --- | --- | --- |
| Android emulator | `adb devices` | `./scripts/dev mobile:relaunch android "$ANDROID_SERIAL"` |
| iOS Simulator | `xcrun simctl list devices booted` | `./scripts/dev mobile:relaunch ios "$SIMULATOR_UDID"` |

Check installation with `adb -s "$ANDROID_SERIAL" shell pm path com.howuliking.app.local` or `xcrun simctl get_app_container "$SIMULATOR_UDID" com.howuliking.app.local`. Only for undeployed backend changes, prefix build, launch and doctor commands with `MOBILE_BACKEND=local`. For that mode refresh Android mappings with `MOBILE_BACKEND=local ./scripts/dev android:ports "$ANDROID_SERIAL"` after confirming the target. ADB forwards only to the device host. Use existing workstation connections.

- On the isolated backend only, reopen a synthetic invitation through [signed login and relaunch](../../../docs/development.md#signed-local-smoke). For downloads distinguish fresh verification, receipt, ready email and transfer. Preserve the account and link on retry.
- On the isolated backend only, check installation opt-in, OS permission and Activity using the [local push fixture](../../../docs/development.md#debug-the-api-on-the-workstation) with external delivery off.
- Collect native logs locally and correlate [backend failures](../backend-debug/SKILL.md) by request ID. Keep codes, link fragments and archives private.
