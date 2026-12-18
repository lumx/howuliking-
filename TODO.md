# how u liking? MVP checklist

## Expo Android visual review · local development build

Working tree at `58719b2`. New x86_64 debug client, synthetic demo data, Expo Fast Refresh after UI edits. Screenshot comparisons remain local.

- [x] Sign-in and profile setup — keep the email field beside its instructions. Separate account deletion from consent and verify the account options dialog.
- [x] New round — inspect custom time entry with keyboard, reopen the saved 75-minute timer and check preset and date layouts at enlarged text.
- [x] Photo — inspect drawing selection, cancel two strokes, save text, switch to crop, collapse editing and check preview alignment.
- [x] Invitations — select a group plus individuals, search, remove one member and check the new count without sending.
- [x] Templates — create a demo template, check the picker and library separately, apply questions and inspect deletion selection without confirming.
- [x] Home and voting — inspect large text, zero rating, partial and review states, host results, swipe confirmation and restored visibility.
- [x] Account and people — inspect profile, history, alerts, notification preferences, settings, friends and groups.
- [x] TypeScript, lint and whitespace checks passed. Cold relaunch after density changes did not reproduce the Expo Router linking warning.
- [ ] Live Discover, signed-in network recovery, iOS and release builds remain outside this demo pass.

## Mobile UI follow-up · second review

Working tree based on `58719b2`. Checked items describe implementation and source review. Device and interaction testing remain separate. Earlier check results below predate these changes.

### New round
- [x] 01 Clearing a question keeps the keyboard open. Removal uses an explicit action.
- [x] 02 Custom duration replaces presets and keeps errors beside its fields.
- [x] 03 Timer choices set a duration. The previous additive shortcuts are retired.
- [x] 04 Use a compact template action in both question editors.

### Choose friends and Invite more
- [x] 05 Review selected friends across searches and remove individual selections.
- [x] 06 Move group editing into review. Convert only confirmed friends and leave saved groups intact.
- [x] 07 Separate unavailable selections from eligible friends without duplicating the directory.
- [x] 08 Prevent empty and unconfirmed sends. Keep delivery recovery available and read-only.
- [x] 09 Use the same friend terminology in the picker, recovery and limit errors.

### Templates and Discover
- [x] 10 Name the selection action and show the deletion or phone-copy count once.
- [x] 11 Reduce creation prominence in populated libraries.
- [x] 12 Put phone and account destinations under one save action. Retain sync retry.
- [x] 13 Stage sort, default preference, rating and tags until Apply. Cancel discards edits.

### Photo editor
- [x] 14 Cancel and Android Back discard the active tool session. Done commits its changes.
- [x] 15 Separate replacement from layer controls. Keep crop gestures on the photo after Edit crop.
- [x] 16 Explain layer limits and allow removal of a stroke when reopening a full drawing.

### Home and voting
- [x] 17 Scale the invitation poster and its editor preview together. Move voting above metadata on short screens.
- [x] 18 Keep one progress count and highlight the first missing answer. Zero remains an answer.

### After-check
- [x] Reviewed empty, pending, over-limit, search, cancellation, retry and large-text branches in source.
- [x] Reviewed the local Android views above and updated timer, template, photo, recipient and ballot tests to match the current controls.

## Mobile hardening · screen-by-screen follow-up

The baseline was the working tree at `58719b2`, including the preceding screenshot fixes. The 38 numbered entries follow the original audit table. Verification notes distinguish device checks from automated coverage.

### New round and deadline
- [x] 01 Use the actual deadline as the starting duration. Verify 60 + 5 = 65 and preserve saved timers.
- [x] 02 Show presets first, reveal custom duration and date controls on demand.
- [x] 03 Keep timer confirmation and cancellation together when content scrolls.
- [x] 04 Separate optional configuration from photo, title and questions.
- [x] 07 Align title label, example and validation copy.
- [x] 08 Make question reordering visible and retain move/remove actions.
- [x] 09 Give the editable deadline a label, value and edit affordance.
- [x] 11 Standardize round details and friend selection terminology.

### Photo editing and invitations
- [x] 05 Put editing actions below the image. Group replacement and advanced operations.
- [x] 06 Explain group membership and let senders change the selection safely.
- [x] 10 Group and label both tappable crop previews.
- [x] Recheck existing framed previews, separate drawing and text tools, bottom Done and trailing Edit photo.

### Home, voting and results
- [x] 12 Focus and flag the first unanswered question.
- [x] 13 Keep progress and review within reach on long ballots.
- [x] 14 Disclose named ratings before voting and again before submission.
- [x] 15 Stack the rating status at large text sizes.
- [x] 16 Prevent orphaned score denominators and crowded host rows.
- [x] 17 Use compact home search with full contextual labels.
- [x] 18 Identify hide and unhide actions directly.
- [x] 19 Unify zero and star controls without conflating zero and unanswered.
- [x] 20 Expand individual ratings inside the voter list.
- [x] 21 Keep round context on missed votes.

### Templates and Discover
- [x] 22 Simplify discovery cards and avoid duplicate preview indicators.
- [x] 23 Prioritize using a template and group secondary actions.
- [x] 24 Make saving simple while retaining private, local and editable copies.
- [x] 25 Separate advanced filters from common options.
- [x] 26 Remove irrelevant search and instructions on empty libraries.
- [x] 27 Simplify private creation and optional publication fields.
- [x] Retain tab spacing, selection, favourite access and one overflow control on owned cards.

### Profile, friends and groups
- [x] 28 Keep decoration clear of Edit at 200% text.
- [x] 29 Disambiguate people with usernames.
- [x] 30 Restore accepted friend links after reopening, including interrupted requests.
- [x] 31 Separate group deletion from Save and keep confirmation.
- [x] 32 Link empty member lists to Add friends without losing edits.
- [x] 33 Improve name tracking and weight.

### Account and settings
- [x] 34 Return from verification to the original data download securely.
- [x] 35 Keep policy warnings readable after the notification timeout.
- [x] 36 Isolate uncertain notification saves and retain controls.
- [x] 37 Group onboarding disclosures and separate deletion.
- [x] 38 Retain download failure context, support recovery and defer inbox read until load.

### Additional findings from regression checks
- [x] Home — remeasure the wordmark and invitation copy when Android text size changes while the screen is open. Repeat 100% → 200% at 320 dp and across light and dark mode.
- [x] New round — shorten the placeholder to fit narrow screens and keep Text and Draw stationary as Undo appears.
- [x] Round details — avoid duplicating Share and Report in both the toolbar and options. Keep a direct report action when no menu is needed.
- [x] Discover — remove the repeated Templates heading. Use Search results for matching queries.
- [x] Downloads — keep support errors and retries visible, preserve the original verification route, and leave unread notifications alone until the matching request loads.

### Verification
- [x] Run baseline screen tests, then repeat after changes.
- [x] Check Android native layouts against the audit at normal and large text sizes.
- [x] Check types, lint, mobile tests, API compatibility, docs and full project verification.
- [x] Record native coverage gaps and restore the emulator.

#### Before and after evidence

| Area | Before | After |
| --- | --- | --- |
| Automated baseline | 113 tests passed in nine screen suites. An old test required the first timer shortcut to replace the default hour. | 175 passed in the expanded twelve-suite batch. New assertions cover the default timer, individual recipients and first missing rating after zero. |
| New round | Default duration showed zeros. At 2× text, only Cancel was initially visible. | On Android, adding five minutes to the hour saved 1 hour 5 minutes. Confirmation and Cancel stayed visible above the keypad. |
| Photo and selection | Editing competed with form controls. A group selection locked individual rows. | Used synthetic artwork to check text, ink, both previews, keyboard, validation, draft restoration and Edit alignment. Converted a group to individuals and deselected one without sending. |
| Home and voting | Search truncated, a denominator wrapped, and the ballot status broke inside a word. Review stayed at the bottom. | Checked 320 dp at 2× text, including live size changes. Review revealed the first missing question. Checked inline host ratings and missed-vote context. |
| Library and people | Prior screenshots showed overlapping tabs and redundant indicators. Edit collided with the profile star. | Rendered the picker with synthetic populated rows and the empty demo state. Checked large-text profile, usernames and group edit controls. |
| Account | Reopen and foreground tests reproduced stale link actions. Download tests caught missing retries and wrong verification returns. | Focused Spring and generated client tests cover accepted, absent and revoked link states. Screen tests cover download return, policy warnings and independent switches. |
| Full project | The system Java runtime lacked a compiler. | The complete `./scripts/dev check` passed using the local JDK 25. Maven reported 430 passing tests, moderation 10, mobile UI 427, mobile logic 65 and visual tooling 9. |

After the live text-size fix, `./scripts/dev quiet mobile:verify` and the mocked iOS, Android and layout presets passed. Documentation validation covered 65 guides.

Native evidence is from the isolated Android Local app with synthetic data. Live email, remote delivery, signed-in production data, physical camera handling and native iOS were not exercised. A live server must deploy the additive friend-link field before older server responses can confirm an earlier acceptance. Removed the test app, generated Android project and port forwarding, then restored the original viewport, appearance and text scale.

## Templates mobile audit · 18 December 2026

