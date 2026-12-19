# Simplify how u liking?

**Status — mobile, Spring and database rewrite underway, 19 December 2026.** Keep the [product behavior](PRODUCT_BRIEF.md), existing UI, supported clients and stored data. Treat every internal interface, module boundary, dependency and storage layout as replaceable.

The first test of success is a routine change. A developer should be able to change the audience button in one view, change when sending is allowed in one place, and change how a vote is counted without finding a second scoring algorithm. Repeat these three exercises after the rewrite and record the production files and concepts each requires.

## Write the simplest code that works

**Delete first.** Inline a forwarding call. Remove a second copy of state. Replace a configurable workflow with the actual steps in the order they happen. Stop when a reader can follow the whole change directly.

- **No application factories or new abstraction layers.** Use concrete types, plain functions, local variables and direct calls. Remove hand-written factories, registries, builders, generic repositories, single-implementation interfaces and pass-through wrappers. Keep required framework entry points and generated contracts at the edge.
- **Keep related code together.** Put a screen’s local state and button handlers next to the view. Keep a short query next to the operation that uses it. A few repeated lines are cheaper than a configurable helper. Give each business rule one concrete implementation.
- **Store each fact once.** Derive button visibility and eligibility from current data. Keep one explicit status for mutually exclusive steps. Delete mirrored flags, synchronization effects and setter plumbing. Keep durable receipts for recovery.
- **Make effects obvious.** A reader should see authorization, validation, writes, retries and failure handling in execution order. Use early returns. Avoid hidden callbacks, event buses, generic workflow engines and new state-management libraries.
- **Remove complexity in the same change.** Delete the old code, unused options, imports and dependencies when the last caller moves. Keep compatibility code only for a named reader or writer, with a specific retirement condition.

### Aggressive targets

Target **at least 50% less hand-written mobile TypeScript and Spring Java**. From about 38,400 lines, the first milestone leaves 18,500 (52% less). The stretch goal leaves 13,500 (65% less). Pursue 70% where the simpler version passes the same checks. Keep cutting where clarity improves.

| Measure | Audit baseline | First milestone | Stretch goal |
|---|---:|---:|---:|
| Mobile TypeScript in `apps/mobile/src` and `app` | 22,689 lines | ≤11,000 | ≤8,000 |
| Spring application Java in `backend/src/main/java` | ~15,700 lines | ≤7,500 | ≤5,500 |
| New round composer, included in mobile total | 1,343 lines in 11 files | ≤850 lines in ≤7 files | ≤650 lines in ≤5 files |
| Largest screen hook result | 94 properties | ≤12 | ≤8 or remove the hook |
| Hand-written factories, pass-through layers and generic workflow engines added | — | 0 | 0 |
| Production files touched for a label / send rule / scoring rule change | Measure before editing | 1 / 1 / 1 | Maintain 1 / 1 / 1 |
| Generated mobile client | 18,141 lines, 141 modules | ≤9,000 lines | ≤5,500 lines |
| Mobile contract | 96 operations, 121 schemas | 77 operations, 85 schemas | Review schemas by caller |
| PostgreSQL application tables | 60 | Investigate 40 | Investigate 30 or fewer |
| Explicit indexes | ~134 from migration review | Verify against the catalog | Retire every proven redundant index |

The targets are provisional. All 60 tables have SQL callers. Delete a table only when its job disappears or a simpler design proves equivalent. Preserve data, permissions, performance, compatibility and tests even if a target is missed.

### Frontend progress against a2c1c7c

**50% requires at most 11,344 handwritten lines.** The current gap is 10,382 lines. The 11,000 milestone leaves a small margin. Count physical lines in every production .ts and .tsx file under apps/mobile/app and apps/mobile/src, including new files. Feature rows overlap the mobile total. The composer and detail rows also overlap rounds.

