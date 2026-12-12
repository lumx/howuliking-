---
name: mobile-debug
description: Diagnose device connectivity, sign-in, session restore, deep links, downloads and push fixtures in the Local Expo app.
---

On the device host run `./scripts/dev mobile:doctor android` or `./scripts/dev mobile:doctor ios` on Mac. This checks devices, API (8080), Kratos (4433) and Mailpit (18025). Separately verify the installed `com.howuliking.app.local` app and [workstation upload path](../../../README.md#connect-a-local-client) on 9090.

| Device | Inspect | Relaunch with saved data |
| --- | --- | --- |
| Android emulator | `adb devices`, then `adb -s "$ANDROID_SERIAL" reverse --list` | `./scripts/dev mobile:relaunch android "$ANDROID_SERIAL"` |
| iOS Simulator | `xcrun simctl list devices booted` | `./scripts/dev mobile:relaunch ios "$SIMULATOR_UDID"` |

Check installation with `adb -s "$ANDROID_SERIAL" shell pm path com.howuliking.app.local` or `xcrun simctl get_app_container "$SIMULATOR_UDID" com.howuliking.app.local`. Refresh Android mappings with `./scripts/dev android:ports "$ANDROID_SERIAL"` after confirming the target. ADB forwards only to the device host. Use existing workstation connections.

- Reopen a synthetic invitation through [signed login and relaunch](../../../docs/development.md#signed-local-smoke). For downloads distinguish fresh verification, receipt, ready email and transfer. Preserve the account and link on retry.
- Check installation opt-in, OS permission and Activity using the [local push fixture](../../../docs/development.md#debug-the-api-on-the-workstation) with external delivery off.
- Collect native logs locally and correlate [backend failures](../backend-debug/SKILL.md) by request ID. Keep codes, link fragments and archives private.
