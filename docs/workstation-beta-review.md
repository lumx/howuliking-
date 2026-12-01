# Invite-only workstation beta review

**Commit `bb939771c6bd` is ready for physical-device and workstation testing.** The Mac rehearsal on 23–24 November 2026 used Flyway V37, synthetic identities, local email and private endpoints. The full suite passed 152 tests. The two-API run completed 380 operations and verified all 60 new ballots. [Verification results](#database-review-on-24-november)

Use this revision for the USB Android check and Linux workstation rehearsal. Admission of invited testers follows the device, analytics, HTTPS, storage and restore checks below. Public rollout on Hetzner has a later release decision. [Remaining release checks](#physical-android-and-the-workstation)

## Findings and retests

| Finding | Fix and evidence |
| --- | --- |
| A later export could count rounds or ballots committed during a collection pause. | V31 records the collection switch with each business write. Every projection still requires a current grant. A V30 upgrade retained existing business rows and excluded their uncertain measurement history. Real Umami export covered a paused action, a new grant, withdrawal, re-enrolment and account deletion. The eligibility view also excludes suspended accounts. |
| The exporter reread nearly 90 days of data every minute. | Changes queue a visitor once. Each tick processes at most 256 pending visitors, streams rows in batches of 256 and acknowledges the observed revisions after the destination commit. An hourly reconciliation repairs a restored destination and expires aged data. Export rows, duration, failures and last success are metered. |
| Email changes sent a second code; self-registration was open to outsiders. | The app consumes the settings continuation and offers an explicit resend, including after relaunch. Kratos and Mailpit passed first-code, wrong-code, expiry, resend, revoked-session and fresh-code deletion checks. A privately provisioned identity signed in with registration closed and an outsider was denied. |
| A lost template-create response could duplicate the template. | API create accepts an owner-scoped idempotency key. Both editors replay the original input and apply an intervening edit to the recovered template. Tests cover identical and conflicting retries. A native template was created on each rebuilt app. |
| Android lost the editor after gallery process reclamation. | Recovery ties one pending result to the initiating account, editor and draft. Killing the actual app process with the system picker open recovered the round draft and avatar editor. A missing native result offered reselection and the round accepted the replacement photo. |
| Ballot and publication paths repeated SQL per question or lock. | Question and score inserts are set-based. The new ballot increments totals under the round lock in question order. Replays preserve zero scores and original counts. Relationship locks use one ordered query. |
| Account deletion needed reverse indexes on five relationships. | PostgreSQL chose all five indexes on a synthetic 12,000-account dataset after ANALYZE. Warm execution times for individual reverse lookups were 0.017–0.048 ms. Larger and colder workstation measurements are still required. |
| Older directory calls allocated two full lists. | Installed mobile callers page their directories. The compatible legacy response maps items during serialization and records row counts by operation. A legacy call can still load the entire authorized source list. |
| Completion logs missed mapped API routes; conditional responses duplicated work. | Logging records the matched MVC pattern after dispatch. One response filter produces private ETags. Both API instances denied a previously authorized conditional request after a block while the standby was stale. Two unused request types were removed. |
| The release instructions referenced emulator-only targeting and older analytics setup. | USB targeting now selects an explicit physical serial. The release runbooks cover the current collection switch, separate synthetic collector and forward migration. |
| Runtime images and the private rehearsal dependencies contained flagged packages. | Rebuilt and rescanned the images. The security register records exact image identifiers, remaining advisories and the Linux release decision. [Security register](public-beta-security-review.md) |
| The workstation topology had no installable chart or repeatable fault test. | The two-API rehearsal used the Helm chart to provision the APIs, ingress, PgDog, primary and standby, private identity and media, Redis, a fixture sender and optional monitoring. The runner verifies stale-replica denials, both readiness probes, cross-instance replay and recovery of eight photo jobs. [Workstation procedure](runbooks/workstation-benchmarks.md) |
| Concurrent result polling sometimes caused ballot writes to fail with HTTP 503. | PostgreSQL reported serialization failures while readers used JDBC session isolation across a transaction pool. Multi-query reads now request a repeatable snapshot inside the current transaction. Ordinary writes retain read-committed semantics. |

## Measurements on the Mac

The first review’s `./scripts/dev check` regenerated the API client, ran 72 API tests and 17 notification-service tests, type-checked mobile and passed all 50 mobile tests. Local release builds ran on the iPhone 17 Pro simulator and the Android 16 Pixel 10 Pro XL emulator. The private OpenModerate service returned a decision for a fixture JPEG and rejected the same request without its key.

Two fresh 30-second runs went through HTTPS ingress, two API pods, PgDog and a primary with a streaming standby. Each run completed all 380 scheduled operations with zero failed, invalid or dropped responses. Authorized host results and a separate query against the primary both confirmed 60 ballots per run.

| Operation | Requests per run | First p95 | Second p95 |
| --- | ---: | ---: | ---: |
| Submit a ballot | 60 | 40.7 ms | 32.0 ms |
| Read Activity | 120 | 21.1 ms | 17.9 ms |
| Poll closed results | 200 | 21.2 ms | 19.8 ms |

A third run used the checked-in `scripts/workstation-bench smoke` launcher during the Redis outage. All 380 operations completed, all 60 ballot acknowledgements reconciled and ballot p95 was 37.6 ms. With Redis unavailable, the private fixture sender polled PostgreSQL, accepted the valid device and retired only the unregistered device. The exporter stayed reachable and the Redis availability alert fired. Restoring Redis cleared it.

On this dataset, PostgreSQL recorded 128 ballot inserts averaging 0.242 ms, with a slowest insert of 1.86 ms. The most frequently called round-access query averaged 0.064 ms over 569 calls. The seven most expensive qualifying round and ballot statements by cumulative execution time wrote zero temporary blocks. These are warm local samples. Workstation measurements still need realistic cardinalities, sustained contention and cold storage.

The final Helm fault run paused the standby, then confirmed both API pods denied the previously authorized results and Activity. Stopping the primary made both readiness probes return 503 while both liveness probes returned 200. From the return of the primary start command, the two APIs recovered their authorized read and write paths in 1.79 and 1.81 seconds. Eight interrupted photo jobs waited for storage and then moderation with both DB pools available. Fresh ballots and Activity continued to work. After one API stopped, its peer recovered all eight within 119.2 seconds, with one publication and one invitation per job.

The revised monitoring stack scraped both APIs, the sender, PgDog, PostgreSQL, Redis and Alloy. Both Prometheus rule suites passed. Tempo returned a trace and Loki exposed only the configured filename, job, level and service-name labels. The synthetic application and Umami archives restored into separate empty databases with zero raw measurement events. Reconciliation from the current synthetic source restored the two surviving account choices.

Both release apps completed first-time sign-in with an admitted account, consent dismissal, profile validation and setup, and reached Home. Both opened the OS share sheet for a friend link. On iPhone, a backend outage hid an open private round by its visibility deadline. A retry after recovery restored the round. The voter submitted an in-app report and opened the full-size photo. When the host blocked the voter, the open viewer removed the photo and round title on revalidation. Signing out allowed a different admitted account to complete onboarding.

Across 22 ARM64 images the scan found zero critical advisories. The API, migration and sender images from that pass also had zero high advisories. Remaining high findings in Kratos, OpenModerate and private monitoring need a decision against the exact Linux artifacts before invitations. [Candidate image register](public-beta-security-review.md#workstation-candidate-23-november-2026)

## Second review on 23 November

Separate mobile and security reviewers examined the candidate. The follow-up also checked consent at event time, SQL reporting, upgrade behavior and the interactions between the new controls and existing retry and capacity rules.

| Finding | Change and evidence |
| --- | --- |
| The intended workstation HTTPS boundary had no deployable origin policy. Stock Nginx also wrote full request URLs alongside a redacted log in the first configuration tested. | The origin allowlists public routes and serves private identity deletion on a separate listener. Local TLS tests covered email-code sign-in, signed API access, public JWKS, closed registration, rate-limited native flow creation, denied public management access and private deletion. Repeating the requests after the logging correction produced only status, elapsed time and upstream status in the access log. [Origin procedure](runbooks/workstation-benchmarks.md#invite-only-https-origin) |
| An admitted account could repeatedly generate contact or moderation work. | Transactional per-account counters cover friend requests, friend links, new round invitation recipients and reports. Concurrency, independent allowances, rollback, expiry, action-specific 429 responses, retry headers and invitation replay at the limit passed. |
| The weekly report could include invitations or friend-link acceptances committed while measurement was paused. | A forward migration records the collection switch on the business action. In the disposable upgrade, existing rows survived with measurement off. The weekly SQL excluded a paused invitation and included an enabled invitation. The integration checks also cover consent withdrawal. |
| A lost copy response could duplicate a template. An unresolved selected template could leave a draft sendable with the wrong questions. | A stored account- and source-specific retry key recovers the original copy. The server inserts questions in one ordered statement. The composer requires a loaded template or an explicit choice to keep draft questions. Template controls stay locked while saving. |
| Android picker interruption could lose edits or the original invitation. An old picker could redirect a new deep link, and a restored round photo used a separate save path. | SecureStore preserves profile edits and the return destination. Recovered round photos use the same draft save and retry path as normal selection. On the release emulator, terminating the app in the picker and relaunching restored both typed fields. Saving the profile reopened the original invitation. An explicit public-template link took priority over an interrupted editor and the following ordinary launch opened Home. |
| An open friend link could continue showing a sender after access was revoked in the background. | The app clears the sender on background and rechecks when focused. On the release iPhone simulator, blocking the viewer while the app was in the background removed the sender and Accept action on return. The same build then used a public template in the round composer. |

The final `./scripts/dev check` passed 75 API tests, 17 notification-service tests and 54 mobile tests, including mobile type-checking and client generation. Both local release builds succeeded. The V31-to-V32-to-V33 database upgrade and the HTTPS origin checks used disposable synthetic accounts and storage.

One additional fault was in the integration test harness. Class-scoped databases stopped while cached Spring contexts still had scheduled work. Closing each context and its data source before Testcontainers stops its database removed the shutdown errors. The last full run produced zero scheduler exceptions or failed connection validations.

The rebuilt API, migration and sender images each had zero high and zero critical findings in the ARM64 Trivy scan. Their image IDs are recorded in the [security register](public-beta-security-review.md#workstation-candidate-23-november-2026).

The same images ran in a fresh two-API Helm installation on the Mac. Twenty simultaneous friend-link writes across the two pods returned ten successes and ten rate-limit responses. A direct primary query found ten links and ten charged units. Two 30-second runs each completed **380 of 380 operations** with zero failed, invalid or dropped responses. Authorized reads and the primary independently confirmed all 60 ballots in each run.

| Operation | Requests in each run | Redis available p95 | Redis offline p95 |
| --- | ---: | ---: | ---: |
| Submit ballot | 60 | 33.9 ms | 35.4 ms |
| Read Activity | 120 | 21.5 ms | 23.4 ms |
| Poll closed results | 200 | 22.1 ms | 25.9 ms |

With replica replay paused, both APIs denied the stale access. Stopping the primary made both pods unready while liveness stayed healthy. Authorized reads and writes recovered in 2.14 and 2.07 seconds after the primary start command. Storage and moderation each stalled eight jobs. The surviving API recovered all eight within 119.3 seconds and published each exactly once. Across the baseline and early fault checks, PostgreSQL recorded 64 ballot inserts averaging 0.207 ms with zero temporary blocks written.

While Redis was down, a signed friend request committed. Scrapes from both fixture workers and a direct DB check confirmed one accepted device, retirement of only the unregistered device, and zero pending deliveries for both. A fresh request after Redis recovered produced the same outcomes. The Redis and push Prometheus rule suites passed.

## Transaction and data-contract review

The review followed writes through PostgreSQL, Spring response mapping, OpenAPI and the generated mobile client. Separate reviewers traced transaction ordering, HTTP contracts and the public profile projection.

| Finding | Correction and verification |
| --- | --- |
| PostgreSQL allowed a score to reference a ballot in one round and a question in another. | V34 backfills each score's round and enforces both relationships with composite foreign keys. A populated upgrade retained valid scores, including zero. The old insert shape still works for a matching question. PostgreSQL rejected the cross-round write. |
| Concurrent upload retries and rejected audience selections could consume slots without creating a reservation. | V35 charges the winning insert inside its transaction. A rolling minute admits ten new reservations per account. Nine existing reservations survived the upgrade. Five independent connections competed for the tenth slot and exactly one succeeded. After the window expired another insert succeeded. The quota query read ten index entries from a fixture with over 1,500 reservations. |
| Incomplete or legacy profiles could yield a missing display name or an invalid username in a required Person field. | V36 defines the profile projections used by account setup, friends, requests, blocks, friend links, round owners, audiences and named ballots. Incomplete accounts can finish setup. Existing relationships survive, and the API can still block or remove a relationship. Hosts retain their vote totals while a legacy voter repairs their profile. A lookup among 10,000 synthetic profiles used the existing username index. |
| Retrying a committed template copy could return 404 after the author withdrew the original. | The retry looks up the caller's own copy and checks its request fingerprint. The original key recovered the same ordered questions. A new key received 404. |
| Home sent conditional requests to a route the ETag filter skipped. | The filter now covers the hosted-round feed. HTTP tests covered the initial 200, an unchanged 304, and a fresh 200 when closing a round changed the open-only feed. |

The review also checked ballot and summary lock ordering, competing relationship changes, notification claims and analytics acknowledgements. A test now verifies that an export worker holding an old queue revision cannot acknowledge a withdrawal. The queued ballot-readiness test uses the stored submission time to check events immediately before and after the vote.

The full local check passed 80 API tests, 17 notification-service tests, 54 mobile tests, contract generation and mobile type-checking. The earlier simulator and emulator runs exercised the mobile build before this server review.

The rebuilt candidate ran in two pods on the Mac through HTTPS ingress and PgDog. A Home response from the first pod supplied an ETag accepted by the second. At the last upload slot, simultaneous same-key writes returned one reservation ID and distinct-key writes returned one 202 and one 429 with a retry delay. The primary held exactly ten reservations for each of the two synthetic accounts. A separate 30-second run completed all 380 operations with zero dropped requests, invalid responses or failures. It verified 60 committed ballots. The p95 was 39.8 ms for votes, 23.0 ms for Activity and 27.8 ms for closed results.

With standby replay paused, both pods denied the revoked results and omitted the revoked Activity. During primary loss both pods went unready and stayed live. Their authorized reads and writes recovered 1.96 and 1.98 seconds after the primary start command returned. Eight uploads stalled first on storage and then on moderation. After their worker pod stopped, its peer drained the jobs within 119 seconds and published each round and invitation exactly once. The primary reported Flyway V36 and zero scores whose round differed from their ballot or question.

When upgrading an existing database, V34 validates every stored score before commit. An existing cross-round score stops the migration for investigation. V35 enforces the new quota for every writer. The updated API maps that database limit to HTTP 429, so direct beta traffic to the updated pods after migration.

## Database review on 24 November

On PostgreSQL 17, Flyway V37 produced 36 application tables with 36 primary keys, 106 indexes and 47 foreign keys. Of the foreign keys, 22 cascade on deletion, 24 use the default `NO ACTION`, and one clears the ballot reference on a push receipt. The catalog had zero invalid indexes, unvalidated constraints or exact duplicate indexes. The count excludes Flyway's own table and indexes. [Model and timestamp decisions](adr/done/0007-relational-integrity-and-deletion.md)

A populated V36 database accepted a ballot with no matching invitation. V37 rejected that upgrade and rolled back to V36. Removing the deliberately invalid fixture allowed the migration to complete and preserved a legitimate zero score. An independent empty schema applied all 37 migrations. In a fixture with 16,384 reports, each of the two erasure lookups had scanned 274 heap buffers for eight matches. With V37 each lookup visited eight heap blocks and two index buffers. A separate fixture with 4,097 scores used the existing ballot and question indexes for both same-round lookups.

`./scripts/dev check` passed 81 API, 17 notification-service and 54 mobile tests, regenerated the shared contract and type-checked the app. The new PostgreSQL regression test rejected a ballot from a different round's invitee, rejected removal of a voted invitation, and deleted one whole round with its scores while preserving the other round.

A separate transaction verified that deleting a ballot detached its push receipt, removing product consent erased the receipt and raw event while preserving queued external erasure, and removing diagnostics consent erased its batch.

The rebuilt V37 Helm installation ran both API pods behind HTTPS ingress and PgDog on the Mac. All 380 operations completed and all 60 new ballots reconciled. Vote, Activity and closed-result p95 were 38.8, 22.4 and 23.4 ms. Both pods denied revoked access with standby replay paused. They recovered authorized reads and writes within 1.99 seconds of the primary start command returning. The surviving pod published all eight interrupted uploads exactly once in 119 seconds. A final primary query found a matching invitation for every one of the 263 fixture ballots. [Image scan and digests](public-beta-security-review.md#v37-database-review-24-november-2026)

## Workstation chart rehearsal on the Mac

On a fresh Mac Compose project, the direct API completed the 30-second control with 60 reconciled ballots, 120 Activity reads, 200 result reads and one published photo with both signed variants. The signed Kratos/Mailpit smoke passed registration, sign-in, revocation, deletion and credential cache headers. The repository check passed all 81 API, 17 sender and 54 mobile tests and TypeScript. The disposable accounts were removed. Seed the daily stack for the USB session.

A disposable kind cluster on the Mac ran the candidate chart with a dedicated Kratos PostgreSQL database and the default single API pod. The mixed smoke completed 380 ballot, Activity and result operations and one signed two-variant photo upload. All 60 ballots reconciled, and the invited account retrieved the approved JPEG. With two pods, both denied revoked access during standby lag and stayed live while the primary was down. After the primary restarted, both served authorized reads and writes within 2.1 seconds. Eight jobs stalled on storage and then on moderation. The surviving pod published each exactly once after the leases expired.

The native placement ran Flyway as a Job and kept the API and sender Deployments at zero. Nginx routed requests to one MacBook Java 25 API, then two, with one native fixture sender. The one-API smoke and the two-API 15-second run at 5% each reconciled 60 ballots, published a signed upload and returned its bytes to the authorized viewer with zero failed or dropped operations. The local rehearsal used loopback forwards for private dependencies. The routed link, NetworkPolicy enforcement, model throughput and sustained capacity still need the physical workstation. [Workstation procedure](runbooks/workstation-benchmarks.md#native-macbook-java-first)

### Shared application chart 0.4.0

On the Mac, a fresh single-API install of the tuned chart completed 380 of 380 requests, reconciled all 60 ballots and reported LZ4 WAL compression and the selected shared-buffer budget on the primary and standby. The packaged workstation, two-replica, signed-device, RTX 3090 and production values rendered successfully. The smoke used the smaller Mac database and model resource settings.

A fresh device installation ran the native migration Job and real CPU model. The private bundle exported separate worker and presigner origins, the expected JVM memory budgets and the dev sender profile. Launcher checks with a stand-in Java process verified the per-API DNS override, the sender's normal DNS, and credential isolation. The synthetic load command refused the device database before seeding. Real Android tray arrival, iPhone Simulator interaction with the routed deployment and sustained workstation timings remain open.

The production values installed and upgraded in a disposable local cluster using synthetic site inputs and smaller CPU requests. Its six enabled Deployments became ready with the beta sender at zero. The public support page and JWKS returned HTTP 200. Registration, admin and metrics requests through the public listener returned 404. From the API pod, Java verified the private listener's TLS certificate and retrieved the same signing keys. The site database and external integrations still require qualification on their actual TLS, network, storage and backup configuration. [Chart settings and site inputs](runbooks/application-chart.md)

### Production credentials in chart 0.5.0

A disposable kind cluster on the Mac ran OpenBao 2.7.3 and External Secrets Operator 2.15.0 with synthetic credentials. Eight baseline Secrets synced over private TLS. The origin certificate and key matched their inputs, a source update reached the API Secret, and enabling the sender added its two targets. The controller could request a token for the chart’s reader account and was denied a token for the default account. It also adopted a previously unmanaged target in an upgrade rehearsal.

The rendered Flyway Job, using the local migration image and its synchronized credential, applied all 37 migrations to disposable PostgreSQL over verified TLS. A Raft snapshot restore recovered the pre-change value. The last synchronized Kubernetes Secret stayed available through a seal/unseal cycle. Both workstation placements produced identical manifests to chart 0.4.0. The target site still needs its own key-custody, off-host restore, rotation, network policy and paging rehearsal. [Production procedure](runbooks/production-secrets.md)

### OpenBao recovery in chart 0.5.1

A disposable kind cluster on the Mac ran the source and recovery members in separate namespaces with distinct volumes and initialization keys. The source upgraded from chart 0.5.0, kept its TLS Secret and data, and unsealed after pod replacement. An ordinary restore rejected the different keys. A forced restore followed by a recovery pod restart loaded the original two-of-three threshold. Two original shares unsealed the member, and External Secrets synced only the marker from the snapshot into the recovery namespace. The source had a newer marker at the time of the check.

The OpenBao service account could submit TokenReviews and was denied permission to patch pods. PgDog started from its single production Secret mount. Both workstation placements rendered identically to chart 0.5.0. The Hetzner backup and independently held keys still require the site rehearsal before admitting testers. [Production gate R8](../TODO.md#hetzner-production-gate)

## Physical Android and the workstation

1. Connect the USB device and record its serial, OS and installed build. The local release APK can use ADB reverse for API, Kratos and staged storage. Test camera and gallery interruption, denied permissions, cold and warm links, account switching, recovery offline, TalkBack and sending and voting across devices. Repeat the accessibility and Universal Link checks on a signed iPhone build.
2. Use the synthetic collector to check decline, grant, cross-device withdrawal, pseudonym rotation and erasure in both stores. Check callback deduplication and attribution for an owned invitation, denied access and a switched account. Diagnostics and crash consent are separate choices. Use fixture delivery for this synthetic analytics check. The invited beta uses its separate Firebase sender. [Measurement ADR](adr/todo/0006-beta-product-analytics.md)
3. Qualify Android FCM with an iPhone Simulator peer using the isolated device installation and one native sender. Keep the signed iPhone APNs gate separate. [Device setup](runbooks/workstation-benchmarks.md#physical-android-and-iphone-simulator)
4. Install the 5950X values on the target Linux workstation and record candidate digests, resource budgets, pool sizes and runner utilization. Measure one and then two native Java APIs on the MacBook with one sender and Linux infrastructure. Move the applications into K3s, measure one API pod, enable the second pod, repeat the same workload, then run the cross-pod faults. Compare fixture and real moderation, and collect the sender and Redis measurements. Record the slowest operations, dropped iterations and recovery under load. [Workstation ADR](adr/in-progress/0001-workstation-beta-and-performance-testing.md)
5. Before inviting anyone, qualify the separate live database, identities, media, SMTP, verified app links, incident contact and a matched restore from local backups. Move the encrypted backup set off-host when commissioning the cloud deployment. [Recovery inventory](runbooks/production-secrets.md#workstation-recovery-inventory-29-november-2026) Expose the public API and public identity endpoints over HTTPS and give the phone a valid HTTPS signed-upload origin. Verify the bucket denies unsigned writes, enforces expiration and expires staged objects. Keep admin ports, PostgreSQL, Redis, the worker, dashboards and moderation private.
6. Before the later public release, qualify the Hetzner deployment and cutover, the signed store artifacts and the sustained public-capacity workload. [Capacity qualification](adr/in-progress/0001-workstation-beta-and-performance-testing.md#public-beta-release-gate)

The simulator and emulator covered native host and voter flows, groups, templates, settings, relaunch, light/dark appearance and enlarged text. Device checks still include VoiceOver and TalkBack navigation, signed app associations, physical camera interruptions, receipt in a third-party sharing app, and timed cellular usability. Repeat private content expiry on the distributed builds for block, moderator removal and loss of the minimum voter count. The local test accounts and collector were separate from live beta data.
