# how u liking? agent guide

Skip Pages and office artifact skills for this project, including documents, presentations, spreadsheets, Excel, PDF and office templates.

## Repository map

| Area | Source |
| --- | --- |
| Product behavior and beta status | [PRODUCT_BRIEF.md](PRODUCT_BRIEF.md), [TODO.md](TODO.md) |
| Run commands and deployment setup | [README.md](README.md), [scripts/dev](scripts/dev), [compose.yaml](compose.yaml) |
| Backend deployment, verification and recovery | [Operator flows](docs/runbooks/README.md) |
| Backend | [API](backend), [notification service](notification-service), [shared event contract](notification-events), Java 25, Spring Boot 4, Spring Security, JDBC, MapStruct, Flyway, PostgreSQL |
| Android and iOS app | [apps/mobile](apps/mobile), Expo, Expo Router, React Native, pnpm |
| Shared API contract | [backend/openapi/openapi.yaml](backend/openapi/openapi.yaml), Java server interfaces and DTOs, generated TypeScript Fetch client in the [api-client package](packages/api-client/package.json) |

Keep the implementation small. Prefer Spring Boot auto-configuration, Security's JWT resource server, JDBC transactions and constraints, and Expo's native configuration and navigation. Reuse existing services and conventions. Use MapStruct where an existing mapping fits. Use the shared Redis instance for notification wake-ups. PostgreSQL owns committed events, device bindings, preferences and claims. Preserve the user's existing changes and update TODO.md when the user requests progress tracking.

