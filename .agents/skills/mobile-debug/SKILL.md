---
name: mobile-debug
description: Diagnose Local Expo sign-in, session recovery, invitation and download links, and notification fixtures during how u liking? development.
---

Follow the [development environment rules](../../../AGENTS.md#environments). Test Android on any emulator host and iOS on the Mac. Keep the workstation backend unless the user explicitly changes it. Run dedicated accessibility checks only when explicitly requested. Check the package profile and selected device with `./scripts/dev mobile:doctor android`. Use `ios` for a requested iOS diagnosis. On Android, verify the ADB server and serial before changing forwards. For a Local build, verify that the service ports reach the workstation. [Device commands](../../../README.md#run-locally)

For login or invitation failures, exercise the link from the installed app through sign-in and relaunch with a synthetic account. For a GDPR download, distinguish the fresh verification code, request receipt and ready email. Preserve the existing account and link through a retry. Record the observed screen and transfer outcome without copying the link fragment, email code or ZIP. [Signed smoke](../../../docs/development.md#signed-local-smoke) · [Download flow](../../../docs/runbooks/gdpr-requests.md#download-first)

Collect native logs on the device host. Correlate API failures on the workstation using [backend-debug](../backend-debug/SKILL.md) and the [workstation diagnostics](../../../AGENTS.md#workstation-diagnostics). Run the signed smoke locally when working on the workstation.

Use the [Local push fixture](../../../docs/development.md#debug-the-api-on-the-workstation) to check OS permission, the account’s installation opt-in and Activity with external delivery disabled.
