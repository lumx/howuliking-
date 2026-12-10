---
name: mobile-debug
description: Diagnose how u liking? Expo sign-in, session recovery, invitation and download links, and notification delivery.
---

Check the package profile and the selected device with `./scripts/dev mobile:doctor android` or `ios`. On Android, verify the ADB server and serial before changing forwards. A Local build uses local service ports and the invited beta uses its compiled HTTPS origins. [Device commands](../../../README.md#run-locally)

For login or invitation failures, use the signed API smoke with a disposable Kratos and Mailpit stack, then exercise the link from the installed app through sign-in and relaunch. For a GDPR download, distinguish the fresh verification code, request receipt and ready email. Preserve the existing account and link through a retry. Record the observed screen and transfer outcome without copying the link fragment, email code or ZIP. [Signed smoke](../../../README.md#signed-local-smoke) · [Download flow](../../../docs/runbooks/gdpr-requests.md#download-first)

Use the Local auth smoke workflow on the candidate branch to reproduce a signed API failure on a disposable hosted stack. Use the device rehearsal above for failures during app sign-in or relaunch. [GitHub Actions](../../../README.md#github-actions)

For push, check OS permission, the account's installation opt-in, Firebase project and active sender. Record provider acceptance, device arrival and tap destination separately. [Device rehearsal](../../../docs/runbooks/android-push-release-check.md#macbook-with-one-android-phone)
