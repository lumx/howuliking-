---
name: mobile-debug
description: Diagnose local Expo builds, signed device rehearsals and invited-beta push delivery.
---

# Mobile debugging

- If an invited-beta phone misses a notification, verify the installed build uses the expected Firebase project, then check OS permission and **Push on this phone**. Verify the actual beta namespace runs the Firebase sender with matching credentials. Record provider acceptance, observed handset arrival and the authorized tap destination separately. [Private beta release procedure](../../../docs/runbooks/android-push-release-check.md#private-beta-release)

- For the signed dev handset session, run `scripts/mac-device check` from a zsh login shell. Start the rehearsal with `scripts/mac-device observe` after shutdown. Use the [device checklist](../../../docs/runbooks/android-push-release-check.md#macbook-with-one-android-phone) for the HTTPS forwards, dashboards and synthetic accounts. After a Wi-Fi reconnect, verify the selected transport with `adb -s "$serial" reverse --list`. The commands below target the local profile.

- For a list request returning 400 after an API change, compare the sent enum and filters to the [OpenAPI contract](../../../backend/openapi/openapi.yaml). Regenerate with `./scripts/dev api:generate client`. Reload the first page after changing sort or filters to obtain a fresh cursor.
- Run `./scripts/dev mobile:doctor ios` or `./scripts/dev mobile:doctor android` before debugging sign-in. It reports Spring, Kratos ingress, Mailpit, and the target's status without printing HTTP bodies or credentials.
- On Android, `./scripts/dev android:ports [serial]` forwards Spring, Kratos and staged uploads. For local-profile testing over USB, pass the physical device serial. Use the reported serial when multiple emulators are running. If ADB reports `unauthorized`, unlock the emulator and approve its debugging prompt. If the saved AVD stays unauthorized, use a disposable AVD and a separate ADB server and keypair. Point the helpers at it via `ADB_SERVER_SOCKET`.
- Run `./scripts/dev mobile:relaunch ios [simulator-udid]` or `./scripts/dev mobile:relaunch android [emulator-serial]` to test process restart with the existing session and app data.
- For auth diagnosis, use a synthetic account and read its fresh code in local Mailpit. Run `node scripts/test-local-auth.mjs` to check Kratos code auth and signed API access independently of the native app. Correlate API failures using the request ID and the local Spring log described in [README.md](../../../README.md).
- If local container services are down, check `podman machine list`. The Docker-compatible socket and the fallback used by `./scripts/dev check` are documented in [AGENTS.md](../../../AGENTS.md).