For API changes, update OpenAPI first, regenerate both sides with `./scripts/dev api:generate`, and verify the behavior through the normal API and mobile entry points. Use named schemas for shared API enum values. Preserve the existing wire values and pagination behavior across mobile releases. Put handwritten adaptations beside callers and keep generated files out of patches. See [the API workflow](docs/development.md#api-contract-and-code-generation). Add forward Flyway migrations for schema changes and preserve migrations already applied in shared environments. Use disposable PostgreSQL for tests that modify data.

When deployment topology, service ownership or client routing changes, edit the relevant page in [the draw.io source](docs/diagrams/architecture.drawio), regenerate the four tracked previews with `scripts/export-architecture` (draw.io Desktop 27.0.2 or later), and update [the architecture review](ARCHITECTURE_REVIEW.md) in the same change.

When a backend rollout changes a command, namespace, values order, sender mode or recovery path, update its owning guide and the operator index in the same change. Put measured versions and revisions in dated evidence. Use the installed release and candidate archive for current values. Run `python3 scripts/workstation-release-docs.py --check .` from the checkout. The release packager also checks the extracted guides.

## Environments

Project skills cover development, testing and debugging only. The user handles code pushes, deployment and workstation maintenance. Keep operational procedures in the [operator runbooks](docs/runbooks/README.md).

Use the Linux workstation for the development backend and its dependencies unless the user explicitly requests a different backend. Work in the current checkout.

- **On the workstation**, develop, build, test and inspect the disposable stack locally. Use the local checkout directly.
- **On another machine**, run available source and device checks locally. Use existing connections to the workstation’s development services. Only SSH into the workstation or open an SSH tunnel when the user explicitly requests it. Leave code transfer to the user. If a check needs unavailable services or changes that haven’t reached the workstation, report the gap and identify the revision tested.
- **Mobile testing** can use Android in any environment and the iOS Simulator on the Mac. Changing the test host leaves the backend on the workstation. Check the [client connection](README.md#connect-a-local-client) before testing. Run at most one iOS Simulator and one Android Emulator at a time. Both can run concurrently.

Use a disposable Local Compose stack on the workstation for development and verification. Keep it separate from the persistent invited beta. Use the [workstation Docker setup](README.md#run-locally) with an explicit context and a distinct Compose project, key directory, ports and volumes for each rehearsal. Use synthetic accounts and a workstation mail sink or deterministic fixtures for email flows. Use local fixtures for external integrations such as moderation and push, and keep external delivery disabled in development. Development checks must run without cloud credentials, an external database, a hosted staging server, an EAS cloud build, or a physical phone. Report any remaining platform or device coverage gaps.

Use the workstation’s Kratos and Mailpit for end-to-end authentication checks. Supabase dependencies and projects are outside this architecture, including self-hosted Supabase. Use synthetic identities. Demo mode is for UI smoke checks. Protected API and session checks require signed local tokens through the normal app and server entry points.

Hetzner is reserved for explicitly requested deployment. Run pre-deployment validation against the candidate checkout and disposable services. Handle any distribution signing, public-domain, and device-only checks that require release infrastructure as release activities.

Use `SPRING_PROFILES_ACTIVE` for Spring and `APP_PROFILE` for Expo. Match identity, database, storage and app configuration across profiles. Treat all `EXPO_PUBLIC_*` values as public. Resolve deployed profiles with synthetic credentials and isolate them from local dotenv files. [Profile matrix](docs/configuration.md#choosing-a-profile)

## Security and correctness

- Enforce authorization server-side. A link can open a neutral landing page. Check the signed-in account and its recipient, ownership or moderation rights before returning private round details, photos, ballots or activity. Respect block, decline, suspension, deletion and unpublishing when changing any affected access path.
- Keep the JWT issuer, signature, audience and expiry enforced. Keep fresh authentication for account deletion and MFA for allowlisted moderators outside the single-owner invited beta. The invited owner uses a signed email-code session and an explicit subject allowlist. Use SecureStore for mobile sessions. Treat authentication and authorization as separate checks and include an appropriate denial case when changing either.
- Preserve the distinction between zero and unanswered. Check recipient deduplication, question order, retries, concurrent requests and aggregate consistency when changing publication or voting.
- Keep PostgreSQL-backed Activity functional when Firebase push is off. Recheck notification eligibility and preference before sending. Keep private content out of push text and preserve the API as the source of truth.
- Use structured logs and request IDs for failures. Keep request bodies, invite tokens, credentials, FCM tokens, email addresses, photos and scores out of logs and agent handoffs. Use bounded, redacted output to investigate failures. Limit launcher environments to the values that the process needs.

## Database and multiple app instances

- Route writes, current authorization checks, and read-after-write flows to the PostgreSQL primary. Keep Spring transactions that need a consistent primary snapshot in their default read/write mode. Use explicit PgDog replica routing only for reads that tolerate lag. Run Flyway against the direct primary before starting a new version. Readiness must confirm the primary can answer a query.
- Size per-instance Hikari pools and PgDog's shared primary pool separately. Set `RATING_PHOTO_WORKERS` per instance for the available CPU, memory, and moderation capacity. Keep storage, moderation, identity deletion, and FCM calls outside database transactions. Claim photo jobs on the primary with expiring PostgreSQL leases and condition publication on the current lease. Publish approved media, the round, invitations, and Activity in one short transaction. Keep cleanup separate and check primary ownership before deleting orphaned approved objects.
- Exercise local photo changes through the single Compose API and signed S3Mock PUTs. For shared-worker qualification use two Linux API pods behind workstation Nginx and PgDog with disposable SeaweedFS. Stall storage and moderation with eight active uploads and check votes, Activity, and transaction state. Check relaunch and resume on the selected mobile target, automatic publication after the detail JPEG arrives with its crop, compatibility with older two-file uploads, duplicate Send, and cancellation. Verify signature enforcement and the staging lifecycle rule on hosted storage before enabling the beta rollout.
- Use the OpenModerate container for local model checks and fixtures for automated tests. Hosted profiles require the private OpenModerate endpoint and key. In enforced profiles, keep publication blocked while moderation is unavailable. The invited workstation publishes validated content, records model evidence in PostgreSQL and leaves removal to its owner.
- Push consent belongs to the signed-in account on one installation. After profile setup, offer push once for the current account and installation. Request OS permission only after the account explicitly enables push. Only fetch a messaging token after opt-in and OS permission. Bound registration and dispatch by the signed provider session end and the 30-day maximum. Reconcile on token rotation, foreground and reconnect. Unsubscribe removes one registration. Session revocation removes the session’s registrations and any legacy unbound registrations on that account. Account deletion removes every registration and queued delivery. Preserve account-wide category choices and in-app Activity independently. Exercise these paths with the local push fixture and two devices before testing real FCM or APNs.
- Require native push configuration in Android and iOS mobile release builds. Qualify live delivery on signed devices before distribution. When changing push, preserve both event-time subscription and send-time authorization. Acknowledge accepted messages before handling individual token failures. Retire a device only for confirmed unregistration of its current token and claim. Token rotation on the same binding retains the dispatch ID. Select an explicit sender profile and use `local` for fixture checks. [Push ADR and restore procedure](docs/adr/done/0005-push-notification-service.md)

Keep live and synthetic Umami projects separate. Require the signed-in account’s current analytics consent. Deduplicate callbacks and verify tap ownership before attribution. Withdrawal rotates the pseudonym and erases linked measurements in both stores. Exclude raw events and receipts from backups. [Measurement rules](docs/adr/todo/0006-beta-product-analytics.md) · [Setup and recovery](docs/runbooks/umami.md)

## Workstation diagnostics

Use the workstation’s [development diagnostics](docs/development.md#local-observability) for logs, graphs, traces, alerts, database and Redis checks, and resource usage. Confirm the disposable project and engine first. From other hosts, use existing access to development dashboards and report missing coverage. Gather native logs on the device host. Keep live beta data out of development checks.

Use read-only diagnostics against existing services. Prefer the project helpers and, when available, the `read-logs`, `read-db` and `read-redis` skills. Use Grafana and Prometheus for graphs, Loki for logs and Tempo for sampled traces. Match the service, time window and request ID where available. Check scrape freshness before interpreting a gap. Report bounded, redacted evidence and any missing coverage.

## Verification

Run the smallest relevant check in the checkout containing the change. GitHub Actions runs the shared gates for PRs and pushes to main. Use the [verification commands](README.md#verify) for targeted local reproduction. Keep integration tests and containers on the workstation. Report the target, revision, result, first actionable failure and missing coverage.

| Change | Development workflow |
| --- | --- |
| API, schema or authentication | [Contract change](.agents/skills/api-contract-change/SKILL.md) · [Signed API calls](.agents/skills/api-curl/SKILL.md) · [Backend debugging](.agents/skills/backend-debug/SKILL.md). Test fresh and upgraded schemas, signed auth and denial cases. Run `./scripts/dev check` for shared contracts. |
| App or navigation | [Source checks](.agents/skills/mobile-verify/SKILL.md) · [Local builds](.agents/skills/mobile-build/SKILL.md) · [Device debugging](.agents/skills/mobile-debug/SKILL.md). Check native behavior on the selected host. |
| Reports and rules | [Moderation review](.agents/skills/moderation-review/SKILL.md) with synthetic cases. |
| CI or release tooling | [GitHub checks](.agents/skills/github-checks/SKILL.md). Use `./scripts/dev release:check` for packaging, chart, edge or alert changes. |
| Routing and shared workers | [Linux qualification](docs/runbooks/workstation-benchmarks.md) with disposable data. Verify recovery, primary consistency and retries. |
| Sender | `./scripts/dev backend:verify -pl notification-service -am`. Check claims, mixed provider outcomes, Redis outage, authorization and restore. Use the [sender workload](docs/adr/in-progress/0001-workstation-beta-and-performance-testing.md#push-sender-qualification) for performance changes. |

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
- Prepare the detail JPEG, thumbnail crop and profile pictures on the device. The backend generates the round thumbnail. Fetch the authenticated thumbnail variant for feed rows and the detail variant for the photo viewer.
- Review visual changes first at standard text size on the selected mobile target. Use populated screens to judge margins, alignment, typography, photo placement, dividers, and primary actions. Share representative screenshots early so the user can give design feedback during iteration.
- Compare changed screens and adjacent routes with the populated gallery mocks. Check screen gutters, dividers, spacing below controls, button variants, and row actions. Update the gallery and guidance in the same change when the intended design changes. [Divider rules](docs/design/README.md#horizontal-dividers) · [Layout review](docs/design/README.md#checking-the-layout)
- Iterate with signed local fixtures on the selected mobile target. Verify sending, invite return after sign-in, voting, and the host result there. Force upload and submission failures before the release-mode smoke check.
- Keep accessibility support in shared components throughout implementation. Run dedicated accessibility checks, including large text, VoiceOver, and TalkBack, only when explicitly requested.

When a project skill caused rework or pointed to a stale command, finish the task handoff with the skill name, the step that failed and the correction verified on this run.
