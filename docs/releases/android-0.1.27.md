# Android 0.1.27 (build 29)

**Round sent** confirms publication. **Round approved** opens the round after its wording and photo pass moderation, or after a reviewer keeps a reported round. A creator receives one approval per round. Observation flags leave the round available for review.

**Content removed** opens the affected post’s title and policy reason without loading its image. The creator can request human review within 90 days. **Moderation appeal reviewed** shows the reviewer’s explanation and opens a restored round when available. Device notifications use the installation’s push opt-in and the account’s Round updates preference. The in-app inbox works independently.

The invited beta deployed chart 0.16.1 at revision 53 with schema V75. All four server artifacts passed the configured high- and critical-severity scan. The server and sender suites passed 260 tests. The desktop moderation desk passed eight tests, and the mobile app passed 59 Node tests and 273 UI tests.

The signed APK upgraded build 28 in place on the beta emulator. The signed-in QA creator opened an approved post, opened a removal, submitted an appeal, saw it pending, read the overturned result, and reopened the restored post. The live navigation check used synthetic decisions and inbox entries. Disposable PostgreSQL and sender tests covered decision production, device compatibility, and preference checks. Physical-handset notification delivery remains unverified for this build.

APK SHA-256 `6bb72bedd33baac951643d5cdd53b9b2bfc194f28f3390c7bed6073140d886ed`.
