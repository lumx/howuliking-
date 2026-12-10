# how u liking? agent guide

Skip Pages and office artifact skills for this project, including documents, presentations, spreadsheets, Excel, PDF and office templates.

## Repository map

| Area | Source |
| --- | --- |
| Product behavior and beta status | [PRODUCT_BRIEF.md](PRODUCT_BRIEF.md), [TODO.md](TODO.md) |
| Run commands and deployment setup | [README.md](README.md), [scripts/dev](scripts/dev), [compose.yaml](compose.yaml) |
| Backend deployment, verification and recovery | [Operator flows](docs/runbooks/README.md) |
| Backend | [API](backend), [notification service](notification-service), [shared event contract](notification-events), Java 25, Spring Boot 4, Spring Security, JDBC, MapStruct, Flyway, PostgreSQL |
| iOS-first mobile app | [apps/mobile](apps/mobile), Expo, Expo Router, React Native, pnpm |
| Shared API contract | [backend/openapi/openapi.yaml](backend/openapi/openapi.yaml), Java server interfaces and DTOs, generated TypeScript Fetch client in the [api-client package](packages/api-client/package.json) |

Keep the implementation small. Prefer Spring Boot auto-configuration, Security's JWT resource server, JDBC transactions and constraints, and Expo's native configuration and navigation. Reuse existing services and conventions. Use MapStruct where an existing mapping fits. Use the shared Redis instance for notification wake-ups. PostgreSQL owns committed events, device bindings, preferences and claims. Preserve the user's existing changes and update TODO.md when the user requests progress tracking.

