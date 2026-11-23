# Public beta code and security review

21 November 2026. The starting checkout was clean at `e0092ea`. This register follows the [first architecture review](../ARCHITECTURE_REVIEW.md). The [beta checklist](../TODO.md) tracks the wider release. Three independent GPT-6.2 Astra reviewers used extra-high reasoning for backend privacy, native privacy and release infrastructure. The coordinating review covered cross-stack behavior and integration checks. Hosted controls and device-only checks remain open until verified on their respective targets.

## Findings and fixes

| Priority | Finding | Change and evidence |
| --- | --- | --- |
| High | A host could lose an additional-invite receipt on restart and send a private round to newly added group members. | The app persists the account, round, send key and explicit friend selection before dispatch. A retry uses the first receipt even after closure. The local store tests cover restart, a changed group, duplicate preparation, account isolation and failed storage. PostgreSQL tests cover exact counts and one Activity item per new invite. |
| High | The API accepted correctly signed tokens without the claims required for sign-out and immediate revocation. | The decoder now requires a canonical session UUID and a parseable provider session end. Protected calls always check the session revocation table. Decoder tests cover incomplete claims, signed-token validation and key rotation. The signed Kratos smoke covers issuance, revocation and a separate live session. |
| High | A moderator operation could wait for another transaction, then proceed after the operator was suspended or deleted. | Listing reports, resolving them and verified deletion now recheck and lock the active moderator inside the transaction. The PostgreSQL tests cover suspended operators and ordinary moderation. |
| Medium | Account deletion left upload receipts, fingerprints and correlation IDs indefinitely. | A bounded primary-database sweep removes terminal receipts belonging to deleted accounts after staging cleanup. PostgreSQL tests cover old deletions, outstanding staged bytes and active-account receipts. |
| Medium | Interrupted avatar preparations survived in Documents, and device backups could carry private state and crash consent. | Avatar preparations now use cache. Startup removes abandoned files after checking every account’s pending rounds. iOS excludes Documents from backup. Android disables app backup. Crash consent stays on the installation. Previously opted-in users must opt in once after upgrading. Cleanup tests cover multiple accounts, concurrent preparation and unreadable metadata. |
| Medium | Normal API JSON bodies had no application byte limit. Some array payloads accepted by the deserializer produced internal errors. | The API enforces a 1 MiB limit on declared and streamed bodies before deserialization. Mobile diagnostics retain their 16 KiB limit. Round questions, audiences, group members and ballots reject null elements. The contract documents the limits. |
| Medium | Host polls loaded and serialized every named ballot while that list was hidden. | The host requests a summary by default and asks for named ballots when expanding the list. The public API keeps the full result for existing clients. Integration checks cover both representations, ETags, voter privacy and zero scores. |
| Medium | Sending to a group performed several database writes per recipient and repeatedly searched a list under transaction locks. | Set membership replaces repeated list scans. Recipient insertion returns newly added IDs and Activity and optional push enqueueing use set-based writes in the same transaction. Duplicate sends avoid redundant summary refreshes. Existing concurrency, push and replay tests pass. |
| Medium | A stalled photo worker could miss alerts with fewer than nine processing jobs. Missing trace context also broke correlation after nested spans. | A queue-age gauge covers both uploading and processing after their next eligible claim time. Storage 4xx failures count separately from expected missing files. Nested instrumentation restores the outer log context. Promtool evaluated a single overdue job, recurring dependency failures and ordinary missing objects. |
| Medium | Opening the recipient picker mounted every friend and could start one photo request per friend. | Both entry points fetch 20 friends or groups per page. The API searches the authorized directory before pagination. Selection survives page changes. Target-device memory and media request counts remain to be measured. |
| Medium | The JavaScript lockfile contained two packages with known availability issues. | Updated glob and minimatch, then regenerated the lockfile. Both the registry audit and advisory metadata identify the former versions. [glob advisory](https://github.com/advisories/GHSA-3g3m-2fjr-6pw4) · [minimatch advisory](https://github.com/advisories/GHSA-g3hv-75wg-m249) |
| High | The Android release dependency graph included Gson 2.8.6 (CVE-2022-25647) and Commons IO 1.4 (CVE-2021-29425) through Expo modules. | The Expo prebuild now constrains Gson to 2.11.0 and Commons IO to 2.20.0. A release APK built, and the resolved Gradle graph contained the corrected versions. |
| Medium | The crash ingress example forwarded client headers and could log identifying request information. | The ingress now forwards only required headers and suppresses raw request logs for the crash hostname. A local Nginx fixture delivered a compressed envelope, denied other methods and paths, and checked headers and logs. |
| Medium | The moderation container could listen without an API key and claim readiness before its model loaded. | Startup requires a key. The health check requires a loaded model. The local container checks exercised missing credentials and both readiness states. |
| High | The dashboard server, two metrics exporters and the development mail sink contained critical component advisories. | Upgraded all four images, pinned their multi-platform indexes and verified dashboard provisioning, live scrape series and local mail delivery. The container inventory records the remaining findings. |
| Medium | CI actions used movable tags and checkout retained repository credentials. The local auth proxy image had a critical advisory. | All four CI actions now use verified release commit hashes and checkout drops credentials. The workflow parsed locally. Caddy 2.11.9 is pinned by digest. A disposable proxy preserved no-store on success and missing resources. The updated image scanned at zero critical and two high on ARM64 and AMD64. |

## Review coverage

| Area | Evidence and scope |
| --- | --- |
| Identity and authorization | Traced JWT validation, current account and session checks, sign-out, fresh-code deletion, moderator MFA, public link landings, private rounds, templates and media access. Tests include absent or denied credentials, blocks, declines and deletion. |
| Transactions and background work | Traced lock ordering, publication and ballot replay, summary refresh, group expansion, durable Activity, preference-aware push, photo leases, object cleanup and deletion retries. PostgreSQL and S3Mock provide local integration coverage. The earlier two-process smoke and measured summary timings are recorded in the architecture review. |
| UI and storage | Traced sign-in return paths, host and voter views, zero scores, pending submissions, invitation recovery, media variants, account switches, private files, backup and crash consent. Existing native accessibility and distribution gates remain in the beta checklist. |
| Observability and supply chain | Reviewed structured logs and correlation, alert predicates, dependency manifests and Git history. Gitleaks found one historical match, the literal UserDefaults key for storing the crash consent preference. It contained no credential. The staged patch scan flagged the same key in the lines that remove the old preference. The frozen pnpm install and registry audit passed. Trivy reported zero known advisories in the JavaScript lockfile, 247 packaged Spring Boot libraries, 178 external Maven components in the Android release runtime graph and 198 CocoaPods entries. Native platform binaries, tools and image packages have separate coverage. These results describe the versions and advisory data available on the review date. |

## Local verification

- `pnpm install --frozen-lockfile` and `./scripts/dev check` passed. The latter regenerated both API clients, passed 59 backend and 23 mobile tests, and type-checked the app. PostgreSQL and S3Mock ran in disposable containers.
- `node scripts/test-local-auth.mjs` passed against local Kratos and Mailpit. It covered fresh email verification, signed bearer access, immediate session revocation, account deletion, protected media, retries and zero-star ballots.
- The iPhone Simulator Release app sent an additional invitation through a proxy that discarded the successful response. After a process restart and a group membership change, **Check delivery** returned the original count of one. PostgreSQL contained one send receipt and one new Activity item. The later group member received no invitation. The installed app's Documents directory reported the backup-exclusion flag.
- The Android emulator opened the host's results in dark appearance, expanded named ballots, selected a group and reopened the round from a cold deep link. The rebuilt local Release APK carried `allowBackup=false`. All three Expo profile configurations resolved locally.
- Promtool validated nine rules and evaluated the overdue-worker and dependency-response alert fixtures. Release workflow parsing and local Caddy, Nginx and moderation fixtures passed. Hosted CI execution, container runtime configuration and alert receipt require separate release evidence.

## Container image scan

Each row counts distinct high and critical package/advisory pairs for the image and platform inspected. The [image findings CSV](public-beta-image-findings.csv) records each outstanding pair, image configuration digest, installed version and available upstream fix. The five rebuilt service rows use the locally assembled Compose images. The database row also includes a separate scan of its distribution-packaged gosu binary. The API row covers its JRE base. Application libraries were scanned separately. Verify the exact assembled artifacts on the release platform.

| Service | Scanned image | Platform | Critical | High |
| --- | --- | --- | ---: | ---: |
| API runtime base | `docker.io/library/eclipse-temurin:25-jre` | amd64 | 0 | 0 |
| Auth proxy | `docker.io/library/caddy:2.11.9-alpine` | amd64 | 0 | 2 |
| Identity service | `localhost/howuliking-kratos:v26.2.0-r1` | arm64 | 0 | 17 |
| Local email | `docker.io/axllent/mailpit:v1.34.0` | arm64 | 0 | 0 |
| Database | `localhost/howuliking-postgres:17-r1` | arm64 | 0 | 2 |
| Connection proxy | `ghcr.io/pgdogdev/pgdog:v0.1.65` | arm64 | 0 | 0 |
| Local object store | `localhost/howuliking-s3mock:5.2.3-r1` | arm64 | 0 | 5 |
| Moderation | `localhost/howuliking-openmoderate:1.1.6-r1` | arm64 | 0 | 56 |
| Prometheus | `docker.io/prom/prometheus:v3.12.0` | arm64 | 0 | 34 |
| Grafana | `docker.io/grafana/grafana:13.0.13` | arm64 | 0 | 3 |
| Alertmanager | `docker.io/prom/alertmanager:v0.33.0` | arm64 | 0 | 34 |
| PostgreSQL exporter | `ghcr.io/prometheus-community/postgres-exporter:v0.21.1` | arm64 | 0 | 0 |
| Node exporter | `docker.io/prom/node-exporter:v1.13.1` | arm64 | 0 | 0 |
| Alloy | `docker.io/grafana/alloy:v1.16.0` | arm64 | 0 | 60 |
| Loki | `docker.io/grafana/loki:3.6.11` | arm64 | 0 | 46 |
| Tempo | `docker.io/grafana/tempo:2.10.5` | arm64 | 0 | 48 |
| Crash ingestion | `localhost/howuliking-glitchtip:7.0.0-r1` | amd64 | 0 | 179 |

The former Grafana image had six critical and 110 high findings. Its replacement provisioned both project dashboards and four data sources in a disposable instance. The replacement exporters emitted the CPU, memory, filesystem, database connection and lock series the dashboards use. The replacement Mailpit image passed SMTP delivery, recipient search and message retrieval. The Compose files pin the upstream image indexes, which include ARM64 and AMD64. [Grafana patch release](https://github.com/grafana/grafana/releases/tag/v13.0.13) · [PostgreSQL exporter release](https://github.com/prometheus-community/postgres_exporter/releases/tag/v0.21.1)

### Critical image fixes

All 12 previously reported critical package/advisory pairs cleared across the five rebuilt images. The 17-row inventory now totals zero critical and 486 high pairs, down from 12 and 617 respectively. Trivy scanned the rebuilt filesystems and application packages with its 21 November 2026 advisory database. Use `trivy image --image-src docker --scanners vuln --severity HIGH,CRITICAL IMAGE` against each assembled image. The CSV identifies the exact image configurations and remaining high advisories. When upstream images include the fixes, verify them against the same tests and remove the corresponding local build recipes.

| Service | Remediation | Local verification |
| --- | --- | --- |
| Kratos | Rebuilt v26.2.0 with SQLite enabled, pgx v5.13.0 and Alpine 3.24. This addressed CVE-2026-33815, CVE-2026-33816 and both OpenSSL packages flagged for CVE-2026-31789. | Migrated the previous image’s SQLite schema and ran the signed Kratos, Mailpit and Spring flow through local ingress. Registration, verified address change, protected API access, session revocation and identity deletion passed. |
| PostgreSQL | Kept PostgreSQL 17 and its entrypoint. Replaced the bundled gosu affected by CVE-2025-68121 with Alpine's package built with Go 1.26.9. | A PostgreSQL 17 data volume retained a fixture row through the upgrade. The integration suite used the patched image for migrations and concurrent transactions. A separate binary scan identified one remaining high Go advisory in gosu. |
| S3Mock | Updated all three embedded Tomcat jars and the runtime classpath to 11.0.29. This resolved CVE-2026-65182, CVE-2026-65637, CVE-2026-65905 and CVE-2026-68525. | Read back an object written to a named volume by the previous image. Integration tests and the live API smoke exercised upload, publication retries, protected photo reads and deletion. |
| OpenModerate | Moved the CPU model runtime from Debian Bookworm to Trixie to resolve CVE-2025-7458 and CVE-2023-45853. Retained Python 3.12.16 and the pinned model. | The Compose health check required a loaded model. The API classified a fixture JPEG with a key and returned HTTP 401 without one. |
| GlitchTip | Replaced the affected certifi bundle with the hash-verified 2026.10.18 wheel for GHSA-6q48-6c7w-9gw2. | Initialised the database, loaded TLS roots with the installed bundle, and received HTTP 200 from the health endpoint through the Mac's AMD64 configuration. |

## Open findings and release checks

The app enforces a 30-second visibility deadline for private rounds and limits new rounds to 100 active recipients. The target-host release gates are recorded in [ADR 0004](adr/0004-closed-round-privacy-and-beta-capacity.md).

- [ ] **Release artifact scan.** Scan the assembled release images on the target platform, record their immutable digests, and triage outstanding high advisories for runtime reachability and remediation or explicit acceptance. The CSV covers the image platforms listed above.
- [ ] **Email-change UX.** Local Kratos sends a verification email after a profile change. The app also requests a verification flow for the new address, which can deliver a second email. Review this flow so the user receives one applicable code. The smoke test selects the message for its requested flow and checks the provider confirmed verification.
- [ ] **Privacy · Continuously visible closed rounds.** Distribute a mobile build with the deadline to every beta tester. Repeat the local simulator and emulator checks on the distributed builds, including the photo viewer. Exercise offline expiry, resume, a block, moderator removal and a drop below three counted ballots.
- [ ] **Capacity · Large audiences and lists.** Measure competing sends and blocks across instances at the 100-recipient limit. Measure query duration, lock waits, mobile memory and media requests while paging through 100, 1,000 and 10,000 directory entries. Include overlapping groups and on-demand host ballots.
- [ ] **Capacity · Mixed load and failover.** Exercise eight stalled uploads plus concurrent fresh votes to the same round, Activity reads and telemetry on the beta-size host configuration. Record latency, pool occupancy, queue age, readiness during a primary outage and the effect of paused replica replay. Local fault checks through Nginx and PgDog covered a paused streaming standby, denial after a block, primary outage and fresh votes after recovery. Target-host mixed-load qualification remains open.
- [ ] **Abuse and operations.** Define account and ingress budgets for repeated friend requests, invitations and reports. Verify rate-limit behavior for real auth email issuance, alert delivery/recovery, redaction at ingress and moderation staffing. The app already has upload and diagnostics limits.
- [ ] **Release environment.** Verify provider and origin isolation, token revocation and key rotation, object-store signatures and the two-day staging lifecycle for late-arriving uploads, backup restore, crash symbolication with consent, signed builds, universal/app links, and delivery settings. Keep external push opt-in. Run the remaining device accessibility and slow-network flows from the beta checklist.
