# Android 0.1.29 (build 31)

If an upload record is damaged, the app uses the saved draft to check whether the round was published. It shows the receipt for a sent round and keeps the draft if it cannot confirm delivery. Moderation alerts reopen the selected decision after sign-in. Round sent alerts and voting reminders now reach the app while it is open, even with analytics disabled.

The [signed build source](https://github.com/lumx/howuliking-/commit/5e47b31360ea06b3304199f536dd8fda0eccdb3b) passed 60 Node tests and 281 Jest tests. On 11 December 2026 the invited-beta emulator upgraded from build 30 in place. The first-install time and signed-in session were preserved. The tester could open notification settings, and the installed APK matched SHA-256 `3ac451e24acccd9093efbffd6d948ca70e99e8e35c9e66041b1242cf62dcb437`. Physical handset push delivery remains unverified for this build.

The mobile release retained chart 0.16.4 at Helm revision 58 and Flyway V76. Both API replicas passed admission checks. The workstation passed 28 endpoint and metric checks and 61 queries across seven dashboards. Firebase remained enabled for the sender and public registration stayed closed.