- [x] Confirm existing compact library cards, toolbar selection, empty-row removal and Unrated state in the current source.
- [x] Protect unsaved edits on Back and route removal. Allow uninterrupted question rewrites.
- [x] Clarify each audience before selection, publication, validation and the save footer.
- [x] Improve field contrast, search scope, preview labels, action progress, tags and ranking context.
- [x] Keep the entire question set when previewing only three prompts. Add Show all for longer listings. Group expanded content, separate favourite and preview targets, keep text legible when pressed and show opening progress.
- [x] Provide move and remove options, restore validation focus, keep the full description error above the keyboard and use a circular radio fill.
- [x] Explain vanished listings, retry the failed open, distinguish empty and filtered results, and recover failed local reads without hiding available online templates.
- [x] Verify on Android with a separate Local build. Exercised the demo library, validation, discard guard, reordering, save, preview, deletion confirmation and round handoff. Checked both appearances, a shorter viewport, 130% and 165% font scale. Synthetic native views covered public visibility and a ten-question Discover listing, including Show all and opening progress. Removed the test app and restored emulator settings.
- [x] Encrypt interrupted template edits per account, restore the save retry key and tags, and remove drafts on save, discard or account deletion. Avoid replaying an uncertain public save when the owner narrows access.
- [x] Add Discover skeletons and keep each tab’s filters, scroll position and page depth. Refresh access using fresh cursors. Keep Retry available after denial.
- [x] Open all questions in a scrollable preview with Use in a round pinned when space permits. Check the first and last question at 200% Android text size with synthetic action labels expanded by over 30%.
- [x] Force-stop and reopen the Android demo, resume the draft, inspect TalkBack focus on Back and the question field, save and confirm the draft disappears. Remove the Local build and restore emulator settings.
- [x] Isolate draft recovery in its own hook. Batch rapid edits, flush on background or blur and cancel queued writes on discard. Keep failed backups separate from uncertain server requests, preserve edition attribution and require explicit save after recovery.
- [x] Verify the Linux working tree based on `0d6957f`. All 124 focused tests across eleven suites, mocked Android and iOS checks, `./scripts/dev quiet mobile:verify` and documentation checks passed.
- [ ] Verify native iOS and VoiceOver on a Mac. Check spoken feedback throughout with TalkBack, real translations and signed-in tab restoration on devices.
- [ ] Exercise offline recovery, account switching and revocation against an isolated signed-in backend. Automated tests cover these risks with simulated sessions.
- [ ] Validate the three-question preview cutoff with users.

## Backend simplification and isolated beta rewrite · 17 December 2026

Keep the existing beta data and migration history intact. Use synthetic data for isolated rehearsals. Mark work complete only with evidence. The targets of 53–60 tables and 96–98 active operations are estimates. Preserve behavior and capacity first.

