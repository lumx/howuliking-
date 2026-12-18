# Signed Android builds

## Workstation artifacts

On 18 December 2026, [0.1.35 (38)](https://github.com/lumx/howuliking-/commit/460266377cd7713d884326c8a0cc04c697114823) passed the signed APK checks and upgraded build 37 on the beta emulator without changing the first installation time. The app opened to Terms of Use. Session continuity beyond that prompt and physical push delivery remain unverified. The private APK and checksum downloads passed signed access and unsigned denial checks.

On 17 December 2026, `workstation-apk-check` verified **0.1.34 (37)** against [the mobile source at 2ea3646](https://github.com/lumx/howuliking-/commit/2ea364618f274f8f91d473c5ed27ce2995314327) with **0.1.33 (36)** as the signed predecessor. Build 37 includes reconnect changes and predates the personal template library update. The check covers the packaged source, signer and increasing version code. Device installation, notification delivery and the installed download route require [separate checks](../runbooks/android-push-release-check.md#private-beta-release).

## Earlier emulator checks

These are historical emulator checks for the invited beta. Verify the [installed site](../runbooks/README.md#existing-persistent-k3d-beta) and [physical delivery](../runbooks/android-push-release-check.md#device-rehearsal) separately. Each build upgraded its predecessor in place.

| Build | Version | Verified on the emulator |
| --- | --- | --- |
| 31 | 0.1.29 | On 11 December the original install time, signed-in session and notification settings survived the upgrade. Physical push delivery remained unverified. |
| 30 | 0.1.28 | On 10 December the signed-in account opened the revised notification settings. The Gmail check covered both appearances and six-digit copy. |
| 29 | 0.1.27 | A synthetic creator opened an approval and a removal, appealed and reopened the restored round. |
| 28 | 0.1.26 | A synthetic creator kept the session, submitted an appeal and opened its outcome from the inbox. |
| 27 | 0.1.25 | The session and saved ballots survived the SVG parser update. The profile illustration matched build 26. |

## APK checksums

| Build | SHA-256 |
| --- | --- |
| 38 | `bd6835e00f59afed9ee78b81bbb73f617e55c116c1df1d14c41ca45cfa06574f` |
| 37 | `579e365a7e66a875bf52665f96d5f800737104ae92fd28684c8a248368a026c5` |
| 36 | `382585d4ab2ffcdaea55cc8023e31c82295cca684b8ac25f6b888bed87dceebf` |
| 35 | `5a10520e58934c39d07d5e4f702b553d29abe36fc588184f52b7f6c88db199e2` |
| 31 | `3ac451e24acccd9093efbffd6d948ca70e99e8e35c9e66041b1242cf62dcb437` |
| 30 | `40d89263da626d781163af717f1c0e4c400de26fe732dd52ad33e228963de756` |
| 29 | `6bb72bedd33baac951643d5cdd53b9b2bfc194f28f3390c7bed6073140d886ed` |
| 28 | `faa5c232371ba8caf03a0af7786730e1fee3ee744f23fb748f5ac3e4e1be0718` |

[Build 31 source](https://github.com/lumx/howuliking-/commit/5e47b31360ea06b3304199f536dd8fda0eccdb3b) · [Original release notes and server checks](https://github.com/lumx/howuliking-/tree/3d6a930a3177f7632196e9161021f1110ad711e8/docs/releases)