| Production source | Before | Current | Net reduction |
|---|---:|---:|---:|
| Handwritten mobile | 22,689 lines in 256 files | 21,726 in 243 | 963 lines (4.2%) |
| Rounds | 4,874 in 43 | 4,591 in 38 | 283 (5.8%) |
| New round | 1,343 in 11 | 1,258 in 9 | 85 (6.3%) |
| Round detail | 1,341 in 11 | 1,187 in 8 | 154 (11.5%) |
| Templates | 2,882 in 30 | 2,774 in 26 | 108 (3.7%) |
| Friends and groups | 1,168 in 11 | 1,058 in 8 | 110 (9.4%) |
| Generated client, counted separately | 18,141 in 141 modules | 13,741 in 104 | 4,400 (24.3%) |

The first pass reached 22,572 handwritten lines. The next pass removed another 432, followed by six more in the API review and 82 in the data ownership rewrite. These changes combined authorized round and result polling, moved invitations into the dialog, removed redundant template and group hook interfaces, and eliminated repeated provider types. The Android JavaScript export went from 141 to 104 generated modules in the first pass. To roll back the client change, restore the previous generation command and regenerate from the complete contract. The screen changes require no data migration. Restore each screen together with its removed helpers and tests if reverting a flow.

**Evidence and limits.** The baseline had 57 extra lines in exact repeated runs of at least six trimmed lines. This measures literal repetition only. Those four feature areas account for about 8,500 lines combined. Even removing them entirely would leave over 13,500 lines. Reaching half requires redesign across the rest of the app, including session recovery, protected media, feeds and shared UI. Keep those behaviors covered and count only real deletions.

**Verification.** Mobile verification and both platform test targets passed. The Android offline demo exercised voting including zero, results in both themes, template editing and search, a simulated camera photo and a group plus individual audience. A development client reload interrupted the first send. The restored draft retained the photo, questions and recipients. Retrying produced one round and opened host results. The cause remains unknown. Repeat against a live isolated backend and on native iOS. Automated tests cover lost publish responses, invite retries, unchanged votes followed by denial and account recovery.

### Session, upload and feed rewrite

The recovery and synchronization changes removed 76 production lines. The three main files went from 1,718 to 1,659 lines. Their surrounding code accounts for the other 17. The storage formats, API and database are unchanged. Revert the upload provider together with its composer and transfer changes, and the feed hook together with the page reader.

- Session state dropped from 852 to 809 lines. One session owns the credential exchange. Export, deletion and email challenges follow the account through credential renewal. Tests cover two concurrent refreshes during sign-out and replacement of a deletion code during verification.
- Upload recovery dropped from 441 to 436 lines. The provider checks the frozen publication key and saves proof of delivery before discarding recovery data. Tests cover failed receipt storage, a lost reservation, cancellation racing publication and an older draft replaying the original audience.
- Home feed dropped from 425 to 414 lines. A screen visit owns requests and the row displayed supplies its own access timestamp. The unread badge uses one timer. Retain the distinct feed and directory pagination rules. A changed cursor discards the old feed continuation while a directory can refill the visible depth.

The component audit removed another 25 lines. The composer renders its sole Close button directly. Template covers, scroll screens, filter chips, field messages and the gallery prompt now expose only the options their callers use. The gallery still exercises the prompt. Hidden feed panes still reserve their row heights.

### Cross-stack changes on 19 December

The checkout started this pass with 21,951 mobile lines and 15,588 Spring lines. It ended with 21,815 and 15,508 respectively, down 216. [V92](db-migrations/src/main/resources/db/migration/V92__one_round_summary_calculation.sql) adds 50 lines of forward SQL. The net reduction for this pass across those three roots is **166 production lines**. Test code and documentation are separate. No generated code counts as savings.

The exact committed baseline at `a2c1c7c` was 22,689 mobile and 15,384 Spring lines. The earlier 15,700 Java estimate included work in progress. The combined count fell from 38,073 to 37,323. Spring ended that pass 124 lines above the commit after including other local changes. Keep the two 50% goals independent. The Java limit against that commit is 7,692.