- [x] **1 · Audit the baseline.** At V88 on the working tree based on `1b7dc19`, the audit counted 105 OpenAPI operations across 84 paths, 44 additional HTTP handlers, 65 application tables, 224 indexes including Flyway and materialized indexes, 92 foreign keys, 23 application triggers and 30 recurring Spring entry points across configurations.
- [x] **1 · Isolate the rewrite.** `RewriteDatabaseTest` verifies separate Flyway history in `howuliking_v2`, rejection of the V1 schema and repeatable migrations. [Local setup and rollback](docs/runbooks/workstation-benchmarks.md#isolated-rewrite)
- [x] **2 · Retire obsolete infrastructure.** The V2 catalog has 60 application tables and 212 indexes. Removed upload buckets, push subscription versions, four settings triggers, unused photo columns, the old score trigger and two redundant report indexes. Catalog, role, erasure, authorization, replay and push checks passed.
- [x] **3 · Simplify template storage.** Ordered prompt arrays and a single interaction row replace four tables. `TemplateStorageRewriteTest` covers bounds, edits, copies, concurrent updates, rating eligibility and counter reconciliation. Export tests verified zero-based order and account isolation. With 1,000 synthetic templates, `RewriteFootprintTest` measured 18,002 → 4,001 physical row writes, 68% less relation growth and 75% less WAL.
- [x] **3 · Compare template statistics.** Retained striped counters and materialized rankings after [concurrent writes and ranking parity checks](docs/runbooks/workstation-benchmarks.md#rewrite-measurements).
- [x] **4 · Consolidate contracts.** 96 active OpenAPI operations in the local rewrite, 105 in the existing API. The shared specification has 108. `RewriteApiTest` checks route registration, group replacement versus deltas, sharing revisions and atomic interactions. Mobile adapter tests cover explicit null, omission and V1 fallback. Activity and reviewer clients use paged reads. Preferences share a single write path.
- [x] **5 · Simplify jobs.** Five retention schedules now share bounded drains. Keep the 30 existing entry points for their separate deadlines and roles. Idle template polling falls to once per eight seconds. V89 adds a one-minute photo sweep lease. Locked-row, retry and lease recovery tests passed.
- [x] **6 · Compare voting designs.** Retained queued summaries. `RewriteVotingBenchmarkTest` reconciled synchronous, queued and on-demand totals. `RewriteLifecycleTest` verified zero-score replay, one completion notification and vote removal during erasure. [Latency and WAL](docs/runbooks/workstation-benchmarks.md#rewrite-measurements)
- [x] **7 · Review ownership.** Kept separate preference grants, moderation policies, shadow decisions and consent records. V2 stores all download hashes in one revocable set. Retry, expiry, erasure, authorization and reviewer checks cover these boundaries. [Ownership decisions](ARCHITECTURE_REVIEW.md#isolated-backend-rewrite)
- [x] **8 · Verify all layers.** Linux workstation, working tree based on `1b7dc19`. `./scripts/dev quiet check` passed including 354 backend tests, 65 notification tests, mobile, contract generation and moderation. The first release check missed dynamic retention deletes. Updated the grant scanner and checked the V2 delete list. `./scripts/dev quiet release:check` and documentation validation across 65 guides passed. Updated the architecture, diagrams, configuration and operator guides.
- [x] **9 · Simplify template reads.** Directory cards, exports, attribution and account cleanup use the same interaction record. V90 provides a read-only projection over existing V1 data. V90.1 removes three compatibility views from the isolated rewrite. `WorkstationRecoveryTest` verifies populated V89 upgrades, legacy writes and loss of read access after a source grant is revoked. [Migration order](docs/runbooks/workstation-postgres.md#template-interaction-reads)
- [x] **10 · Check private links and revocation.** The V2 API and lifecycle tests cover redacted share errors, reviewer removal, device reassignment, retained Activity and account erasure. The device and live portions of R6 and P2–P4 remain open. On the Linux working tree based on `1b7dc19`, 132 tests in 17 focused backend classes passed along with the database grant checks, release checks and guide validation.
- [x] **11 · Check the installed workstation and candidate chart.** On 17 December 2026 the invited k3d beta served Helm revision 71 (chart 0.17.2+beta.infrastructure.1) and Flyway V81. The [cluster checks](docs/runbooks/README.md#existing-persistent-k3d-beta), both API admission scrapes, reviewer isolation, closed registration, six public pages and store preflight passed. Chart 0.17.3 rendered with revision 71 values and passed Kubernetes server dry-run validation for 130 resources and two hooks. No hook ran and the candidate binaries remain unqualified on this cluster.
- [x] **12 · Rehearse database recovery locally.** [WorkstationRecoveryTest](backend/src/test/java/app/howuliking/WorkstationRecoveryTest.java) restored a synthetic V81 application archive into an empty database, applied migrations through V89, wrote a legacy rating and verified V90 reads and permission revocation. A separate synthetic Umami archive retained website configuration and restored all 11 measurement tables empty. This covers the archive filters only for Umami. R4 and R5 still require a matched recovery rehearsal.
- [x] **13 · Deploy the V1-compatible simplifications.** [Helm revision 73 and V90](docs/adr/done/workstation-release-evidence.md#v90-workstation-beta-on-17-december-2026) passed the workstation beta checks with the existing infrastructure chart. V2 was still isolated at this revision.
- [x] **14 · Promote V2 on the workstation.** [Flyway V91 and Helm revision 75](docs/adr/done/workstation-release-evidence.md#primary-v2-backend-on-17-december-2026) migrated existing data to 60 application tables and 212 indexes. API and privacy workers share one storage layout. Mobile source uses V2 edits by default. Existing V1 routes use the same services. Functional tests and public routing checks passed. Signed client distribution and device evidence remain separate.
- [x] **15 · Complete the API cutover.** [Helm revision 76](docs/adr/done/workstation-release-evidence.md#v2-api-cutover-on-17-december-2026) supersedes revision 75’s compatibility routes. Both profiles now use the same 96 operations. Older clients using retired routes need an update. V91 remains unchanged.

**Capacity qualification deferred by owner.** The previous database comparisons are recorded in the [workstation guide](docs/runbooks/workstation-benchmarks.md#rewrite-measurements). No 30-minute V2 qualification has been run.

## Workstation product review · 3 December 2026

The host and voter walkthroughs exercise the short private feedback loop. The companion signed API run exercised photo delivery, authenticated media and ballot replay in disposable services. The next product question is whether a returning host can send without help and whether an invited voter can find the receipt and understand when group averages appear. [Findings and verification](docs/adr/done/mobile-rehearsal-evidence.md#populated-workstation-walkthroughs--3-december-2026)

### Gap closure and retest checklist

Each item stays open until the required evidence is recorded. The follow-up starts from the fixes and Android walkthroughs in the review above.

- [x] **1 · Confirmed ballot receipt.** Signed Android recovered a committed ballot after its reply was lost and reopened the original three zeros. Focused tests cover the saved timestamp through reconnect, denial, and the 30-second access expiry.
- [x] **2 · Unrated rounds.** The signed Android Home feed displayed **No ratings yet** on the unvoted fixtures. Numeric zero stays distinct in the row rendering and ballot regressions.
- [x] **3 · Canceled photo picker.** Home hides the blank checkpoint and preserves usable drafts. The Android cancel walkthrough and Home regression passed.
- [x] **4 · Audience capacity.** The shared picker shows the known deduplicated selection and capacity. The signed initial send showed **1 selected · Room for 99 more**. The picker regression covers the 100-slot boundary.
- [x] **5 · Audience verification.** The focused tests cover preview failure, over-capacity and pending delivery. Signed Android showed empty-selection guidance and sent exactly once after a valid selection.
- [x] **6 · Top rated eligibility.** The directory regression passed for last-rating removal, unchanged eligibility in other sorts, and cursor continuation.
- [x] **7 · Shared template return.** Signed Android kept the existing title and photo across repeated shared-template selection. The cold signed-out link kept questions private, then restored the template after email sign-in and opened a draft with both ordered questions.
- [x] **8 · Home scroll position.** The rebuilt signed Android app held the exact page-two insets in both segments. Expired voting rows hid their content and returned to the same position after verification. Native search and filters stayed independent. Regressions also cover account changes and denial. [Screen contract](docs/adr/done/0009-mobile-redesign-and-photo-framing.md#screen-and-interaction-contract)
- [x] **9 · Demo coverage.** Route tests and the Android walkthrough cover a missed invite, a closed ballot with a saved zero and private aggregate, and a result at three votes. The demo now seeds once on the device and preserves fixture scores and local edits on reload.
- [x] **10 · Example prompts.** Onboarding uses a pizza round and demo templates include a board game. The Home copy test passed.
- [x] **11 · Photo variant benchmark.** Both distinct variants passed the signed rehearsals and mixed repeat. A single corrupt response failed the fixture even within the ordinary failure budget.
- [x] **12 · Deadline documentation.** The configuration guide matches the 14-day default, timer bounds, absolute deadline and manual closing. The signed Android composer showed the 14-day default.
- [x] **13 · Acceptance fixture.** The five-recipient PostgreSQL integration test verifies the explicit zero, hidden aggregates at one and two ballots, and 4.2 at three ballots after an exact replay.
- [x] **14 · Rollout and qualification documentation.** The brief and runbook distinguish Android distribution, the iPhone milestone, and the dated workstation result. Documentation checks passed.
- [ ] **15 · Participant evidence.** Observe an unaided host and voter against the timing and privacy comprehension protocol. Record repeat use after the consented 30-day observation window. [Participant protocol](docs/adr/todo/0008-beta-user-testing-and-release-evidence.md#reporting-and-decision-after-a-session) · [Measurement](docs/adr/todo/0006-beta-product-analytics.md)
- [ ] **16 · Signed native journey and accessibility.** Android passed capture and send, code sign-in, template return, lost-ballot recovery, account-switch denial, host results, and a 160% result and TalkBack focus check. Native iPhone, full spoken traversal, and distribution-signed device cases remain. [Android evidence](docs/adr/done/mobile-rehearsal-evidence.md#gap-closure-retest--3-december-2026)
- [ ] **17 · Capacity and handset timing.** The two-minute Compose repeat passed at the target API rates with 16 verified dual-variant uploads. A follow-up reproduced checkout failures on shared physical cores and eliminated them by running the Android build on separate cores. The shared vote lock and shorter receipt query passed the one-minute 8× concentrated test after ramp-up with 38,400 verified ballots. The API admission gate contained the abrupt 1× to 8× step and the three-minute mixed repeat. Paced replay reconciled all ballots, with a 4.28-second peak tally age in the mixed run. The 8× first-attempt failure gate still needs target-host qualification. [Burst admission evidence](docs/archive/workstation-performance.md#abrupt-burst-admission--4-december-2026) Batched PostgreSQL tallies reconciled all ballots in both one-minute 8× voting patterns and passed a paused-replay check on a smaller standby. Matched native Mac, target-host and representative handset measurements remain. [Ballot transaction evidence](docs/archive/workstation-performance.md#ballot-transaction-and-shared-round-lock--4-december-2026) [Workstation capacity sweep](docs/archive/workstation-performance.md#workstation-capacity-sweep--4-december-2026) · [Contention retest](docs/archive/workstation-performance.md#android-build-contention--3-december-2026) · [Capacity gate](docs/adr/in-progress/0001-workstation-beta-and-performance-testing.md#public-beta-release-gate)
- [x] **18 · Competing expiry sweepers.** The focused PostgreSQL test held one 100-round sweep open while a second committed a disjoint 100. A later sweep closed two more. The test checked exact Activity, eligible push, and unaffected future, closed and deleted rows.
- [x] **Final workstation retest.** Rebuilt and tested signed Local Android, reran the signed API flow and all automated suites, and verified the mixed-load and corrupt-thumbnail controls. The external evidence for items 15–17 remains open. [Retest evidence](docs/adr/done/mobile-rehearsal-evidence.md#gap-closure-retest--3-december-2026)

### Android and release follow-up · 4 December 2026

- [x] **Native demo persistence.** The Android development client kept the original 0, 4 and 5, all three votes, the 3.8 group average, and a newly created one-member group through force-stop, in-place reinstall, and sign-out/sign-in.
- [x] **Signed Local Android emulator.** Verified email-code sign-in, inbox read marks, an invited voter’s saved 0, 4 and 5, the host’s named receipt, and denial for the unrelated account. The receipt was readable in dark mode at 200% text. TalkBack read the checked zero and the host’s saved zero. Eight shaped invitation opens took 0.564–0.631 seconds. [Android evidence](docs/adr/done/mobile-rehearsal-evidence.md#android-emulator-follow-up--4-december-2026)
- [x] **Android fixes found in the rehearsal.** TalkBack now announces a changed score, including zero. The private round's **Sign in** action clears a rejected session and retains the original invitation through fresh email sign-in. The existing sign-in recovery screen handles a failed secure-storage clear.
- [x] **Signed service fixtures.** Fresh Mailpit codes, protected photo reads and retries, analytics withdrawal, two simulated Android registrations, session-scoped revocation and rejected late registration refresh passed against disposable services.
- [x] **Two-API workstation retest.** The current disposable Compose repeat reconciled 9,600 ballots, served all 35,200 reads and verified both variants of all 16 photos with zero failures or drops. [Mixed retest](docs/archive/workstation-performance.md#android-follow-up-mixed-retest--4-december-2026)
- [ ] **Participant and Android release evidence.** The unaided study and consented follow-up, full TalkBack traversal with default gestures, physical handset timings and push scenarios, exact Play candidate, and live email relay remain open. Matched Mac and target-host capacity evidence remains open in item 17.

iPhone testing, malware scanning, and human moderation are deferred at the owner's request.

## Repository and Android beta review · 4 December 2026

- [x] **Demo round publication.** The composer saves the round, unique audience, deadline, and both photo variants in the device’s demo storage. Retrying the same send returns the original round. The demo can recover an older draft that had entered the network upload queue. [Demo walkthrough](docs/development.md#review-the-local-app)
- [x] **Reminder compatibility.** The installed invited backend is Helm revision 22 on Flyway V55. A supported host response carries a reminder count of zero before sending. Older servers omit the count and the app hides the action. After an interrupted response the app confirms a saved reminder only when it reads a positive count. Send receipts and vote reminders depend on the V57 backend rollout. [Notification rollout order](docs/runbooks/android-push-release-check.md#sign-off)
- [x] **Notification recovery.** The restore script supports backups from V26 through V57 and applies the installation capability when the column exists. PostgreSQL cases cover V26, V56, and V57. [Recovery procedure](docs/adr/done/0005-push-notification-service.md#deployment-recovery-and-scaling)
- [x] **Android release verification.** The verifier checks the packaged API and sign-in addresses used at runtime, fixed invited admission, disabled crash reporting, and the expected push configuration on the signed artifact. Publish the exact verified source build and checksum. [Android handoff](docs/runbooks/android-push-release-check.md#share-the-verified-android-apk)

- [x] **Full verification.** The final project check passed 140 API tests, 42 sender tests, 268 mobile tests, OpenAPI generation, TypeScript, lint, and icon validation. Workstation packaging fixtures, public HTTPS checks, alert rules, and the documentation checks also passed.

- [x] **Workstation resource tuning and replica test.** Verified the larger live connection limits, PostgreSQL memory, statement tracking, readiness and Nginx worker limit. The ballot optimization passed the backend suites and the isolated four-API, two-sender replay. [Replica workload and outcomes](docs/archive/workstation-performance.md#larger-api-and-sender-replica-test--4-december-2026)

- [x] **Cross-application workload review.** V59 reduced tally statement time in the matched 8× run, and the bundled voter query preserved the conditional result contract. Mobile overload handling and the signed photo stress passed their correctness checks. The first ten seconds of an 8× spike remain the main admission target. [Performance ledger](docs/archive/workstation-performance.md#performance-improvement-ledger)

- [x] **Initial round and surge updates.** The opt-in primary snapshot cut the signed opening flow to one request. The warmed 8× phase passed its first-attempt gate with all 38,400 ballots reconciled. The 512 MiB standby rehearsal verified the visibility risk during replay lag. [Measured updates](docs/archive/workstation-performance.md#round-open-and-surge-updates)

## 7 December release qualification

- [x] Pin the committed candidate and predecessor builds with SHA-256 manifests.
- [x] Verify V57 restore, V59 upgrade and compatible API rollback on disposable data.
- [x] Measure rollout, replica restart and abrupt burst with PgDog at 16, followed by the monitored soak.
- [x] Benchmark local RTX 3090 inference and signed photo publication.
- [x] Verify repeat-read reductions on the existing Android emulator and capture request counts.
- [x] **Close CLI profiling and the four benchmark follow-ups.** Recorded JProfiler exports, the deep Activity query trial, paced and synchronized 4× bursts, photo worker polling, and delayed sender queue growth. [Profiling follow-up results](docs/archive/workstation-performance.md#profiling-follow-up-results)
- [x] **Close the How u Liking? workstation security review.** Verified Cloudflare Free and direct HTTPS, the V59 overload guard on Helm revision 27, recovery from the encrypted workstation archive, and signed Android emulator sign-in, voting and photo upload. [Security closeout](docs/adr/done/workstation-release-evidence.md#private-beta-security-closeout-on-7-december-2026)

[Performance ledger](docs/archive/workstation-performance.md#7-december-2026-release-qualification)

### Image moderation tuning closeout

- [x] **Resize new mobile round photos.** The upload flow targets 1,344 px at JPEG quality 88 and can use up to 1,440 px for panoramas. Existing prepared drafts and retries keep their saved bytes. Test JPEGs were about 9% smaller, and OCR read 62 of 64 labeled small-text lines at both 1,344 and 1,440 px. [Mobile photo contract](docs/adr/done/0009-mobile-redesign-and-photo-framing.md#photo-framing-upload-and-cache-policy)
- [x] **Tune OCR and the RTX 3090.** The workstation release configuration requests two OCR CPUs and allows up to three. With three API workers, one GPU slot and 72 signed uploads offered per minute, the higher limit raised the steady moderation rate from 67.25 to 70.38 per minute and lowered p95 from 38.8 to 14.7 seconds. Both ten-minute tests completed all 720 uploads after draining. [Workstation tuning](docs/runbooks/workstation-production-tuning.md#runtime-settings)
- [x] **Verify the workstation OCR release.** Helm revision 31 runs one ready OCR pod with a three-CPU limit, alongside three ready API replicas and one SingGuard GPU slot. The live OCR smoke test and cluster checks passed. [Rollout evidence](docs/adr/done/workstation-release-evidence.md#ocr-cpu-headroom-rollout-on-7-december-2026)
- [x] **Verify the signed local Android upload.** The app published a fresh picker photo and both approved JPEGs were read back from disposable storage. The detail was 1,344 × 747 px and the thumbnail was 160 × 160 px. [Android smoke evidence](docs/adr/done/workstation-release-evidence.md#signed-android-photo-resize)
- [x] **Verify sustained 72 uploads per minute in the parallel candidate.** Three API workers and one RTX 3090 slot matched 72.125 arrivals/min with 72.125 complete moderations/min in the steady window. Pending jobs stayed flat at three, and all 720 signed uploads passed moderation. [Matched soak evidence](docs/adr/done/workstation-release-evidence.md#parallel-ocr-and-singguard-soak)
- [x] **Deploy parallel photo moderation on the workstation.** Revision 32 runs the soak-tested API JAR on three ready replicas with one GPU slot and a three-CPU OCR limit. Cluster and public route checks passed. [Rollout evidence](docs/adr/done/workstation-release-evidence.md#parallel-photo-moderation-rollout-on-7-december-2026)

## Private beta follow-ups

The release ledger records the 2 December Activity and template-ranking rollouts, including the 0.1.2 in-place emulator upgrade and Cloudflare checksum match. Use the current cluster check to establish the installed Helm revision and readiness. Verify each new Android artifact against its own source and previous signed APK. [Release ledger](docs/adr/done/workstation-release-evidence.md) · [Backend operations](docs/runbooks/README.md#existing-persistent-k3d-beta)

On 1 December, the local 0.15.5 candidate passed 130 API tests, 35 sender tests, 129 mobile tests, TypeScript and mobile lint. The restricted V52 sender regression covers queue claims and cooldown writes after upgrade. The Linux release candidates passed synthetic Kratos sign-in and OpenBao recovery, and include the ingress OpenSSL update. That day's private Android APK was version 0.1.1, code 2, signed by the site certificate. Its compiled manifest and DEX include Firebase messaging and its mobile input hash matched the checkout. On the isolated Android 17 emulator, upgrading the prior signed build in place preserved its UID and first install time, and the app opened the sign-in screen. The disposable matched restore preserved three accounts, a ballot and both approved photo variants in 16 seconds. [Local recovery](docs/runbooks/production-secrets.md#disposable-matched-restore--1-december-2026) · [Security evidence](docs/archive/public-beta-security-review.md#linux-release-candidates--1-december-2026) · [Database upgrade rehearsal](docs/runbooks/workstation-postgres.md#v49-to-v52-rehearsal-on-1-december-2026)

- [ ] **Scan uploaded photos for malware.** Scan each uploaded photo variant on the server before making it available to phones. Block flagged files and keep uploads private while a scan is pending or unavailable.
- [ ] **Rehearse live owner moderation before expanding the cohort.** Deploy the tested triage and server-generated thumbnail candidate. Confirm that one report reaches the allowlisted owner, review and remove a harmless fixture, and verify that the invited tester loses access to the round and both image URLs. Inventory accessible rounds with older submitted thumbnails. [Moderation rollout](docs/runbooks/application-chart.md#invited-workstation-moderation)
- [x] **Authentication email templates and Courier delivery.** Compose and Helm use the same branded HTML and plain-text templates. Mailpit checks passed for sign-in, sign-up and verified email changes. The 500 ms poll reduced local request-to-inbox P95 from 1,023 ms to 510 ms. A queued code arrived after a temporary SMTP outage and completed sign-in. Alloy preserved fixed failure messages and dropped sensitive fixture fields. [Sign-in template](privacy-jobs/src/main/resources/courier/login_code/valid/email.body.gotmpl) · [Sign-up template](privacy-jobs/src/main/resources/courier/registration_code/valid/email.body.gotmpl) · [Verification template](privacy-jobs/src/main/resources/courier/verification_code/valid/email.body.gotmpl) · [Email delivery runbook](docs/runbooks/application-chart.md#authentication-email-delivery)
- [ ] **At the next beta rollout · Verify authentication email delivery.** Confirm the branded sign-in and email-change messages arrive through the beta SMTP relay and their codes work.
- [ ] **Before expanding the cohort · Capacity (0001).** One and two Linux APIs passed through the full target. Two APIs then recorded 144,000 ballots in 30 minutes with eight uploads stalled. Replica-lag denial, primary recovery and exact publication after failover passed. A candidate chart fix also passed a 532-request rollout and rollback retest. The matched native Mac comparison remains. [Sender measurements](docs/archive/workstation-performance.md#linux-sender-measurements-29-november-2026) · [Capacity targets](docs/adr/in-progress/0001-workstation-beta-and-performance-testing.md#public-beta-release-gate) · [Tuning results](docs/runbooks/workstation-production-tuning.md#measurements-on-28-november-2026)
- [ ] **Optional Telegram alerting (deferred).** Use the local Grafana alert inbox for now. When the operator is ready, connect Alertmanager to a private Telegram chat and verify that both a firing alert and its resolution arrive on the phone. [Alerting runbook](docs/runbooks/workstation-observability.md#private-alert-inbox)
- [ ] **Cloud rollout · Off-host backups and staffed alerts.** Keep recovery and alerts local during the workstation phase. In cloud, select an independent encrypted backup destination, a custodian and a staffed alert destination. The local V59 rehearsal restored both databases, approved photos and OpenBao from the encrypted workstation archive. Locate the independent inventory, then restore encrypted off-host copies of OpenBao, the identity and app databases and approved photos. Verify a surviving account, ballot, media access and privacy choices, then record recovery time and data loss window. Schedule the cold-host restart, external network checks and compatible rollback separately. [Recovery inventory and procedure](docs/runbooks/production-secrets.md#workstation-recovery-inventory-29-november-2026) · [Workstation procedures](docs/adr/done/0013-workstation-acceptance-and-store-review.md)
- [ ] **In parallel · Participant study (0008).** U1, U2 and U6 remain open for unaided participant observation of the revised UI. The engineering TalkBack results and remaining native test cases are recorded above. [Session protocol](docs/adr/todo/0008-beta-user-testing-and-release-evidence.md#a-session-a-tester-can-run)
- [ ] **Before publication · Privacy and store candidates (0003, 0014).** The homepage, child safety, support, privacy, terms and deletion pages passed the revision 71 store preflight. Complete the store disclosures. Verify release symbols, withdrawal, signed links, accessibility and account deletion on the exact store builds. Promote the tested invite-only artifact. The admission helper now targets the existing namespace. Six regression checks passed. The invited site remains closed to public registration. [Store checks](docs/adr/todo/0014-promote-the-running-workstation.md) · [Mobile scenarios](docs/adr/done/0009-mobile-redesign-and-photo-framing.md#implementation-checklist)
- [ ] **Verify a designated tester’s withdrawal on live beta · Product measurement (0006).** The approved beta opt-in and Umami export are running. On 9 December, the read-only check counted 25 events and successful reconciliation on all three API replicas. The synthetic Android run verified event reporting, outage recovery, and account-wide withdrawal. Repeat withdrawal with a designated live tester. [Analytics rollout](docs/adr/todo/0006-beta-product-analytics.md) · [Android rehearsal](docs/adr/done/mobile-rehearsal-evidence.md#android-observability-rehearsal--9-december-2026)
- [x] **Activity read and unread state.** The Activity API stores the first `read_at` in application PostgreSQL and counts visible unread items with a partial index. Opening the Home bell marks the visible inbox read in one indexed update. The unread dots from that opening stay visible during the visit. New arrivals keep their unread state. Mobile also marks individual items after their destination loads or by an explicit action. The Home bell refreshes on focus, foreground, and every 30 seconds while visible. Existing items start read on upgrade. The API tests cover bulk marking beyond the first page, ownership, hidden items, and later arrivals. Mobile tests cover preserving unread dots only for the current visit. [PostgreSQL index checks](docs/runbooks/workstation-postgres.md#activity-unread-index-and-bulk-marking)
- [ ] **Native notification verification.** Verify unread styling, two-device sync, offline retry, account switching, and access revocation on signed iOS and Android builds with push and product measurement disabled. Record real Android tray delivery and the exact Activity item opened in the signed-device rehearsal.
- [ ] **Firebase delivery and push opens in Grafana.** Qualify the FCM BigQuery export and Grafana BigQuery data source with a synthetic sender. Add provider acceptance and SDK delivery panels alongside the existing sender metrics. Add aggregate panels for observed taps, mature 24-hour open rate, ballot readiness, and attributed votes using a read-only PostgreSQL reporting view and the existing [push cohort SQL](scripts/analytics/beta-product-loop.sql). Reconcile tap counts with the mirrored Umami events. Show the data freshness and eligible denominators before comparing delivery and engagement. [Firebase export](https://firebase.google.com/docs/cloud-messaging/understand-delivery) · [Umami reporting](docs/runbooks/umami.md)
- [ ] **When preparing Hetzner · Revisit photo staging (0002).** Decide the staging lifetime on the target bucket, verify signed uploads and private reads, and observe an aged staging object expire while an approved photo survives. [Provider checks](docs/adr/done/0002-private-beta-photo-storage.md#rollout-verification)

The [security review](docs/archive/public-beta-security-review.md) records the implemented 30-second visibility deadline and 100-recipient limit. The [architecture](docs/diagrams/architecture.drawio) and [shared Helm profiles](docs/runbooks/application-chart.md) describe the placements for the capacity runs. One physical Android installation passed background and cold notification taps. Secure-lock and two-phone delivery remain in the [device procedure](docs/archive/split-host-rehearsal.md#physical-android-and-iphone-simulator). The [design gallery](docs/design/README.md) holds the mobile layout references.

## Deferred iPhone checks

- [ ] **Simulator UI and accessibility.** Finish the open M1, M4, M5, M6 and R3 scenarios below. Cover native menus, picker and share sheet, light and dark layouts, larger text, VoiceOver, slow connections and signed-in link routing. Record unaided participant observations separately under U1, U2 and U6. [Mobile scenarios](docs/adr/done/0009-mobile-redesign-and-photo-framing.md#implementation-checklist) · [Participant protocol](docs/adr/todo/0008-beta-user-testing-and-release-evidence.md#a-session-a-tester-can-run)
- [ ] **Physical iPhone and TestFlight.** After Apple enrollment and distribution signing, install the exact invite-only candidate on an iPhone. Verify Associated Domains and HTTPS Universal Links, Keychain session recovery, sign-out and account switching, the two-account photo and voting flow, Activity, access after decline or close, and fresh-auth account deletion. Record the build and iOS version. [Store promotion](docs/adr/todo/0014-promote-the-running-workstation.md) · [Release checks](apps/mobile/store/README.md)
- [ ] **iPhone privacy, accessibility and review.** Verify VoiceOver and accessibility settings on the signed candidate. On a consent-enabled test build, qualify native and JavaScript crash reports with matching symbols, offline retry and withdrawal. Complete the Apple privacy and accessibility disclosures and reviewer-access check for the selected build. [Privacy checks](docs/adr/todo/0003-privacy-and-gdpr.md#public-beta-checks) · [Store accessibility checks](apps/mobile/store/README.md#accessibility-verification)
- [ ] **Signed iPhone delivery.** Use the exact push-enabled TestFlight candidate with matching APNs credentials and verify its effective entitlement. Check permission, account opt-in, background and cold taps, account switching and withdrawal. Record provider acceptance, device arrival and the authorized Activity destination separately. Verify that in-app Activity remains available when the tester declines push. [Signed-device cases](docs/adr/todo/0008-beta-user-testing-and-release-evidence.md#device-checks-that-need-a-facilitator)

## Mobile presentation follow-up

Reviewed November 26, 2026. [Design decisions and participant tasks](docs/research/mobile-ui.md#notifications-feedback-friends-and-the-launcher) · [Android evidence and scope](docs/adr/done/mobile-rehearsal-evidence.md#android-presentation-review--november-26-2026)

- [x] **D04 · Unconfirmed round delivery.** Both send paths preserve the original attempt, show neutral uncertainty and provide **Check delivery**. Known rejections retain their correction.
- [x] **D06 · Add friends feedback.** One labeled button opens lookup. Username, relationship and sharing errors appear next to their own controls. Sharing keeps the username editable.
- [x] **D02/D09 · Inbox recency and announcements.** Today’s rows show a local time and older rows a date. Private times expire with their rows. Earlier-page errors stay in the footer. An ongoing refresh failure retains its first support reference and uses a polite announcement. [Interactive inbox](docs/design/screen-gallery.html#bell)
- [x] **D08 · Phone alerts and mobile error feedback.** Unavailable phone alerts direct people to Home’s bell. Denied device permission offers **Open phone settings**. The app uses inline errors for individual controls, banners for recoverable section failures, and retry states for failed initial loads. Notification settings and friend requests check the saved outcome after a lost response. Automated checks and Android emulator switch taps passed. [Feedback standard and verification](docs/design/README.md#error-feedback-across-mobile)
- [ ] **Signed release · Verify mobile error feedback.** Install the exact signed Android candidate in place and exercise the feedback checks. Record the screen reader, text scale, and build for each observation. The Local emulator evidence above covers two of the recovery paths. The iPhone work remains deferred. [Candidate checks](docs/design/README.md#verify-feedback-on-a-release-candidate)
- [x] **D01 · Launcher artwork.** Approved **#FFE600** and delivered the flat, adaptive, Play and Android monochrome assets from one editable SVG. [Artwork and reproducible exports](docs/design/icon-taxonomy.md#launcher-mark)
- [x] **D01 · Shared icon family.** All 56 glyphs have editable sources. Native icon names are type-checked, unknown topic IDs use the tag glyph, and the renderer’s unused font fallback is gone.

The checks below record the November 19, 2026 [product brief](PRODUCT_BRIEF.md) baseline and subsequent release work.

## Stable beta implementation scope

The returning host takes or chooses a photo, gives it a title, adds at least one question or selects a template, and sends it to the chosen friends. A fresh round and a new template both start with an empty question list. The friend opens the invitation, checks their 0–5 selections, and submits from the ballot. Round links remain private to invited accounts. Test onboarding separately from the returning-user flow.

| Work item | Scope | Acceptance |
| --- | --- | --- |
| B1 · Clean build | Expo config, EAS code generation, clean dependency install | Generate the shared client from the existing contract. Type-check and export iOS from source only, then verify on a signed build when available. |
| B2 · Round and ballot | Mobile draft, invite retries, short host flow, ballot and live close state | Reuse completed uploads, preserve the first invite attempt across an ambiguous response, keep zero distinct from unanswered, and refresh an open ballot after closure. |
| B3 · Database and runtime | Spring virtual threads, JDBC pool bounds, PgDog in Podman, hosted primary/replica routing, verified indexes | One PostgreSQL server locally. Keep writes, fresh authorization and read-after-write on the primary. Verify the proxy, Flyway, primary fallback policy, hot query plans and database failures. |
| B4 · Results and safety | Small-group results, permission revocation, moderation and retention, application responses and logs | Check host and voter visibility separately, report/remove behavior, denied requests, correlated errors and redaction. A reviewer and support contact are required for hosted beta. |
| B5 · Integrated pilot | iOS Simulator, disposable database, and distribution checks at release | Run the repository checks and simulate host, voter and outsider accounts where available. Verify local email, private links, Activity and recovery on this Mac. Verify production mail, Apple Universal Links, push and persistent volumes at release. |

Use native Expo and Spring Boot configuration, PostgreSQL constraints and Flyway, and the existing API generator. Keep the hosted primary sufficient for beta and add a replica when there is a verified use for it. The November 19 baseline deferred public template discovery, growth tooling, Android and App Store launch work. The redesign ADR records subsequent Android and discovery work.

### Local verification on November 19, 2026

- [x] **B1 · Build from source.** Frozen dependency install, EAS post-install code generation, and all three Expo profile configs passed. The current `./scripts/dev check` passed with 20 backend tests and mobile TypeScript checking, and the production-profile iOS JS export passed. Distribution signing and native release credentials are tracked in R4.
- [x] **B2 · Exercise the live API.** Ran five synthetic accounts against Spring Boot, PgDog, and PostgreSQL with real JWT decoding from a local fixture. Covered friend acceptance, overlapping group recipients, photo access, duplicate publication and ballots, zero scores, closure, blocking, and account deletion. Fault injection on the native send UI remains in M2.
- [x] **B3 · Verify the database setup.** Podman ran one PostgreSQL server and PgDog. Flyway applied V1–V7 and the planner selected all four V7 indexes for their targeted lookup or scan. In a separate disposable routing test, an ordinary query reached the primary and a marked query reached the streaming standby. A custom-format PostgreSQL backup restored successfully into a fresh database. A JVM thread dump confirmed a servlet request was running on a virtual thread. PostgreSQL kept its local defaults, including autovacuum. Review actual query volume, timeouts, and pool utilization in hosted dev before paying for a replica.
- [x] **B4 · Verify results privacy.** The live API withheld averages below three ballots, released averages at three, preserved a voter’s own zero, and returned names only to the host. A valid signed token from a deleted account received a correlated 403. Missing and expired tokens received a correlated 401. Push remained disabled while Activity continued to work.
- [x] **B4 · Verify database failure handling.** Stopping PgDog caused database readiness to return 503 and an authenticated API request to return a redacted 503 with the same request ID in the response and log. Readiness recovered after restart. The server log contained the exception class without fixture account addresses or credentials.
- [x] **B5 · Verify both roles on iOS simulators.** The light iPhone 17 showed the closed host round and named ballots. The dark iPhone 17e showed the voter’s own scores and the closed-round privacy message. This earlier run used synthetic in-memory sessions. R1 records the current SecureStore checks. M2 and M3 track the remaining native round interactions.

On November 20, `./scripts/dev check` passed with 26 backend tests, 18 mobile tests and TypeScript checking. A disposable V13 database upgraded through V15. The local iPhone Release build verified email sign-in, Activity, photo selection, the private audience, publication and the share sheet, a ballot with zero stars, decline and the unavailable invite link. Dark appearance at the largest text setting passed the Home, Activity and ballot layout checks. [UI review](docs/research/mobile-ui.md#verified-changes)

## Before inviting iOS beta testers

### Mobile send review on November 22, 2026

- [x] **Review the audience at Send.** New sends freeze the friends shown in the preview. The server still checks eligibility. Provider and delivery tests cover overlapping selections, group changes, older pending attempts, and returning to the editable draft after a terms denial.
- [x] **Recover an interrupted photo transfer.** On an iPhone 17 Pro simulator, a signed storage PUT returned 503. The sender closed the composer, saw the upload on Home and opened the published round when the missing variant finished automatically. On a Pixel emulator, the system picker supplied the photo. The standalone app restored its pending send after a force-stop and opened the round after storage recovered. The signed API returned exactly one round and one invited friend for each send.
- [x] **Respect cancellation and backoff.** The iPhone release build returned a stalled send to its editable draft. Android received a 20-second Retry-After, displayed the wait and made its next reservation after 20 seconds. Provider tests covered loss of the cancellation response, relaunch, and the race where publication finished first.
- [x] **Check interruption and accessibility on Home.** A signed iPhone round link opened the recovery screen during a local API outage and returned to the private round after retry. XCTest found no contrast, clipped-text or hit-region issues on Home with a pending upload in light appearance or in dark appearance with the largest accessibility text setting.
- [x] **Check mobile diagnostics and request correlation.** A stalled successful HTTP response body records a timeout with the response identifiers. The terminal reconciliation event links to the reservation trace when available. A live 401 carried the same request ID in the response header, Problem Details and local log. A bounded sample of 52 request-completion lines contained no fixture email, bearer credential or signed URL. The final repository check passed 59 backend tests, 32 mobile tests and TypeScript.
- [x] **Check Android picker interruption before Android distribution.** Physical round-gallery and avatar-picker recovery passed. The owner confirmed that the camera flow recovered after closing and reopening the app. [Handset results](docs/archive/device-sessions.md#usb-engineering-checks--30-november-2026)

Signed-device crash symbolication, hosted storage controls, hosted trace and alert qualification, and the TestFlight two-account smoke remain tracked in O1–O3 and R4 below. Ship the updated mobile build to beta testers after the compatible API. The Linux mixed-load and failover measurements are recorded in the capacity ADR. [ADR 0001](docs/adr/in-progress/0001-workstation-beta-and-performance-testing.md#public-beta-release-gate)

### Finish the core flows

- [ ] **M1 · Verify friend requests and blocking.** Activity and Friends now expose the existing people API. Prior simulator testing covered acceptance and both pickers. The PostgreSQL integration passed cancellation, decline, decline and block, removal, reporting, and unblock. Exercise those remaining actions in the simulator. A blocked account loses access to private rounds between the pair. [API contract](backend/openapi/openapi.yaml)
- [x] **M2 · Verify lost-response recovery in the iPhone Simulator.** The composer passed response loss and retry for photo upload and initial publication. PostgreSQL held one photo, one round, and one recipient. The local Release app also recovered an additional-invite receipt after response loss, termination and a group membership change. The database contained one send receipt and one new Activity item, and the later group member received no invitation. [Mobile API calls](apps/mobile/src/api.ts)
- [x] **M3 · Verify the private-beta round flow.** The operator accepted the end-to-end flow on the Mac and workstation. The signed rehearsal verified an overlapping audience, a dropped ballot response, an explicit zero and named host results. PostgreSQL stores the original submission time on retry. [Mobile acceptance](docs/adr/done/0009-mobile-redesign-and-photo-framing.md) · [Host ballot results](docs/adr/done/mobile-rehearsal-evidence.md#host-ballot-results-checked-on-29-november-2026)
  - On the distribution candidate, repeat sharing from another app, declined and unauthorized access, and the host and voter journeys after close. [Candidate scenarios](docs/adr/todo/0008-beta-user-testing-and-release-evidence.md#a-session-a-tester-can-run)
- [ ] **M4 · Verify the Home controls and quick-template flow.** Check month and year navigation, 10-point completion bands, half-star average bands, tie ordering, and **Include hidden**. Swipe right or open the card menu to hide and restore a round. A host can reorder and reuse a template, publish it, and share a working link. A second account can copy it and keep the copy after the original is unpublished. [Home rules](PRODUCT_BRIEF.md#sorting-and-hiding-on-home)

- [ ] **M6 · Check both appearances in the iPhone Simulator.** The local Release auth flow passed in light and dark mode. Exercise the remaining screens, including native menus, photo picker, share sheet, and error states. Check contrast and layout with larger text, including the keyboard-open recipient picker and recovery actions from the December layout pass. [UI research](docs/research/mobile-ui.md) · [Layout checklist](docs/design/README.md#checking-edge-states-across-the-app)

### Finish local authentication and release checks

- [x] **R1 · Verify local native sessions.** Xcode built and signed the generated local Release project using its default simulator signing settings. On the iPhone 17 Pro simulator (iOS 26.5), XCUITest registered through Mailpit, restored its SecureStore session on relaunch, stayed signed out across a second relaunch, signed in again, verified an email change, and deleted the account with a fresh code. Distribution signing and device Keychain checks remain in R4. [Local setup](README.md#run-locally)
- [ ] **R2 · Verify development integrations.** Use workstation Kratos, Mailpit, PostgreSQL and Spring. Run Android on any supported host or the iOS Simulator on Mac. Verify email-code sign-up and sign-in, verified email changes and account deletion, photo upload and removal, and Activity and notification routing with local fixtures. The local API smoke test passed Mailpit registration and sign-in, signed-token validation, verified address change, and scheduled identity removal after fresh-code deletion. The local Release simulator also passed the interactive account flow. [Environment setup](README.md)
- [ ] **R3 · Verify sharing.** XCUITest passed signed-out custom-scheme routing for round, friend, and unavailable template links. API integration covered neutral round and friend previews, install guidance with a synthetic URL, stranger denial, and public template copy and unpublish. Exercise valid signed-in and unauthorized links in the simulator. During release, verify HTTPS Universal Links with the production domain, Apple Team ID, bundle ID, and distribution build. [Apple Universal Links testing](https://developer.apple.com/documentation/technotes/tn3155-debugging-universal-links)
- [ ] **R6 · Verify logging and error handling.** The rewrite checks confirm that private template IDs stay out of error instances and completion logs and that a forged request ID is ignored. Local tests verified that selected API routes log their method, route template, status, duration and response request ID. The live auth and round smoke logged no fixture email addresses. Deletion cleanup uses separate attempt IDs and a failed account does not delay the rest of the batch. Check the remaining device and fault paths locally, and inspect production proxy and structured logs during deployment.
- [ ] **R7 · Verify production token handling before release.** Record the issuer, public key IDs, timestamps, request IDs, and pass/fail results. Keep credentials, JWT claims, account identifiers, and raw provider responses out of the evidence. [Token handling plan](TOKEN_HANDLING_PLAN.md), [Incident runbook](docs/runbooks/releases.md#auth-policy-and-incident-runbook)
  - [x] Verify locally with synthetic fixtures. `./scripts/dev check` passed with 20 backend tests and mobile type-checking. Real signature validation and loopback JWKS covered issuer denial, signing-key overlap and retirement after reloading the verifier, and HTTP 401, 403, and 503 responses. All five transport tests passed. All three Expo profiles resolved, hosted dev rejected HTTP, and the production iOS bundle exported with HTTPS fixtures. [Current transport suite](apps/mobile/test/api-transport.ui.test.js)
  - [x] Run the token-handling checks on iPhone 17 Pro (iOS 26.5 simulator). XCUITest passed on a Release build with local fixtures for OTP sign-in, one refresh and retry after a read returned `401`, explicit retry after a rejected write, authenticated image loading, session restore after relaunch, account switching, and local sign-out with both a successful and an interrupted server response. The app container held zero private image cache files after the test, which included a force quit and relaunch. A separate run without the Keychain entitlement verified the session recovery screen.
  - [x] Run the local Kratos and Mailpit stack and exercise real email codes, SecureStore, relaunch, and sign-out in the simulator. The provider session lasts up to 30 days and the RS256 JWT lasts 15 minutes. The transport tests verified concurrent unauthorized reads share one refresh and retry once.
  - [x] Verify Mailpit sign-in, profile setup, session restoration, and sign-out across relaunches in the Android emulator with the local Release build.
  - [x] The iPhone 17 Pro Release app restored its session after an in-place update and after an auth outage. A signed short-lived JWT renewed on return from the background. Provider revocation returned the app to sign-in, and local sign-out during an outage survived relaunch.
  - [x] The live API passed concurrent photo retries and account isolation for upload keys. Flyway migrated a disposable V8 schema to V9. The live API also passed publication retry, protected photo access, Activity with Firebase off, zero-star ballots, verified email changes, and fresh-code deletion. XCUITest opened the private photo from Activity and saved a zero-star ballot.
  - [x] Verify iOS reinstall and sign-out during pending renewal. The simulator retained the Keychain session across reinstall. Sign-out took effect while the test proxy held the renewal response and stayed cleared after relaunch.
  - [x] Leave the code screen during a delayed successful verification response. The native app stayed signed out after delivery and relaunch, with no JWT exchange for the abandoned attempt. A second account then signed in and opened its own profile.
  - [x] Exercise explicit retries in the round composer. After simulated response loss, the native app reused both keys and PostgreSQL recorded one photo, one round, and one recipient.
  - [ ] Verify sign-out during stalled cleanup in a Firebase-enabled test build.
  - [x] Verify wrong-issuer denial with an independent loopback issuer, HTTPS enforcement for deployed profiles, and redaction in local application logs.
  - [x] Verify native profile and photo fetches reject redirects to a second origin. The second loopback server received zero requests.
  - [ ] Verify production ingress redaction during deployment.
  - [ ] Rehearse urgent revocation with the deployment cache and rollout settings. Record the production issuer, public JWKS URL, algorithm, and lifetime during deployment and repeat the critical smoke checks using the release configuration.

### Hetzner production gate

- [ ] **R8 · Rehearse off-host OpenBao recovery on cloud rollout.** The beta starts with one persistent Raft member. Restore the site's own encrypted off-host snapshot onto an empty volume in an isolated recovery cluster. Have independent custodians unseal it with the original shares, then verify a marker from that snapshot reaches a disposable Kubernetes Secret. Record the backup timestamp, checksum, elapsed recovery time and result. [Recovery procedure](docs/runbooks/production-secrets.md#rehearse-loss-of-the-single-member)

### Set privacy and moderation rules

- [x] **P1 · Enforce the three-ballot threshold.** Voters can see their own scores at any size. Averages appear for voters when three ballots count, including after closure. Hosts see their round’s live aggregate and named ballots. The private-round integration and live HTTP smoke covered these rules.
- [ ] **P2 · Verify removal and retention.** V2 erasure also removes the deleted account’s interaction row and reconciles the surviving author’s counters. Blocking removes votes between the affected accounts. Account deletion removes that account's votes. Keep backups for 30 days and moderation reports for 90 days after submission. Local integration verified vote removal in both directions, summary recalculation on open and closed rounds, and moderation cleanup. The archive pruning test passed with synthetic files. Integration verified that named ballots disappear, the recipient loses Activity and direct photo access, and unblocking leaves earlier links unavailable. The local privacy page shows the three rules. Schedule the [backup policy](docs/runbooks/releases.md#backup-retention) on Hetzner at deployment.
- [ ] **P3 · Verify beta reporting and support.** The local V2 test verifies that reviewer removal hides a favourited template and denies its link, copy and interaction routes. Confirm text and photo filtering, in-app reports for rounds, accounts and public templates, blocking, a reachable support address, and a designated person to respond to beta reports. Use the existing moderation controls during beta. [Moderation controller](backend/src/main/java/app/howuliking/ModerationController.java), [Apple App Review Guidelines](https://developer.apple.com/app-store/review/guidelines/#user-generated-content)
- [ ] **P4 · Verify access revocation and qualify optional push.** A local V2 registration transfer cleared the previous user’s pending delivery and kept the invitation visible only to its original recipient. Require Firebase configuration for Android and iOS releases. Verify signed device delivery and keep Activity available to testers who decline push. Local integration verified that declined invites disappear from Activity and the recipient loses access to the round, results and photo. Local push fixture tests covered device withdrawal, category changes, token rotation and access loss after queue claim. A cold Activity link returned to Notifications after a local email-code sign-in on both the Android Emulator and iPhone Simulator. Repeat from a real tray notification on the signed build.

  - [x] Finalize push copy and qualify local delivery. Payload tests assert all five messages and their routing data for Android and APNs. A 300-delivery fixture burst drained in 0.20 seconds with a single Redis wake-up, down from 15.03 seconds. Provider diagnostics use aggregate quota and sender-project failure counts. [Current copy](notification-service/src/main/java/app/howuliking/notifications/FirebasePushGateway.java) · [Sender operations](docs/adr/done/0005-push-notification-service.md#operating-the-sender)
  - [ ] Qualify the implemented post-setup permission offer and bounded registration expiry on signed devices. Verify offline sign-out, stale registration retirement and account switching before live delivery. [Revised phone plan](docs/adr/todo/0006-beta-product-analytics.md#1-finish-the-phone-controls-before-enabling-delivery)
  - [x] Verified per-phone permission, return from OS settings, relaunch, the push-disabled build and the Home bell with all controls off on the iPhone Simulator and Android Emulator. Android also exercised offline withdrawal and signing in as another account.
  - [x] Verified the dedicated sender with disposable PostgreSQL and Redis. A late unregistration follows a rotated token, mixed responses acknowledge accepted jobs before cleanup, and a sender-project mismatch preserves the registration. The logical restore rehearsal preserved the original audience and admitted the restored installations to a new event. [Push ADR](docs/adr/done/0005-push-notification-service.md)
  - [x] Verified sender telemetry on a disposable stack. A signed friend request produced one full batch with 24 fixture acceptances and one rejection. Loki matched the API trace ID and Tempo retained its linked dispatch and provider child. Grafana loaded all 14 panels. Stopping the sender fired both scrape and primary-backlog alerts, which cleared on recovery. A primary outage returned readiness 503 and liveness 200. A graceful stop during a five-second provider call settled all 25 claimed jobs.
  - [x] Verified Redis and sender observability on a disposable stack. Grafana provisioned nine Redis panels and four additional sender panels. All 24 new queries returned series. With Redis stopped, its exporter stayed reachable, the sender stayed ready and polling delivered both fixture jobs. The Redis warning fired and cleared on recovery. The subscriber reconnected and the next event used a warm subscription.
  - [ ] Confirm the hosted sender and Redis scrape targets, exporter access and alert destination before enabling live delivery. Check private routing and token rotation with the operator on call.
  - [x] One and two senders passed all 24 trials across immediate delivery, slow mixed responses, cache eviction and a Redis outage. Each trial measured at least 1,000 warm full batches. The highest local P96 was 258.215 ms. An eligibility drill passed with Redis offline and after an empty-cache restart. A separate two-API workload published all 24 photos and recorded 2,400 ballots. The sender drained 26,400 deliveries in 1,056 full batches. [Linux sender trials](docs/archive/workstation-performance.md#linux-sender-measurements-29-november-2026) · [Performance ADR](docs/adr/in-progress/0001-workstation-beta-and-performance-testing.md#push-sender-qualification)
  - [ ] Complete the physical Android release rehearsal and record evidence for the signed Firebase configuration, identifier creation before opt-in, real permission prompt, delivery, cold and background taps, token rotation and unsubscribe. Verify APNs credentials and the equivalent flows on a signed iPhone before iOS distribution. Inspect all five lock-screen messages for names, round titles, photos and scores. Confirm friend alerts open Notifications and round alerts open the authorized round. [Device rehearsal](docs/runbooks/android-push-release-check.md#run-and-record)

### Verify public beta observability

- [ ] **O1 · Verify crash reporting and symbolication.** Prove JavaScript and native capture, offline retry with Spring down, release symbol uploads, and withdrawal on the signed iOS candidate. Repeat on Android before its beta. Leave crash ingestion off in tester builds until the platform checks pass.
- [ ] **O2 · Measure and alert under beta load.** Compare the 6 GiB and 8 GiB Podman settings if needed. The two-pod workstation test passed with eight stalled uploads, vote and Activity traffic, and telemetry enabled. Verify correlation across app, API and photo workers, resource use, and alert receipt on the workstation and Hetzner. Verify hosted storage lifecycle and signatures.
- [ ] **O3 · Complete telemetry and store disclosures.** Confirm the privacy inventory, notice, consent, deletion, retention, and access controls. Complete App Store and Google Play disclosures and record release evidence in [ADR 0003](docs/adr/todo/0003-privacy-and-gdpr.md).

- [ ] **O4 · Revisit standalone Docker log placement (deferred).** The small Docker JSON stdout and stderr logs stay under the NVMe-backed Docker data root. The invited node’s pod logs, Loki logs, and Tempo traces are HDD-backed. Fedora’s host journal is a separate NVMe-backed store. [Workstation log placement](docs/runbooks/workstation-observability.md#retention-and-disk-placement)

## Before submitting to the app stores

- [ ] **P5 · Verify live owner moderation.** Sign in to the Cloudflare Access console as the allowlisted owner. Submit synthetic reports from a tester account for a template, a round photo and an account. Verify triage, photo previews, dismissal, removal, the audit trail and immediate access revocation. The local browser fixture passed the signed report-to-removal flow. Verify denial for an ordinary browser account on the live Access policy before expanding the beta. [Moderation console](apps/moderation/README.md) · [Qualification evidence](docs/adr/done/workstation-release-evidence.md#browser-moderation-qualification-on-8-december-2026)
- [ ] **R9 · Publish the public website for Apple and Google Play.** Give how u liking? a public home page with the operator’s name and a monitored support and abuse contact. Reuse the existing support, privacy, terms and account-deletion pages. Explain how to report content without an account and how to request account and data deletion without the app. Verify the public HTTPS links while signed out, test the mailbox and deletion request, then enter the support and privacy details in both store listings and the deletion URL in Play Console. [Existing pages](backend/src/main/java/app/howuliking/LinkPages.java) · [Apple review](https://developer.apple.com/app-store/review/) · [Google Play user data](https://support.google.com/googleplay/android-developer/answer/10144311)
  - On 29 November, signed-out HTTPS checks returned 200 for support, privacy, terms and deletion. Support and deletion included email contact actions. The candidate implements the homepage and child safety standards. Both paths returned 404 on the deployed release. Verify mailbox receipt and a synthetic deletion request with the support operator.
  - [ ] For a Google Play Social listing, publish child safety standards that name the app and explicitly prohibit child sexual abuse and exploitation. Designate the child safety contact in Play Console and verify the in-app reporting and escalation process. [Google Play child safety standards](https://support.google.com/googleplay/android-developer/answer/14747720)
- [ ] **R4 · Prepare and verify the production release.** For same-site store promotion, retain the live beta accounts, identities, media and choices in place. A later host move requires a rehearsed transfer. Rehearse the application and Umami restores separately and verify withdrawals, deletions and retained history at cutover. [Continuity plan](docs/adr/todo/0006-beta-product-analytics.md#5-promote-the-live-beta) Build the `prod` artifact with a supported Xcode and SDK and verify it through TestFlight. Prepare store artwork, age rating, privacy disclosures, support and privacy URLs, and review access to a sample round. Repeat the critical sign-in, share, vote, report, and delete flows against production. [Apple submission requirements](https://developer.apple.com/news/upcoming-requirements/)
  - [ ] Before live collection, approve the purpose and legal basis in each intended EU member state and Kosovo for invited adults 18+, the choice and notice, operator access and applicable store disclosures. Rehearse 90-day raw-event expiry and erasure across the deployed stores and backups. Verify that the synthetic collector and its backups stay isolated during promotion. [Setup and restore](docs/runbooks/umami.md)
  - [ ] Decide production analytics purposes and defaults for the actual launch markets, age groups, data and providers. Record the legal basis or consent flow, withdrawal across devices, deletion, retention, privacy notice and store disclosures before enabling collection. Approve the expanded notification notice for the live cohort. Rehearse dispatch attribution, expiry and withdrawal on the signed builds before enabling tap collection. [Analytics decision](docs/research/beta-analytics.md#open-decision-before-collecting-beta-measurements) · [Privacy ADR](docs/adr/todo/0003-privacy-and-gdpr.md)
- [ ] **R5 · Verify backup recovery and health checks.** A disposable PostgreSQL V7 backup restored, preserved starter template records, and upgraded to V8. Spring readiness passed against the restored database. The current inventory includes a checksum-verified local OpenBao snapshot. A matched off-host restore of identity, application data and approved photos is still open. [Workstation recovery inventory](docs/runbooks/production-secrets.md#workstation-recovery-inventory-29-november-2026) On 17 December the revision 71 primary had no incomplete deletions, push intents or deliveries overdue by more than 120 seconds, photo dispatches overdue by more than 120 seconds, or invalid application indexes. The readiness check passed. Local export and retention tests covered failed cleanup and retries. Verify scheduled backups, 30-day retention, and alerts when deploying to Hetzner.
- [ ] **M5 · Check speed and accessibility in the iPhone Simulator.** Run the core host and voter paths with VoiceOver, larger text, and a slower connection. Reordering and hiding have accessible alternatives to gestures. Check the brief’s targets of a returning host sending within 60 seconds, a signed-in friend voting within 30 seconds, and at least 75% of authorized ballot opens becoming usable within three seconds over simulated 4G. Measure foreground refresh frequency and ballot-to-display time. Verify polling pauses in the background and unchanged Home and results responses return `304`.

## After the iOS beta

- [ ] **L4 · Evaluate AI assistance for incoming reports.** Test a private model on labeled template, photo and account-report fixtures. Compare its suggested priority and reason with moderator decisions, including urgent cases from one reporter. Measure missed urgent cases and false alarms before showing suggestions in the queue. Keep dismissal, removal and suspension with the reviewer during the trial. [Existing moderation evaluation](docs/research/moderation-model-selection.md)
- [ ] **L5 · Design the iOS and Android moderation feedback loop with manual moderators.** Before implementation, walk through a missed violation and a mistaken block from each platform in the existing moderator tool. Agree on how cases reach reviewers, what feedback they enter, and how they correct an earlier decision.
  - Proposed flow for discussion: moderators record the expected outcome and policy reason, then select cases to turn into labeled synthetic examples. Agree on what may be retained, who approves examples, and how corrections reach later batches.
  - Agree on a batch size and review cadence for gradual tuning. Reserve separate examples from both platforms to compare missed violations and false alarms against the current model. Define who reviews shadow results, approves rollout, and can roll back a regression.

- [ ] **L1 · Review growth and activation.** Keep accounts and voting free. Measure friend acceptance, first vote, and repeat hosting without collecting invite tokens, photos, or ratings. Use the results to decide where the invite flow needs work.
- [ ] **L2 · Research public template discovery.** Compare a short category list with tags using PostgreSQL. Base the choice on search quality, moderation effort, and operating cost once there are enough public templates to test it. Evaluate a separate search service only if measurements justify it.
- [ ] **L3 · Finish and verify Android parity.** On the physical Android 17 phone, invalid template submission focused Name, adding a question focused its input, and the saved private template retained the edited question order. System Back dismissed round options and the end-voting confirmation. The round stayed open. The avatar picker recovered from process death and the saved photo survived relaunch. The Android share chooser opened and canceled cleanly. Declining an invite or blocking its host denied the local link, results and both photo sizes. Earlier handset runs covered voting, ballot recovery and offline account isolation. The Fedora follow-up verified the three-ballot privacy threshold on the handset, HTTPS App Link routing on the commissioning emulator build, and virtual-camera interruption on the emulator. Two Android headings passed a spacing fix at 160% and standard text size. The owner confirmed physical camera recovery after closing and reopening the app. Unaided TalkBack, the exact Play build and remaining physical push cases stay open. [Handset ledger](docs/archive/device-sessions.md#linux-handset-follow-up--29-november-2026) · [Fedora follow-up](docs/archive/device-sessions.md#fedora-continuation--30-november-2026)
  - [x] Verify partial display-name and username lookup on Android with the current local API. The Android 17 emulator found the same account using both queries. At 160% text size the name, handle, and request action remained visible with the keyboard open. An unmatched query cleared the result and **Clear search** restored the prompt. [Layout verification](docs/adr/done/mobile-rehearsal-evidence.md#verification-on-1-december-2026)

## Product concepts

- [ ] **Private browser ballot without an app account.** Measure where invited voters stop during install or sign-in. If the handoff is a recurring barrier, explore recipient-bound, expiring invitations with revocation and one ballot per invitation. Keep the existing private round and account rules for beta. [Doodle participation pattern](https://help.doodle.com/en/articles/9457279-how-do-i-participate-in-a-group-poll)

- [ ] **Template thumbnail icons.** Explore using a tiny model to generate simple vector icons that distinguish templates sharing the same topic. Check whether people can tell them apart at thumbnail size. [Current icon style](docs/design/icon-taxonomy.md#template-topics)

## Previously verified

- [x] Podman local workflow, Flyway startup, and backend profile startup checks for `local`, `dev`, and `prod`.
- [x] Expo configuration resolution for all three profiles, local simulator debug launch, and production-profile JavaScript export.
- [x] `./scripts/dev check` passed with both generated API clients, five PostgreSQL integration tests, and mobile TypeScript checking.
- [x] iPhone 17 Pro simulator with Supabase Auth and PostgreSQL verified sign-in, profile setup and save, session restoration, friend-request acceptance, group creation, rename, membership and deletion, and photo library selection. The test run exercised both system appearances.
- [x] Two-account simulator run verified template creation, drag reorder, publication, copy and report, a photo round using a saved template, recipient deduplication, the native share sheet, voting with 0 and 5 stars, the 2.5 average, the first-rating Activity entry, and closing the round.
- [x] Host Home showed month and year selection, completion and average sections, and swipe-right hide plus restoration through **Include hidden**.
- [x] Local push no-op verified. Activity displayed events, the simulator saved a notification preference, and local tests confirmed zero push registrations and queued deliveries.

The later Release simulator build passed the token-handling smoke tests in R7. Distribution checks are tracked in R1 and R4.

## Build 40 follow-up · Android Expo visual checks

- [x] Consent, Friends and Groups (1–3) — explain access, replace dead-end retries, gate creation.
- [x] Recipient selection (4, 5, 16) — unique recipients, review before sending, responsive search.
- [x] Ballot (6) — navigate without premature errors.
- [x] Home (7–10) — empty controls, large text, invitation metadata and round options.
- [x] Templates (11–13) — consent state, bulk threshold and rating selector.
- [x] Photo editor (14–15) — collapse on return and retain the full preview label.
- [x] Profile, analytics and downloads (17, 18, 20) — remove duplicate shortcut, disclose details on demand.
- [x] Voting history (19) — link the empty state to invitations.
- [x] Check Expo comparisons and run regression suites.

Checked on the Android Expo client against the working tree based on `10f00de`. Compared light and dark views, the keyboard, and 200% text down to 320 dp. The keyboard check also led to hiding the picker introduction while typing and replacing the round action with Done editing during photo edits. Used temporary local fixtures for gated, empty, expired and discovery filter states and removed them before final checks. No live invitations, consent or account changes.

`./scripts/dev quiet mobile:verify` passed, including type checking and lint. Separate totals were 431 UI tests and 65 Node tests. Local comparisons are in `.dev/mobile-visual/build40-followup/` with the original on the left. Signed APK and iOS checks remain outside this Expo pass.
