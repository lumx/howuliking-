---
name: mobile-debug
description: Diagnose the how u liking? local Expo build on iPhone simulators and Android emulators, including ADB connections, API and auth reachability, and session relaunch checks.
---

# Mobile debugging

- Run `./scripts/dev mobile:doctor ios` or `./scripts/dev mobile:doctor android` before debugging sign-in. It reports Spring, Kratos ingress, Mailpit, and the target's status without printing HTTP bodies or credentials.
- On Android, `./scripts/dev android:ports [serial]` forwards Spring, Kratos and staged uploads. USB rehearsals require the physical device serial as the argument. Use the reported serial when multiple emulators are running. If ADB reports `unauthorized`, unlock the emulator and approve its debugging prompt. If the saved AVD stays unauthorized, use a disposable AVD and a separate ADB server and keypair. Point the helpers at it via `ADB_SERVER_SOCKET`.
- Run `./scripts/dev mobile:relaunch ios [simulator-udid]` or `./scripts/dev mobile:relaunch android [emulator-serial]` to test process restart with the existing session and app data.
- For auth diagnosis, use a synthetic account and read its fresh code in local Mailpit. Run `node scripts/test-local-auth.mjs` to check Kratos code auth and signed API access independently of the native app. Correlate API failures using the request ID and the local Spring log described in [README.md](../../../README.md).
- If local container services are down, check `podman machine list`. The Docker-compatible socket and the fallback used by `./scripts/dev check` are documented in [AGENTS.md](../../../AGENTS.md).