- The generated clients now handle account, logout, export, upload, device and report requests directly. Session state owns renewal, including late rejections of old tokens. The transport still limits replay to reads and protects response bodies. Revert the callers, transport and auth adapter together.
- Eleven local queues share [one implementation](apps/mobile/src/serial-queue.ts). Stores keep separate queues. Drafts and ballot erasure retain account ordering. Notification changes belong to individual categories, directory rows come from the loaded pages, and a pending ballot retains its original scores and consent revision.
- Nine stateless HTTP controllers use Java records. Transactional controllers retain proxyable classes. Five flat JDBC projections use record mapping. Round detail and directory reuse the same database moderation predicate as media, while each operation keeps its own permission checks.
- The [scoring migration](docs/runbooks/workstation-postgres.md#batched-round-summaries-and-read-replicas) keeps all three existing entry points. Tests now check literal expected counts and question order independently of the SQL implementation. Rollback uses the prior app against V92 or a new forward repair.
- Verification includes the complete repository check, mobile suite, mocked Android and iOS, round contract, PostgreSQL migration, voting benchmark, denials, token renewal, concurrent settings writes and photo report serialization. Live upgrade and native device validation remain outstanding.

### Server state and screen data

This pass removed 89 mobile lines and added 12 Spring lines. The privacy worker line count stayed flat. The combined mobile and Spring total is **37,246**, down **827 (2.2%)** from 38,073. Reaching 50% requires another 18,210 lines. Mobile has 21,726 and Spring has 15,520. Generated code grew by 13 lines for the optional group summary.

- TanStack Query handles pagination and cancellation for moderation decisions and concurrent status checks for exports. Each screen keeps its own in-memory cache. Keep explicit handling for foreground transitions, denial, receipt replacement and server deadlines. Test a new use against those requirements before adopting it elsewhere. Feed visibility checks and durable write recovery have separate responsibilities.
- The first members-only page supplies the group name and count. The group list and detail share the membership visibility rule. Retire the mobile fallback to the full group read when all supported servers return summaries. Keep the deletion reconciliation read. Group navigation uses the shared action row and the roster uses directory retry controls.
- Online template copies use the server response directly. Keep the phone copy if its content differs. The privacy worker reads ordered prompts directly from the template. The compatibility view stores no duplicate rows. Keep it until older worker deployments, grants and rollback requirements are retired.
- The repository check, mocked platform targets, API wire checks and 26 focused backend tests passed. The Android emulator exercised the group list, roster and editor in both appearances using offline demo data. Signed native flows and the iOS simulator remain unverified.

### Remaining deletion budget

The groups below partition all 21,726 lines. These are targets for investigation. Even deleting the three named files wholesale would leave 20,062 lines. Prioritize a complete user flow at a time and verify it before counting any savings.

| Source | Current | Target | First change to test |
|---|---:|---:|---|
| Files directly in mobile src | 6,467 | 3,200 | Review remaining account restore and upload checkpoints after removing duplicate write queues |
| Rounds and voting | 4,995 | 2,500 | Have host and voter views read only their own round data and edit a single ballot |
| App routes | 2,811 | 1,400 | Audit settings and download routes for repeated request handling and form state |
| Templates | 2,774 | 1,350 | Consolidate local edits, save and favourite handling with their existing retry keys |
| Design system | 1,736 | 950 | Review shared form fields and menus after removing unused component options |
| Other feature directories | 2,943 | 1,600 | Compare feed, profile and group list rows and their action menus |
| Total | 21,726 | 11,000 | Require behavior checks and a recount after each change |

### How to measure each change

- [x] Pin the starting revision and identify local edits. These figures came from `a2c1c7c` plus work in progress. Recount before implementation, especially media and moderation. Keep unrelated work separate.
- [ ] Count physical source lines in the same roots before and after, including new files. Count generated TypeScript in `packages/api-client/generated` after clean generation. Report worker, native, SQL, configuration and tooling changes alongside the main totals. Moving logic into another directory, generated templates or SQL earns no deletion credit.
- [ ] Record the public properties a view actually consumes, including nested state it must understand. Count the files touched for a label change, a behavior change and a data change. Keep test changes separate. Reject compressed formatting, opaque wrappers and deleted coverage as ways of hitting a number.
- [ ] Compare equivalent Android exports using the same profile and build flags. Count modules in the source map and measure bundle size separately from source lines. The audit found all 141 generated modules in a local Android JS export, about 3.4% of mapped minified code. This was not an installed APK measurement.
- [ ] For each slice, record the old entry point, replacement, removed files or branches, before/after counts, tests, remaining risks and rollback. If a target is missed, name the surviving behavior and the evidence for keeping it.

## Execution order

Work in independently releasable changes. Start **1** immediately after the baseline. **2** can proceed independently. Use both results in **3**. Pair **4** and **5** by feature so application changes and storage changes remain compatible. Finish each slice with the deletion pass in **6**.

### 1. Rewrite round creation and voting first

- [ ] **Characterize the flows.** Extend [New round validation](apps/mobile/test/new-round-validation.ui.test.js) wherever transitions lack coverage. Include an unfinished question, a rejected photo, a deadline expiring during review, a changed audience, double tap, lost publish response, process death and account switch. Capture the existing screen states before replacing them.
- [x] **Replace the composer interface.** [New round](apps/mobile/src/features/rounds/composer/screen.tsx) now owns the form and the `continueToFriends` and `confirmSend` handlers. One audience step replaces two flags. Removed the 63-property hook, the action factory and the intermediate review object. [Delivery](apps/mobile/src/features/rounds/composer/use-round-send.ts) handles sending and recovery.
- [ ] **Give the draft one owner.** Replace generic patches that infer intent from missing keys with explicit edits for applying a template, changing prompts, replacing a photo and changing the deadline. Keep validation beside the action that needs it. Validate again against current state at send time. Preserve template attribution, write ordering and old draft decoding.
- [ ] **Separate editing from delivery.** The upload provider owns queued retries, cancellation, receipts and recovery. The composer still understands legacy direct publication. Remove duplicated pending flags once each state has one source. Resume an interrupted send with its original key and recipients. Verify exactly one published round after a lost response.
- [ ] **Simplify the shared question editor.** Let each screen own its title, photo, deadline and footer. Keep row editing and focus behavior shared. Preserve a single scroll surface, reorder behavior, keyboard visibility and the template editor.
- [ ] **Rewrite round detail.** The 94-property session, ballot action factory and second polling hook are gone. [Round detail](apps/mobile/src/features/rounds/detail/use-round-detail.ts) shares one authorized read path. Separate host and voter views and narrow the remaining state passed to them. Keep recovery and reconnect decisions out of rendering. Revoke private content immediately on denial, logout or account change. Test unanswered versus zero, partial answers, late votes, closure, blocking and results visibility.

**Exit test.** Change the label without editing the hook. Change the send rule without editing JSX. Restore an old draft, publish once after interruption, vote and reopen results. Delete superseded actions, flags and adapters in the same change.

### 2. Shrink the generated client and isolate networking

The full repository and release checks passed. An isolated Android staging run verified generation and matching source hashes before prebuild. No APK was signed.

The API review traced 96 Spring operations at `a2c1c7c` with local edits. No server operation was proven safe to retire. The private mobile generator now emits 77 operations and 85 schemas. Older Android clients can still call the original routes.

| Surface | Finding | Decision |
|---|---|---|
| 76 mobile calls plus private media | The photo downloader built its own URL. The generated default body reader uses a blob. | Use `getMediaRaw` for the request and keep the transport’s session-checked, time-limited array buffer read. Test the thumbnail query, 403 and a session change before reading the body. |
| One exact username lookup | Android code before `47a5bd5` used lookup. [Lookup and search](backend/src/main/java/app/howuliking/people/ProfileDirectory.java) differ on matching, minimum length and absence. Their terms checks also differ. | Omit lookup only from the [mobile projection](packages/api-client/mobile-spec.mjs). Preserve the shared PersonLookup schema for search. Retire the server route only after checking supported builds and observed usage. |
| 18 reviewer operations | The [desktop desk](apps/moderation/review.py) uses 12. The [operator guide](docs/runbooks/releases.md) covers five appeal operations and assisted deletion. | Keep these operations off mobile. Preserve user reports, personal appeals, self-service exports and account deletion. Maintain reviewer access checks independently. |
| Legacy options | [Round listing](backend/src/main/java/app/howuliking/rounds/RoundController.java) still accepts `openOnly` when status is absent. [Push registration](apps/mobile/src/push.ts) still reads legacy device IDs. | Check client support and migration completion separately. Do not remove either fallback based on new app calls alone. |

- [x] Removed the eight-client factory, the template client factories and the mobile invite wrapper. The invite dialog sends its recorded recipients and original retry key through the round’s existing client. Templates use one share URL format.
- [x] Install the Android staging dependencies before parsing the mobile schema. Verify generation from the staged install and keep the source hash check before Expo prebuild.
- [x] **Remove duplicate API layers.** Friends, links, groups and notification settings now call generated clients directly. Deleted 12 wrappers, the general data provider and the notification settings hook. The account reset stays on the outermost account-specific provider. Group tests verify double taps, lost responses, selection order, membership changes and late completion after an account switch. Demo tests cover sign-out, persistence, deadlines and foreground refresh. See [mobile ownership](ARCHITECTURE_REVIEW.md#mobile-data-ownership).
- [x] **Remove the remaining handwritten API object.** [Configuration and transport](apps/mobile/src/api.ts) retain the separate logout credential and explicit request deadlines. Generated clients own the wire format. Media and export downloads keep raw response handling.
- [ ] **Compare the two publish inputs.** [RoundMapper](backend/src/main/java/app/howuliking/rounds/RoundMapper.java) maps both immediate and queued publication. The asset ID comes from different places. Keep the two short mappings unless a shared contract can remove fields without changing old payloads. Test both against the same examples.
- [ ] **Review template interactions.** Inspect the positive upsert and removal paths in [TemplateDirectory](backend/src/main/java/app/howuliking/templates/TemplateDirectory.java). Keep the explicit null check in [InteractionPatch](backend/src/main/java/app/howuliking/templates/InteractionPatch.java). Prove removing a favourite cannot erase a concurrent copy, and omission never clears stars. Verify [group edits](backend/src/main/java/app/howuliking/people/GroupEditReader.java) reject missing arrays before relying on generated model defaults.
- [ ] Verify desktop review, appeal handling and assisted deletion against the full contract. Preserve the [reviewer host boundary](apps/moderation/README.md#public-beta-reviewers), signed assertions, individual mapping, primary-side revocation, CSRF and public-origin denial.

### 3. Apply the mobile pattern across the app

| Work | Delete or replace | Behavior to prove |
|---|---|---|
| Templates and discovery | Removed the 65-property library result, combined single and bulk deletion and removed client factories. Review save/favourite handling | Local and public templates, attribution, copy retries, visibility, stale revisions, ratings and removal |
| Friends and groups | Removed the 53-property directory result and action file. [Friends](apps/mobile/src/features/friends/screen.tsx) owns actions and Add Friends owns search. GroupEditor owns the write and its retry key. Removed the group hook and storage factory | Search, blocked users, requests, links, group deltas, concurrent edits and selection |
| Home, Activity and directories | Home now cancels requests by visit and the unread count uses one timer. Review directory listeners next. Keep list-specific refresh rules local | Scroll position, cursor changes, live lists, unread counts, foreground push and Activity with push disabled |
| Session and settings | [Session state](apps/mobile/src/session-state.tsx) owns refresh and account challenges. Review restore and local sign-out sequencing | Cold start, resend, wrong account, deep-link return, sign-out, email change, fresh export and deletion codes |
| Demo mode | Removed the shared provider. Demo screens subscribe directly and use the generated group shape. Review remaining demo-only UI branches | Offline demo creation, voting, deadlines, preferences and isolation from real accounts |
| Photos and native integration | Consolidate edit and preview transformations, picker recovery and repeated platform setup | Crop, overlays, orientation, cancel, interrupted pick, private file cleanup and upload resume |

Keep each operation readable on its own. If two features enforce the same rule, call that rule directly. Keep different retry, visibility and consent policies explicit. Remove old providers and unused dependencies once the last caller moves. Avoid replacing a large hook with a global store that exposes the same internals.

### 4. Reduce backend and worker responsibilities

- [ ] **Rounds.** [RoundService](backend/src/main/java/app/howuliking/rounds/RoundService.java) references 14 tables directly. Give audience resolution, invitation replay and template usage one implementation each. Keep the write and its durable effects atomic. Reuse authorization rules for preview and send, with fresh checks at commit.
- [x] **HTTP adapters.** Merged five Spring controllers into [PeopleController](backend/src/main/java/app/howuliking/people/PeopleController.java) and [TemplateController](backend/src/main/java/app/howuliking/templates/TemplateController.java). Removed 63 Java lines, from 15,651 to 15,588 in the working tree. Updated affected-test mappings. CurrentRoutesTest, RewriteApiTest and both directory suites passed all 23 tests. No route, schema or database change. Revert the controllers and selectors together if necessary.
- [ ] **Media and moderation.** Trace reservation → upload → screening → publication → review → cleanup. Reconcile current local webhook work first. Remove duplicated state transitions, retry calculations and cleanup paths. Keep store checks, asynchronous review, evidence, appeal windows and fail-closed behavior distinct. Exercise late callbacks, duplicate delivery, timeouts and revocation.
- [ ] **Review tools.** Share decision rules across web and desktop. Inventory keyboard workflows, evidence viewing, audit history, rules, referrals and access modes before considering retirement of any interface. Keep both until every supported workflow has a tested replacement.
- [ ] **Privacy and notifications.** Delete repeated eligibility queries. Keep each worker’s claim, work and completion steps explicit. Do not build a job framework. Preserve separate worker credentials, deletion ordering, link revocation, opt-outs, delivery deduplication and recovery after worker death. Keep external calls outside database transactions.
- [ ] **Compatibility.** Inventory legacy export publication, moderation reconciliation, old cursors, device IDs, ballots and stored drafts. For each, identify the last writer, oldest supported reader, remaining data and rollback horizon. Remove only after a migration or demonstrated expiry. Offline devices must still upgrade safely.

### 5. Simplify PostgreSQL by proving equivalent results

Use synthetic fixtures and the [existing benchmark procedures](docs/runbooks/workstation-benchmarks.md#rewrite-measurements). Reconstruct the current schema from all forward migrations and compare it with an upgraded prior database. Inventory tables, constraints, grants, indexes, views, functions, triggers and their actual readers and writers. Keep historical migrations intact.

| Candidate | Experiment | Keep or delete based on |
|---|---|---|
| Round summaries | [V92](db-migrations/src/main/resources/db/migration/V92__one_round_summary_calculation.sql) replaced both live scoring implementations with one set-based calculation | Identical counts and ordering for empty, partial, zero and concurrent votes. Preserve queued milestones, latency and recovery |
| Media indexes | Compare `media_assets_owner` with the leading key of `media_assets_owner_id` | Same-primary [index observations](scripts/compare-postgres-indexes), query plans, erasure and ownership tests. Keep the unique key required by foreign keys |
| Job coordination | Check whether each job can use its existing work row for coordination. Keep a dedicated row where that is simpler | Independent locks, least privilege, fencing, crash recovery and deadlines. Reject a generic table that merely hides different rules |
| Template storage | Check whether export can read ordered prompts directly and retire the `template_questions` compatibility view | Identical export order, reviewer access, grants and supported upgrade paths |
| Rankings and counters | Rebenchmark live aggregation against striped counters and materialized rankings at small and peak loads | Prior trials favored stripes and materialization. Keep them unless a simpler version meets the same capacity and freshness requirements |
| Analytics triggers | Trace all six export triggers through consent withdrawal, deletion, votes and retries. Compare one explicit transactional change path | No lost or duplicate work, including writes outside the API. Preserve withdrawal and erasure guarantees |
| Privacy and moderation | Map evidence, revisions, warnings, access audit, exports and erasure by owner and retention period | Merge only where access, lifetime and deletion rules coincide. Keep separately revocable links and private evidence protected |

For each candidate, record row parity, read and write p95, lock waits, storage, WAL, queue age and recovery against the same workload. Include hot rounds and simultaneous writers. A zero scan count alone never justifies dropping an index. Prefer deleting a redundant write path over combining unrelated tables into JSON.

**Rollout sequence.** Add a forward migration, backfill in bounded batches if needed, compare old and new results, switch readers, stop old writers, then retire obsolete storage in a later migration after the rollback window. Rehearse interrupted upgrades, restore and role grants. Roll back application code while storage remains compatible. After destructive cleanup use a tested forward repair or recovery procedure. Never edit applied migration history.

### 6. Remove leftover code and operational duplication

- [ ] Review Android USB, HTTPS and workstation build scripts for shared staging, signing validation and cleanup. Keep profile-specific trust, endpoints and secrets separate. Compare manifests and install/upgrade behavior.
- [ ] Remove abandoned routes, imports, flags, package dependencies, duplicated fixtures and temporary adapters. Removed the unused `ListingChange` type in [discovery constants](apps/mobile/src/features/templates/discovery/constants.ts). Check dynamic routes, generated clients, native registration, SQL grants and external tools before deleting by text search.
- [ ] Consolidate repeated test setup while keeping independent assertions for denial, retries, privacy and data parity. Remove obsolete benchmarks only after retaining a reproducible comparison. Keep release checks, alerts and recovery procedures working.
- [ ] Update [architecture](ARCHITECTURE_REVIEW.md), [diagrams](docs/diagrams/README.md), [operator guides](docs/runbooks/README.md) and affected-test routing as their responsibilities change. Recount the whole system and repeat the three maintenance exercises. Record the next deletion opportunity or the evidence that further cuts would cost functionality.

## Verification and release

Run the closest checks for each change before widening scope. Use [the repository verification guide](README.md#verify) for the full gate. Pass only the changed paths from the current slice to `./scripts/dev fast changed --plan`. Review unmapped paths and outstanding checks.

| Slice | Start here | Before accepting |
|---|---|---|
| Composer and voting | `./scripts/dev fast ui test/new-round-validation.ui.test.js test/round-ballot-recovery.ui.test.js` and `./scripts/dev fast node test/round-delivery.test.mjs` | Upload, editor and link suites, types, lint, `./scripts/dev quiet mobile:verify` and [native review](docs/development.md#review-the-local-app) on Android and iOS |
| Client and API | `./scripts/dev fast contract` and `./scripts/dev fast backend CurrentRoutesTest RewriteApiTest RoundBallotApiTest` | Clean regeneration, supported-client comparisons and `./scripts/dev quiet check` |
| Database and workers | `./scripts/dev fast backend RewriteDatabaseTest RewriteLifecycleTest RewriteVotingBenchmarkTest TemplateStorageRewriteTest` | Upgrade, concurrency, role denial, retention, export, erasure, worker recovery and relevant service suites |
| Review and privacy | `./scripts/dev fast desk` and `./scripts/dev fast backend ModeratorActionsApiTest DataExportFlowTest AccountLifecycleApiTest` | Desktop and browser workflows, origin denial, revocation and `./scripts/dev quiet check` for cross-service changes |
| Operations and docs | `python3 scripts/workstation-release-docs.py --check .` | `./scripts/dev quiet release:check` for packaging, chart, edge or alert changes |

Use isolated test-managed dependencies on Linux with synthetic accounts and delivery disabled. Follow [environment and cleanup rules](docs/development.md#test-environments-and-cleanup). Keep the persistent beta untouched. Record any unavailable platform or unrun gate explicitly.

**Done means** the replacement is the only maintained implementation of each migrated behavior, supported upgrades still work, the relevant checks pass and the before/after record shows what became easier to change. Reopen any slice that achieves a smaller count by transferring the same complexity to another layer.
