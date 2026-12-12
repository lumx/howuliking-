# Signed Android builds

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
| 31 | `3ac451e24acccd9093efbffd6d948ca70e99e8e35c9e66041b1242cf62dcb437` |
| 30 | `40d89263da626d781163af717f1c0e4c400de26fe732dd52ad33e228963de756` |
| 29 | `6bb72bedd33baac951643d5cdd53b9b2bfc194f28f3390c7bed6073140d886ed` |
| 28 | `faa5c232371ba8caf03a0af7786730e1fee3ee744f23fb748f5ac3e4e1be0718` |

[Build 31 source](https://github.com/lumx/howuliking-/commit/5e47b31360ea06b3304199f536dd8fda0eccdb3b) · [Original release notes and server checks](https://github.com/lumx/howuliking-/tree/3d6a930a3177f7632196e9161021f1110ad711e8/docs/releases)