For API changes, update OpenAPI first, regenerate both sides with `./scripts/dev api:generate`, and verify the behavior through the normal API and mobile entry points. Use named schemas for shared API enum values. Preserve the existing wire values and pagination behavior across mobile releases. Put handwritten adaptations beside callers and keep generated files out of patches. See [the API workflow](README.md#api-contract-and-code-generation). Add forward Flyway migrations for schema changes and preserve migrations already applied in shared environments. Use disposable PostgreSQL for tests that modify data.

When deployment topology, service ownership or client routing changes, edit the relevant page in [the draw.io source](docs/diagrams/architecture.drawio), regenerate the four tracked previews with `scripts/export-architecture` (draw.io Desktop 27.0.2 or later), and update [the architecture review](ARCHITECTURE_REVIEW.md) in the same change.

When a backend rollout changes a command, namespace, values order, sender mode or recovery path, update its owning guide and the operator index in the same change. Put measured versions and revisions in dated evidence. Use the installed release and candidate archive for current values. Run `python3 scripts/workstation-release-docs.py --check .` from the checkout. The release packager also checks the extracted guides.

## Environments

Run tests on the Linux workstation unless the user specifies another target. Use its Android emulator for native mobile checks. If a check requires another platform or a physical device, report the coverage gap. Use a disposable local Compose stack for development and verification. The Mac supports the iPhone Simulator and Android Emulator. On the Linux workstation, select the Docker engine and Android emulator explicitly and use a distinct Compose project, key directory, ports and volumes for each rehearsal. Point app and service endpoints at local processes and containers. Use synthetic accounts and an on-machine mail sink or deterministic fixtures for email flows. Use local fixtures for external integrations such as moderation and push, and keep external delivery disabled in development. A feature's development checks must run without cloud credentials, a remote database, a hosted staging server, an EAS cloud build, or a physical phone.

To conserve host resources, run at most one iPhone Simulator device and one Android Emulator device at a time. The two platforms can run concurrently.

Run local Kratos and Mailpit for end-to-end authentication checks. Supabase dependencies and projects are outside this architecture, including self-hosted Supabase. Use synthetic identities. Demo mode is for UI smoke checks. Protected API and session checks require signed local tokens through the normal app and server entry points.

Hetzner is reserved for explicitly requested deployment. Run pre-deployment validation against the candidate checkout and disposable services. Handle any distribution signing, public-domain, and device-only checks that require release infrastructure as release activities.

| Profile | Spring Boot | Expo |
| --- | --- | --- |
| `local` | Default for development. Use local PostgreSQL, S3Mock for media, and disabled external push delivery. | Build for the iPhone Simulator or Android Emulator. Uses the `.local` app ID, `howuliking-local` scheme, and local HTTP. |
| `dev` | Existing deployment profile. Verify its configuration on the workstation with synthetic values. | Resolve the current `preview` configuration locally. Uses the `.dev` bundle ID and `howuliking-dev` scheme. |
| `prod` | Hetzner deployment profile. Verify configuration on the workstation with synthetic values. | Store configuration with the unsuffixed bundle ID and `howuliking` scheme. Resolve it locally with synthetic values. |

Use `SPRING_PROFILES_ACTIVE` for the backend and `APP_PROFILE` for Expo. Keep deployment settings isolated from local dotenv files. Verify profile-sensitive changes in both stacks using synthetic values for deployment profiles. Align each environment's JWT issuer, JWKS, database, storage, iOS app identity, and associated domain. Treat every `EXPO_PUBLIC_*` value as readable from the app and keep server credentials server-side.

## Security and correctness

- Enforce authorization server-side. A link can open a neutral landing page. Check the signed-in account and its recipient, ownership or moderation rights before returning private round details, photos, ballots or activity. Respect block, decline, suspension, deletion and unpublishing when changing any affected access path.
- Keep the JWT issuer, signature, audience and expiry enforced. Keep fresh authentication for account deletion and MFA for allowlisted moderators outside the single-owner invited beta. The invited owner uses a signed email-code session and an explicit subject allowlist. Use SecureStore for mobile sessions. Treat authentication and authorization as separate checks and include an appropriate denial case when changing either.
- Preserve the distinction between zero and unanswered. Check recipient deduplication, question order, retries, concurrent requests and aggregate consistency when changing publication or voting.
- Keep PostgreSQL-backed Activity functional when Firebase push is off. Recheck notification eligibility and preference before sending. Keep private content out of push text and preserve the API as the source of truth.
- Use structured logs and request IDs for failures. Keep request bodies, invite tokens, credentials, FCM tokens, email addresses, photos and scores out of logs and agent handoffs. Use bounded, redacted output to investigate failures. Limit launcher environments to the values that the process needs.

## Database and multiple app instances

- Route writes, current authorization checks, and read-after-write flows to the PostgreSQL primary. Keep Spring transactions that need a consistent primary snapshot in their default read/write mode. Use explicit PgDog replica routing only for reads that tolerate lag. Run Flyway against the direct primary before starting a new version. Readiness must confirm the primary can answer a query.
- Size per-instance Hikari pools and PgDog's shared primary pool separately. Set `RATING_PHOTO_WORKERS` per instance for the available CPU, memory, and moderation capacity. Keep storage, moderation, identity deletion, and FCM calls outside database transactions. Claim photo jobs on the primary with expiring PostgreSQL leases and condition publication on the current lease. Publish approved media, the round, invitations, and Activity in one short transaction. Keep cleanup separate and check primary ownership before deleting orphaned approved objects.
- Exercise local photo changes through the single Compose API and signed S3Mock PUTs. For shared-worker qualification use two Linux API pods behind workstation Nginx and PgDog with disposable SeaweedFS. Stall storage and moderation with eight active uploads and check votes, Activity, and transaction state. Check relaunch and resume on the selected mobile target, automatic publication after both files arrive, duplicate Send, and cancellation. Verify signature enforcement and the staging lifecycle rule on hosted storage before enabling the beta rollout.
- Use the OpenModerate container for local model checks and fixtures for automated tests. Hosted profiles require the private OpenModerate endpoint and key. In enforced profiles, keep publication blocked while moderation is unavailable. The invited workstation publishes validated content, records model evidence in PostgreSQL and leaves removal to its owner.
- Push consent belongs to the signed-in account on one installation. After profile setup, offer push once for the current account and installation. Request OS permission only after the account explicitly enables push. Only fetch a messaging token after opt-in and OS permission. Bound registration and dispatch by the signed provider session end and the 30-day maximum. Reconcile on token rotation, foreground and reconnect. Unsubscribe removes one registration. Session revocation removes the session’s registrations and any legacy unbound registrations on that account. Account deletion removes every registration and queued delivery. Preserve account-wide category choices and in-app Activity independently. Exercise these paths with the local push fixture and two devices before testing real FCM or APNs.
- Require native push configuration in Android and iOS mobile release builds. Qualify live delivery on signed devices before distribution. When changing push, preserve both event-time subscription and send-time authorization. Acknowledge accepted messages before handling individual token failures. Retire a device only for confirmed unregistration of its current token and claim. Token rotation on the same binding retains the dispatch ID. Select an explicit sender profile and use `local` for fixture checks. [Push ADR and restore procedure](docs/adr/done/0005-push-notification-service.md)

Use separate Umami Compose projects for synthetic and live beta data, each with its own collector, PostgreSQL volume, backups and credentials. [Setup and restore](docs/runbooks/umami.md) Workstation measurements use synthetic data. Live beta accounts continue into production with their privacy choices. Product measurement requires a signed-in account’s current explicit grant. Use only allowlisted events and committed actions after that grant. Withdrawal rotates the revision and pseudonym and erases linked measurements in both stores. Use the same API-issued analytics ID across notifications and all other measured actions. Validate tap ownership and destination on the primary. Deduplicate native callbacks before navigation. Credit only the matching newly committed ballot from a native invite visit under the same active grant. Keep receipt IDs out of saved ballots and public round links. Keep raw events and notification receipts out of archival backups. Qualify product measurement separately from push delivery, diagnostics and crash reports. [Beta measurement plan](docs/adr/todo/0006-beta-product-analytics.md)

## Verification

```sh
pnpm install --frozen-lockfile
./scripts/dev up
./scripts/dev api:generate
./scripts/dev android local
./scripts/dev check
```

For a short task prompt, select the skill that owns the requested outcome and run its existing helper first. Read linked runbooks only for the step that needs them. Carry the target, expected result and relevant IDs across steps. Summarize the observed result and first actionable failure in the handoff.

Use [github-checks](.agents/skills/github-checks/SKILL.md) to run or inspect CI and [api-curl](.agents/skills/api-curl/SKILL.md) to test protected endpoints on the disposable local stack. Use [mobile-verify](.agents/skills/mobile-verify/SKILL.md) for Expo source verification and [api-contract-change](.agents/skills/api-contract-change/SKILL.md) for changes to the shared wire contract. Use the [invited-beta-rollout skill](.agents/skills/invited-beta-rollout/SKILL.md) for the existing persistent k3d site. Use the [moderation-review skill](.agents/skills/moderation-review/SKILL.md) for report, rule and GDPR operator workflows. Run `./scripts/dev check` for contract or cross-stack changes and `./scripts/dev release:check` for workstation packaging, chart, edge or alert changes. Extend the nearest feature suite and reuse the shared fixtures. Put native smoke on a disposable Local stack with synthetic accounts. [Verification commands and fixture map](README.md#verify)

For a backend request failure, use [backend-debug](.agents/skills/backend-debug/SKILL.md) to correlate the response, structured logs and database state. For host debugging, use `./scripts/dev deps:up` followed by `./scripts/dev backend local` in a dedicated terminal. Use the README's error-only console filter and the rotating local log when additional evidence is needed.

On the Mac development machine, `/usr/local/bin/docker` delegates to Podman. The Docker-compatible socket is `/var/run/docker.sock`, linked to `$HOME/.local/share/containers/podman/machine/podman.sock`. Run `podman machine start` if the VM is stopped. If the standard socket is absent, `./scripts/dev backend:verify` and `./scripts/dev check` obtain the current socket path from `podman machine inspect`. On the Linux beta workstation, use the existing k3d context for the invited release and a separate Compose project for disposable tests. Use the local [mobile-build](.agents/skills/mobile-build/SKILL.md) and [mobile-debug](.agents/skills/mobile-debug/SKILL.md) skills for release-mode simulator builds and device diagnostics.

| Change | Evidence to collect |
| --- | --- |
| API or database | Targeted PostgreSQL integration check, then `./scripts/dev check` for shared contracts. For a migration, cover fresh setup and upgrade from a disposable prior schema when relevant. |
| PgDog routing or shared workers | Measure one and two Linux API pods with the fixture sender at the same load. Use the native MacBook comparison when requested. Qualify shared workers on the two-pod placement behind Nginx and PgDog with a primary and standby. [Workstation runbook](docs/runbooks/workstation-benchmarks.md) Pause replica replay to check primary consistency. Exercise competing requests across instances and verify readiness with the primary unavailable. |
| Push sender | Run `./scripts/dev backend:verify -pl notification-service -am` for claims, mixed provider outcomes, poll recovery and logical restore. Run `./scripts/dev check` when the API or session lifecycle changes. Exercise the private probes, authenticated scrape, API-origin span links and worker log allowlist when changing telemetry. Validate Redis changes against both the private exporter and the sender’s wake-up meters. Exercise Redis outage and recovery on a disposable stack and run the Prometheus rule fixtures in `config/observability/tests`. Keep IDs and Redis keys out of metric and Loki labels. Measure full-batch sender P96 separately from provider wait on the workstation. [Qualification workload](docs/adr/in-progress/0001-workstation-beta-and-performance-testing.md#push-sender-qualification) |
| Expo UI or navigation | Run the affected Expo tests and type-check, then exercise native paths on the selected mobile target. Check light and dark appearance and verify native gestures or permission prompts when they are part of the change. |
| Profiles and auth | Resolve all three Expo configs locally with fixture values and verify the corresponding Spring profile behavior. MockMvc's `jwt()` supplies a principal. Use the signed local smoke for issuer validation and the Maestro flow for a native sign-in, link return, vote and relaunch. Exercise refresh, Keychain recovery, sign-out, account switching and protected routes when affected. |
| Workstation release | Run `./scripts/dev release:check` with CI's tool requirements. Use the signed handset procedure when changing Firebase delivery or candidate distribution. [Private beta release](docs/runbooks/android-push-release-check.md#private-beta-release) |

Use the smallest local check that establishes the outcome. Record the command, outcome, and the capabilities exercised by fixtures or the simulator. Record any remaining release-only verification separately from development completion. Keep test runs out of other agents' working processes and clean up task-owned temporary files and services unless the user asked to leave them running.

### GitHub Actions monitoring

For a request to launch workflows, confirm GitHub accepted each run, report its link and current status, then return. For a status question, take one snapshot. Continue watching when the user asks for completion or when a later requested step depends on the result.

When watching, track the specific run IDs and attempts. Use the workflow run's status and conclusion as the stopping condition. Job counts change as matrices expand and conditional jobs start or skip. Inspect jobs and steps to explain a failure or a delay.

Use one monitor for the runs. Back off status checks as long builds progress and send a brief update when a job finishes or fails. If nothing changes for five minutes, report the active step, elapsed time and run link. Bound each observation window and API retry sequence. If GitHub stops returning status, report the last confirmed state and the access error. If the user interrupts the watch, stop the monitor immediately and leave the hosted runs executing unless cancellation was requested.

## Mobile UI

- Keep **To vote** and **My rounds** separate on Home. Put **Notifications** behind the top-right bell and private submitted votes under **Profile → Your activity**. Keep **Home**, **New round**, and **Profile** in the tab bar, with the center action easy to find. Apply the bottom safe area once.
- Reuse `apps/mobile/src/theme.ts` and the shared UI components. Use flat light and dark surfaces and compact rows with right-aligned thumbnails. Use destination colours for selected navigation icons. Use system type, 16-point side padding, and at least 48-unit touch targets. Define recurring margins, gaps, and paired button widths in shared component styles. Reserve inline styles for values calculated at runtime. [Vertical layout and verification](docs/design/README.md#vertical-layout-in-the-round-flow)
- Use `Button` and `ButtonRow` for labeled actions, `IconLabel` for glyphs beside text that can wrap, and `StepList` for known stages on a dedicated screen. Keep shared layout and accessibility behavior in these components. Route code supplies labels, state, and actions. [Shared button, icon, and step layouts](docs/design/README.md#shared-button-icon-and-step-layouts)
- Use the destination accent for primary actions and active selections, including custom filters and controls inside dialogs. Set the accent on the screen and use the shared controls or `useSelectionColors`. Keep secondary actions neutral on accented screens and show saved selections in neutral colours when disabled. Check both appearances. [Control colours](docs/design/README.md#control-colours)
- Follow the [banner and alignment guide](docs/design/README.md#banners-and-alignment) for section headers and ranked templates. For preference lists, use the [toggle row guidance](docs/design/README.md#independent-toggle-rows) and check sibling renders when a save completes.
- Author every app-owned icon, logo, sticker, illustration, texture and store graphic as an editable SVG in [the mobile vector assets](apps/mobile/assets/vectors). Keep paths, layers and a `viewBox` that can be edited and scaled. Render UI artwork as vectors in Expo and the interactive mocks. Generate required launcher and store PNGs from their SVG masters. Camera photos, user uploads and screenshots retain their native image formats. [Asset inventory and export commands](docs/design/icon-taxonomy.md#editing-and-delivery)
- Present Back as a borderless chevron with a 48-unit target. Keep keyboard focus visible and respect the system screen-reader indicator. Clip photo selection and framing previews at the visible image edges using the shared surface or thumbnail radius. Keep profile avatars circular and apply these masks only at display time.
- Place ratings directly under each question and distinguish zero from unanswered. Lead results with the overall average and participation count. Apply score-dependent color only to the overall numeral.
- Keep drafts, ratings, and confirmed settings in place on recoverable failures. Use `FieldError` beside one control, `Notice` for an affected section with usable content, and `ErrorState` when the screen cannot load. Check the original attempt before repeating an uncertain write. Clear private content when access is lost. [Mobile error feedback](docs/design/README.md#error-feedback-across-mobile)
- Prepare round thumbnails and profile pictures on the device. Fetch the authenticated thumbnail variant for feed rows and the detail variant for the photo viewer.
- Review visual changes first at standard text size on the selected mobile target. Use populated screens to judge margins, alignment, typography, photo placement, dividers, and primary actions. Share representative screenshots early so the user can give design feedback during iteration.
- Compare changed screens and adjacent routes with the populated gallery mocks. Check screen gutters, dividers, spacing below controls, button variants, and row actions. Update the gallery and guidance in the same change when the intended design changes. [Divider rules](docs/design/README.md#horizontal-dividers) · [Layout review](docs/design/README.md#checking-the-layout)
- Iterate with signed local fixtures on the selected mobile target. Verify sending, invite return after sign-in, voting, and the host result there. Force upload and submission failures before the release-mode smoke check.
- Keep accessibility support in shared components throughout implementation. Run dedicated accessibility checks, including large text, VoiceOver, and TalkBack, only when explicitly requested.

When a project skill caused rework or pointed to a stale command, finish the task handoff with the skill name, the step that failed and the correction verified on this run.

## Agent roles and dispatch

Keep the selected root model and reasoning effort. When the user has made no selection, follow their Luna / High default. Run work in the root agent by default. Delegate only on explicit user request, using the fewest agents needed. Keep the root responsible for the shared API contract, integration, and final verification. Dispatch leaves only and give each a disjoint slice. Run dependent work in order.

For delegated work on the beta UI plan, use `model: "gpt-6.2-sol"`, `reasoning_effort: "high"`, and `fork_turns: "none"`.

| Host role | Pinned reasoning | Ownership |
| --- | --- | --- |
| `explorer`, `code_mapper`, `pr_explorer` | Luna / High | Read-only architecture, flow or change review. Cite the relevant files, symbols and checks. |
| `worker` | Luna / Extra High | One bounded implementation with explicit file ownership and the smallest relevant check. |
| `operations_watcher` | Luna / Low | Use one watcher when the user explicitly delegates operations for the root task. Fork without parent history. Supply only the absolute working directory, command or run ID, success condition, timeout and permitted retries. Read its terminal JSON result. Leave polling and verification of that run with the watcher. Use the same compact contract for follow-ups within that task. |
| `terra_recovery_readonly`, `terra_recovery_worker` | Terra / High | One matching read-only or implementation recovery for a moderate, bounded Luna reasoning failure after separate user approval. |

Keep short checks expected to finish within 60 seconds in the root. Read the actual role pins and available model IDs in the session. Managed roles may use identifiers that differ from the public model picker. Respect the role configuration and preserve the parent's selection for full-history forks. Avoid modes that can spawn agents automatically unless the user has authorized delegation for the task. [Codex subagents](https://learn.chatgpt.com/docs/agent-configuration/subagents), [Codex models](https://learn.chatgpt.com/docs/models)

### Prompt and handoff

Put stable role rules first and task details second. Reference files, symbols and commands. Omit full transcripts, historical plans, raw logs and secrets. Include the objective, owned paths, read-only dependencies, invariants, acceptance check and stop condition. When changing a shared boundary, settle the contract before handing work to two sides. Preserve the decision, scope, open question and evidence before handoff.

Example prompt for a delegated worker.

> Own only the Spring round authorization change under `backend/src/main/java/app/howuliking/rounds/` and its focused test. Read the OpenAPI contract and media authorization path as needed. Preserve host access, return the existing denial response for unauthorized recipients and keep the API shape intact. Run the relevant PostgreSQL integration test through `./scripts/dev backend:verify`. Return the changed files, test result and any exact remaining gap. Stop after that result or report the blocking dependency.

Discovery, review and implementation return one status with concise evidence. Use `complete` for a verified result, `needs_terra` for a moderate bounded Luna reasoning or completeness gap and `blocked` for a missing permission, input, tool or environment. A recovery role may return `needs_sol` if its bounded gap remains. Close agents at terminal results. Cancel obsolete work and interrupt a non-watcher after 30 minutes without a state change. Start fresh agents for new root tasks. [Prompting Codex](https://learn.chatgpt.com/docs/prompting), [Prompting GPT-6.2 in Codex](https://learn.chatgpt.com/guides/prompting-gpt-6-2-astra)

### Model promotion

OpenAI recommends GPT-6.2 Sol for most Codex work, GPT-6.2 Astra for demanding work, GPT-6 Luna for focused repeatable work and GPT-6.1 Terra for visual reasoning. The repository keeps the user's defaults above. Use the following as recommendations for an explicit model decision and verify availability in the selected client. [OpenAI model selection](https://developers.openai.com/api/docs/guides/model-selection), [Codex models](https://learn.chatgpt.com/docs/models)

| Situation | Candidate when explicitly selected |
| --- | --- |
| Small, known change, code map or local verification | Use the existing Luna role and its pinned effort. |
| Feature or diagnosis across the API contract, Spring and Expo | GPT-6.2 Sol / Medium as a starting point. Consider High when tracing a defect across boundaries or reconciling uncertain evidence. |
| Complex privacy, concurrency, migration or cross-stack decisions with interacting failure cases | GPT-6.2 Astra / High. Consider Extra High when several plausible causes must be tested and the client supports it. |
| Simulator visual review or screenshot interpretation | GPT-6.1 Terra when available. The managed Terra recovery rules still govern recovery roles. |

For a one-off promotion, present the specific gap, evidence, proposed model and effort, and the check that would resolve it. `needs_terra` permits a recommendation only. If the user approves, run the matching recovery once. If it returns `needs_sol`, bring the remaining gap back to the user for a new decision. Missing access, failed infrastructure and unavailable tools are blockers to resolve at their source.

For a lasting change to a project default, compare the current and candidate model on the same representative tasks with the same starting code, constraints, tools and acceptance checks. Include a focused change, a cross-stack integration and a security-sensitive review. Compare correctness, missed findings, pass rate, review rework, time and usage. Propose the lightest model and effort that reliably meets the acceptance bar. Get the user's approval before changing defaults or role pins, then record the reason, scope and rollback choice in the relevant configuration change. [OpenAI model selection](https://developers.openai.com/api/docs/guides/model-selection)

This root file supplies repository-wide instructions. Codex discovers project instructions from the root toward the working directory. Add narrower guidance only for a genuine directory-specific workflow. Use actual Codex configuration to define or pin custom roles when a configuration change is requested. [AGENTS.md discovery](https://learn.chatgpt.com/docs/agent-configuration/agents-md), [Custom agent configuration](https://learn.chatgpt.com/docs/agent-configuration/subagents)
