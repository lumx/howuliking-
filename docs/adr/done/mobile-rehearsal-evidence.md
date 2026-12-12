# Mobile and handset rehearsal evidence

[Full record at 3d6a930](https://github.com/lumx/howuliking-/blob/3d6a930a3177f7632196e9161021f1110ad711e8/docs/adr/done/mobile-rehearsal-evidence.md) includes the detailed checks and supporting evidence. Use the [operator guides](../../runbooks/README.md) for current procedures.

## Android observability rehearsal · 9 December 2026

Two Android 17 emulator sessions ran the Local release build against disposable application and Umami Compose projects. Synthetic accounts signed in with Kratos and a local Mailpit inbox. The test covered these paths.

| Path | Observed result |
| --- | --- |
| Product analytics | Umami showed `APP_ACTIVE`, `BELL_OPEN`, and `COMPOSER_OPEN` after the app’s opt-in. Withdrawal on the second emulator removed the first emulator’s events and pseudonymous visitor record. The API rejected the previous grant revision. A separate signed API test rejected a pre-consent event, deduplicated a repeated submission, and exported a queued event exactly once after the Umami database restarted. |
| App diagnostics, Loki, and Tempo | An inbox request returned a controlled 404. The diagnostic row, redacted Loki log, and Tempo trace shared the same correlation identifiers. Grafana read the diagnostics row through its read-only data source. The inbox subsequently returned 200. Withdrawing diagnostics on the second emulator erased the first emulator’s diagnostic row. |
| GlitchTip | The app’s JavaScript and native crash fixtures each produced a report. Both reports omitted user, request, and breadcrumb fields. |
| Prometheus, Alertmanager, and push worker | Seven scrape targets were healthy. Mailpit received firing and resolved emails for a temporary rule. A signed local push fixture produced an accepted delivery metric, a Loki record, and a linked Tempo worker trace. The test APK lacked the Android notification permission, so OS-level push delivery remained unverified. iOS was outside this Fedora run. |

## Synthetic consent, attribution and restore

Two signed sessions exercised consent, attribution and withdrawal. Offline withdrawal survived an Android process restart. [Live collection gates](../todo/0006-beta-product-analytics.md) remain separate.

## Completed redesign work

The gallery, voter and host flows, photo framing, people, settings and templates shipped for the invited beta. See [ADR 0009](0009-mobile-redesign-and-photo-framing.md).

## Follow-up to the mock fidelity review

The ballot and template editor shared the rating control. The framing study compared the feed thumbnail with the openable photo. [Original review and device comparisons](https://github.com/lumx/howuliking-/blob/3d6a930a3177f7632196e9161021f1110ad711e8/docs/design/mock-fidelity-review.md)

## Android presentation review · November 26, 2026

The walkthrough covered send recovery, Friends, Home and the bell. Private submitted ballots appeared in Profile.

## Host ballot results checked on 29 November 2026

The host could select a voter and see their per-question scores including zero. The ballot view omitted submission time.

## Verification on 1 December 2026

The review covered profile, activity, people, groups, templates, shared links, creation, voting and settings.

## Mobile route and recovery audit

The 3 December audit checked routes, dialogs, offline recovery and lost access. Device retests followed.

## Populated workstation walkthroughs · 3 December 2026

Two Android 17 development walkthroughs ran on Fedora from a checkout based on `36efe63`. These were engineering tests. The [participant protocol](../todo/0008-beta-user-testing-and-release-evidence.md) measures unaided use.

## Gap closure retest · 3 December 2026

Android 17 Local 0.1.16 build 18 exercised template return, camera drafts and recovery after a lost ballot reply. Switching accounts denied private access. The repeat preserved deep list positions.

## Android emulator follow-up · 4 December 2026

Android 17 x86_64 used an isolated user and QA package for development and signed Local builds. Physical device and distribution checks remain separate.

## Test harness verification · 8 December 2026

The 8 December run passed 173 API, 43 notification worker, 58 Node and 242 Expo cases.
