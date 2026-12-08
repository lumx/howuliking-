---
name: mobile-debug
description: Troubleshoot Expo sign-in, navigation, session recovery, and signed handset push.
---

# Mobile debugging

- **Local connectivity.** Run `./scripts/dev mobile:doctor ios` or `./scripts/dev mobile:doctor android`. Check that the selected target is awake, unlocked, and running the Local app. Check Android port forwards after reconnecting. [Device commands and logs](../../../README.md#run-locally)
- **Sign-in and navigation.** Run the signed API smoke first on a disposable stack with synthetic accounts. Then run the native smoke on the selected device to check invitation return and ballot persistence after relaunch. Keep codes, tokens, and private screenshots out of shared logs. [Signed smoke](../../../README.md#signed-local-smoke)
- **Handset push.** Check the installed Firebase project, OS permission, **Push on this phone**, and the matching sender. Record provider acceptance, handset arrival, and where tapping the notification opens. [Device rehearsal](../../../docs/runbooks/android-push-release-check.md#macbook-with-one-android-phone) · [Beta handset checks](../../../docs/runbooks/android-push-release-check.md#private-beta-release)
