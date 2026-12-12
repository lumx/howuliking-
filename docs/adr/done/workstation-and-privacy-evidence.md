# Workstation, privacy and capacity verification history

These dated results preserve the environment and workload used for each check. Each linked decision records its current implementation or qualification status.

## Fedora 45 post-reboot readiness · 30 November 2026

The read-only `scripts/workstation-check cluster` check passed on the existing beta namespace after restart. The tunnel and Helm revision 14 (chart 0.15.1) were running. All 18 Deployments were ready, OpenBao was ready, and all 11 ExternalSecrets reported Ready. The API and subscriptions-only notification service each had one ready replica, with external push off. Six dashboards, 50 Grafana panel queries and 27 live metric and endpoint checks passed.

With the workstation checker's user agent, the public profile returned 401 without sign-in, the signing keys returned 200, and the admission endpoint reported registration closed. A generic Python HTTP client received 403 on all three routes. The local Android practice API, identity service, mail inbox and photo storage each returned 200. This check used no tester login or media upload.

Both beta data mounts were present with about 92 GiB available on the SSD volume and 869 GiB on the HDD. The system reported one failed service, `nvidia-device-labels.service`. The RTX 3090 was visible, the user-level moderation observer was active and its local health probe returned 200. After reboot, one authenticated request to the local SingGuard 8B service used the application’s visual policy and a generated JPEG of an orange circle. It returned HTTP 200 and a completed Safe verdict in 0.30 seconds. Receipt of an alert by the operator remains open. Before external photo sharing, complete the persistent moderation owner check. Before expanding the cohort, restore the matched off-host backup and measure recovery. [Moderation sign-off](../../../TODO.md#private-beta-follow-ups) · [Recovery inventory](../../runbooks/production-secrets.md#workstation-recovery-inventory-29-november-2026)

The boot journal narrowed the NVIDIA fault to startup ordering. The labeling unit exited 7.39 seconds after boot. Fedora finished building and installing the NVIDIA kernel module at 49.79 seconds, and the driver loaded at 51.24 seconds. After startup, `matchpathcon -V` confirmed the expected SELinux contexts on both UVM device nodes. A separate unprivileged CUDA process initialized a context, filled 4 KiB of GPU memory and read back all bytes correctly. Qualify the labeling unit after `akmods.service` on a future kernel-update boot before closing this item.

## Disposable alert delivery and recovery inventory · 30 November 2026

An isolated Docker network ran the pinned Prometheus and Alertmanager images with a disposable Mailpit inbox and the repository’s local email receiver. A time-limited Prometheus rule fired and cleared. Mailpit received the firing email at 12:15:30 UTC and the resolved email at 12:16:30 UTC. The analytics, push, Redis and workstation rule suites also passed with the pinned `promtool`. The drill containers, volumes and network were removed. Receipt at a staffed destination remains open. [Local receiver](../../../config/observability/alertmanager-local.yaml) · [Invited-site alert routing](../../runbooks/workstation-observability.md#private-alert-inbox)

The local OpenBao snapshot still matched its checksum. A full site restore requires an independently retrievable set containing OpenBao, both databases and approved photos. A read-only check of the running API confirmed single-owner moderation mode with an empty owner allowlist. Assigning the owner and recording their first decision remain pending. [Recovery inventory](../../runbooks/production-secrets.md#workstation-recovery-inventory-29-november-2026) · [Owner setup](../../../apps/moderation/README.md#private-beta-owner)

## Pre-distribution beta verification · 29 November 2026

The Linux checks used the current working tree at `379a34f`, including its uncommitted changes. The persistent beta ran Helm release `app` at revision 14. Tests that write application data used disposable services.

| Area | Check and observed result |
| --- | --- |
| Application and API contract | `./scripts/dev check` passed with a Java 25 JDK. The build regenerated the Java and TypeScript contracts. All 126 backend tests, 20 notification-service tests and 106 mobile tests passed with zero skipped. Icon checks and mobile type-checking also passed. Backend coverage included signed-token validation, authorization, owner moderation, privacy retention, publication and voting against disposable infrastructure. |
| Notification delivery and Activity | The sender suite exercised competing claims, mixed provider outcomes, rotation, unavailable Redis, session-bound expiry and logical restore. The physical Android rehearsal established Activity, signed invite routing and ballot recovery. Earlier controlled Android sends established background and cold notification taps. The live worker ran in subscriptions-only mode with provider delivery disabled. The ten-minute keyguard case still needs its isolated push environment. [Handset evidence](../../archive/device-sessions.md#linux-usb-rehearsal--29-november-2026) |
| Checkout Helm chart | `scripts/workstation-bench lint` passed its render and invalid-configuration checks. Rendering the checkout chart with the installed release's values produced 110 resources including 18 Deployments. Six admission-helper regression tests passed. |
| Deployed Helm release and monitoring | `scripts/workstation-check cluster` passed for the existing beta namespace and tunnel. All 18 Deployments were ready, OpenBao was ready and all 11 ExternalSecrets were synchronized. Six dashboards, 50 panel queries and 27 live metric and endpoint checks passed. Prometheus 3.16.0 passed the analytics, push, Redis and workstation alert rule fixtures locally. |
| Public boundary | `scripts/workstation-check public --admission closed` passed with the checkout rehearsal APK certificate. Public signing keys and the Android association were available. The anonymous profile returned 401. Registration was closed, and both public hosts denied the identity administration route. |
| Security and recovery | The namespace had zero NodePort or LoadBalancer Services. The API, ingress, Kratos, notification worker, OpenBao, PgDog and Redis pod images matched their previously scanned configuration IDs. The November 28 scan recorded four High findings in Kratos and two in OpenBao. The deployed worker's policies selected ingress only and its container lacked an explicit privilege-escalation prohibition. Advisory remediation or risk acceptance, worker hardening, the owner's moderation sign-off and the matched off-host restore remain open. [Security findings](../../archive/public-beta-security-review.md#findings-to-carry-into-the-next-release) · [Recovery inventory](../../runbooks/production-secrets.md#workstation-recovery-inventory-29-november-2026) |

The follow-up qualified worker confinement on the disposable stack and recorded an exact-binary disposition for each of the six High package findings. [Worker acceptance](0005-push-notification-service.md#subscriptions-only-worker-hardening) · [Dependency review](../../archive/public-beta-security-review.md#candidate-worker-and-dependency-triage--29-november-2026)

The Linux application and deployment checks passed. ADR 0001 still needs the matched native Mac comparison, 0008 needs an unaided participant, 0003 needs privacy and signed crash-report evidence, and 0006 needs owner approval and live qualification before collection. ADR 0014 covers the deferred store release. [Decision index](../README.md)

## ADR 0001

[Decision record](../in-progress/0001-workstation-beta-and-performance-testing.md)

### Linux workstation measurements, 29 November 2026

The disposable `howuliking-bench` release used chart 0.14.1 revision 20, CPU OpenModerate in observation mode, one photo worker per API, one fixture sender, a streaming standby and telemetry. Both V49 API pods used image ID `sha256:a75d73fe871a78e660ac1d7043d9a239ea381b063a748291f097258d5c853184`. Each API had eight Hikari connections and a 768 MiB memory limit. PgDog shared eight primary connections with a three-second checkout timeout. Memory limits were 128 MiB for PgDog, 6 GiB for OpenModerate and 2 GiB for storage. CPU was uncapped for these services.

A non-root Linux runner limited to two CPUs used the disposable node’s network namespace to send TLS requests directly to its Nginx Service. Each trial added a fresh synthetic cohort to the existing database. Photos included the independently framed thumbnail.

At 100%, the generator offers 80 fresh votes/s, 160 Activity reads/s and 2,000 staggered closed-round viewers revalidating every 15 seconds. Votes, Activity reads and viewers all scale by the displayed percentage. Each level adds 12 private photo uploads per minute with a signed PUT for each image variant. Publication p95 runs from the last PUT to the observed successful publication. The CPU model records its observations asynchronously. The final column sums unexpected failures and invalid responses across all four streams, followed by dropped iterations. Raw machine-readable results remain in the workstation’s private `.data/adr-0001-20261129-paired/` directory.

| API pods | Load | Duration | Reconciled ballots | Activity reads | Closed reads | Photos | Vote p95 | Activity p95 | Publication p95 | Errors / drops |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 25% | 5 min | 6,000 | 12,000 | 10,000 | 60 | 7.3 ms | 3.6 ms | 1,005 ms | 0 / 0 |
| 2 | 25% | 5 min | 6,000 | 12,000 | 10,000 | 60 | 8.0 ms | 4.1 ms | 505 ms | 0 / 0 |
| 1 | 50% | 5 min | 12,000 | 24,000 | 20,000 | 60 | 7.0 ms | 3.1 ms | 504 ms | 0 / 0 |
| 2 | 50% | 5 min | 12,000 | 24,000 | 20,000 | 60 | 6.6 ms | 3.1 ms | 504 ms | 0 / 0 |
| 1 | 75% | 5 min | 18,000 | 36,000 | 30,000 | 60 | 7.0 ms | 3.2 ms | 3,509 ms | 0 / 0 |
| 2 | 75% | 5 min | 18,000 | 36,000 | 30,000 | 60 | 6.0 ms | 2.6 ms | 503 ms | 0 / 0 |
| 1 | 100% | 5 min | 24,000 | 48,000 | 40,000 | 60 | 6.8 ms | 2.9 ms | 1,506 ms | 0 / 0 |
| 2 | 100% | 5 min | 24,000 | 48,000 | 40,000 | 60 | 6.3 ms | 2.7 ms | 505 ms | 0 / 0 |

The single-pod 25% sample overlapped a targeted Java build and a point-in-time primary sample found zero idle transactions and zero lock waits. The two-pod 25% sample overlapped startup of a separate resource-limited synthetic Umami cluster. A separate repository search used roughly 12 of the host’s 32 hardware threads during part of the single-pod 25% sample, the two-pod 25% sample, the single-pod 50–100% samples and the first two minutes of the two-pod 50% sample. It stopped before the higher two-pod steps. At 15-second Prometheus scrape intervals, the maximum observed Hikari and PgDog waiter counts were zero across all eight five-minute trials. The one-minute primary samples during the 50–100% trials showed zero idle-in-transaction app sessions and zero lock waiters. The 100% rate is the highest tested step, and these fresh seeds accumulated in the same database.

#### Thirty minutes with eight stalled uploads

The same API image ran with four photo workers per pod, the private fault fixture, normal outbound timeouts and eight accepted photo jobs held at moderation. The separate load generator ran the standard 100% ballot, Activity and closed-result streams for 1,800 seconds. Every scheduled request completed and all 144,000 ballots reconciled, with zero unexpected failures, invalid responses or dropped iterations.

| Operation | Completed | Achieved rate | p95 | p99 |
| --- | ---: | ---: | ---: | ---: |
| Fresh ballots | 144,000 | 80/s | 5.4 ms | 7.3 ms |
| Activity reads | 288,000 | 160/s | 3.0 ms | 4.6 ms |
| Closed-round reads | 240,000 | 2,000 viewers polling every 15 s | 2.8 ms | 4.4 ms |

All 120 hold checks found the same eight uploads unpublished. Active moderation calls ranged from zero to eight as the normal application timeouts and retries cycled. Prometheus observed zero Hikari and PgDog waiters at its scrape instants. Across 112 additional transaction samples, the oldest sampled idle transaction was 3 ms and no session had been idle in a transaction for one second. Peak sampled API memory was 430 and 414 MiB. The load generator peaked at 14.45% of one core and 101.5 MiB in its 27 samples.

With standby replay paused, both APIs denied the blocked viewer’s conditional results and removed the private Activity while the standby still held the old state. Both APIs became unready in 3.401 s when the primary stopped and stayed live. After the primary start command returned, each served an authorized read and accepted a fresh vote in 2.466 s and 2.482 s respectively. Cross-pod replays preserved the receipts and the stored count was two.

The fixture first stalled eight staged reads, then eight moderation calls. With one API taken down, the peer drained the jobs in 118.508 s after release, including expiry of the two-minute leases. Each Send produced one round, one recipient and one invite Activity item with a readable approved photo. The original single-pod CPU model configuration was restored at Helm revision 22 with the same primary, standby and storage volumes. [Repeatable command](../in-progress/0001-workstation-beta-and-performance-testing.md#public-beta-release-gate)

#### API version rollout and rollback

The disposable cluster retained two different API builds for Flyway schema 49, `owner-json-v49` and `owner-observe-v49`. Both served an existing signed ballot and recipient-authorized photo. With two pods ready, the trial upgraded A and then B, then rolled back B and then A. Through the shared HTTPS ingress, a signed client replayed the original ballot and checked the detail and independently framed thumbnail bytes. Fresh writes ran during each replacement and both named pods checked the saved data and denied an unrelated viewer afterward.

| Synthetic chart behavior | Monitored traffic | Successful signed requests | HTTP 502s | Reconciled ballots |
| --- | ---: | ---: | ---: | ---: |
| Original termination and upstream connection settings | 49 s | 316/322 | 6 | 9 |
| Eight-second pre-stop wait and three-second upstream connection lifetimes | 82 s | 532/532 | 0 | 17 |

On the original chart, B’s upgrade and A’s rollback each interrupted one ballot replay and both photo reads. The original receipt and media stayed intact. The chart now gives Kubernetes eight seconds to withdraw a terminating endpoint before sending TERM, followed by the existing 30-second application shutdown budget. Both Nginx profiles close an idle upstream connection after three seconds and retire a reused connection after a request once its age reaches three seconds. Proxy retries remain disabled.

The repeat used the **same original receipt and photo**. It completed 176 pooled checks of each of the receipt, photo detail and thumbnail, plus four fresh pooled votes during replacement. Four further fresh votes on newly ready pods brought the original nine stored ballots to 17. Both pod routes denied the unrelated account access to the photo after every stage. All 98 sampled Service endpoint counts included at least one ready, non-terminating API. After the test, the original chart, single API and images were restored at Helm revision 24, and the original signed receipt and photo were verified again. The 30-minute capacity figures above were measured before the drain change. The redacted comparison files are `version-rollout.json` and `version-rollout-drain.json`. [Chart drain settings](../../runbooks/application-chart.md#workstation-sizing) · [Rollout procedure](../../runbooks/workstation-benchmarks.md#kubernetes-rollout-and-scaling-experiments)

### Evidence on the Ryzen workstation, 28 November 2026

| Check | Observed result |
| --- | --- |
| Private K3s backend | On the Ryzen 5950X, one API pod ran with a PostgreSQL primary and streaming standby at Flyway V42. Chart 0.5.2 passed the Helm render checks. Redis and SeaweedFS now pin multi-platform manifests for AMD64 and ARM64. The 30-second `scripts/workstation-bench smoke --uploads-per-minute=2` run completed 380 API operations, reconciled 60 ballots and published one signed fixture photo that a recipient could read. There were zero failed or dropped operations. |
| Public HTTPS and identity | The existing named tunnel connected to the separate rehearsal Nginx with origin certificate validation. The public and direct-origin checks agreed on the support page, public JWKS, anonymous denials and 404s for registration, Kratos admin and Actuator. An admitted identity completed email-code sign-in through Cloudflare, exchanged the session for a JWT, wrote and read its profile and signed out. The API rejected an opaque session token. Mailpit received the codes privately. |
| Android client | The signed `com.howuliking.app.dev` APK bundled both public origins and native libraries for ARM64 and x86-64. On the Android 17 emulator, App Links verified, code sign-in and profile setup succeeded, the private activity and notification feeds loaded, and a cold process restart recovered the same account. The device used normal HTTPS with no ADB reverse. APK SHA-256 was `3d69ca70a32a4222aec1977f35ff70edd27394c86a2226f71ed752f0dcf2c24d`. |
| Persistent beta secrets | The dedicated K3s v1.37.2+k3s1 cluster has a loopback Kubernetes API, encrypted Kubernetes Secrets and host-backed storage. OpenBao 2.7.3 is initialized and unsealed with retained Raft and audit volumes. Namespace-scoped ESO 2.15.0 synchronized all eight credential bundles over verified TLS. Each Kubernetes Secret matched its OpenBao record. |
| Android against the persistent backend | The named Cloudflare Tunnel now serves the production Helm release on the workstation. The same signed APK completed email-code sign-in and profile setup through the two public HTTPS hosts on the Android emulator, with no ADB reverse. A cold restart recovered the profile. Android verified the API domain for App Links. The app deleted the synthetic account with a fresh code and the private Kratos admin API confirmed its removal. |

The first public rehearsal used a temporary connector and sign-in namespace, both removed afterward. The persistent site's connector now routes the same API and auth hostnames to its restricted Nginx origin on port 8443. The public support page and JWKS returned 200, an anonymous profile request returned 401, and registration, Kratos admin and Actuator returned 404. The private benchmark stack remains separate. Its photo and ballot evidence came from SeaweedFS and fixture moderation.

**Persistent backend.** The first backend rollout used Helm release `app` revision 2 and chart 0.5.3 in `k3d-howuliking-beta`. The API, Nginx, Kratos, PgDog and Redis are ready. Flyway applied V42 over hostname-verified TLS to the private PostgreSQL primary on a retained 16 Gi volume. PgDog accepted the runtime role over verified TLS and rejected a mismatched hostname. The role can read and write application records and has no schema creation or migration-ledger update rights. The origin accepted the connector’s assigned source IP and denied an unrelated bridge peer. The kubeconfig and `backend-site-values.yaml` overlay are in `~/.local/share/howuliking-beta/kubernetes/`. [Per-service input contract](../../runbooks/application-chart.md#production-site-inputs)

**Workstation recovery.** At the sole operator’s request, all three Shamir shares are in separate owner-only files outside Git, pending handoff to independent custodians. Two shares unlocked the store. After an OpenBao restart, the operator must supply any two shares again. A scoped operator login was verified and the initial root token revoked. A checksummed Raft snapshot is on this host. Independent custody and a verified off-host restore remain open. [Production recovery procedure](../../runbooks/production-secrets.md)

Revision 5 subsequently commissioned retained media and observability storage. At revision 8 a signed public staging PUT could be read back byte-for-byte through the private store, and public reads and unsigned writes were denied. The persistent site used Mailpit for the signed-emulator rehearsal. [Workstation moderation and upload evidence](workstation-release-evidence.md#fedora-workstation-evidence-28-november-2026)

### Mac development evidence, 23 November 2026

A signed local API client submitted 33 distinct friend requests for one account with 25 registered fixture installations. One packaged sender, Redis, PgDog and a disposable PostgreSQL primary drained all 825 dispatches. The first 25-device batch took 45.7 ms of sender processing. Nearest-rank P96 across the next 32 full batches was 27.7 ms. In a separate cold-start smoke test, two sender containers started with a pending 25-device batch. One claimed all 25 and recorded 579 ms of local processing. With Redis stopped, the signed API accepted three further friend requests in a fresh environment and the worker recovered all six expected fixture deliveries for two installations. These samples exercise the service boundary and distinguish a cold process with backlog from warm handling. The mixed-load workstation run above supplies the capacity result.

A separate packaged-worker crash drill held the acknowledgement delete after the fixture accepted all 25 messages, killed the sender and terminated its blocked database session. After forcing the lease due on the disposable primary, a replacement sent the same 25 dispatch IDs and drained the queue. The single cold recovery batch recorded 212.5 ms of local processing and 755.0 ms in the provider call with a configured 750 ms delay and fixture tracing enabled. This exercises the two timers and the replay window. On 29 November the repeated Linux fixture runs passed the 500 ms P96 target. [Sender measurements](../../archive/workstation-performance.md#linux-sender-measurements-29-november-2026)

## ADR 0003

[Decision record](../todo/0003-privacy-and-gdpr.md)

### Local evidence on 2026-11-21

- Spring generated new request and trace IDs on rejected requests carrying an untrusted trace header. Across 64 synthetic unauthorized requests, the trace, request and attempt IDs matched in Loki and Tempo. Alloy kept 8 of 100 healthy requests with 10% sampling configured. An injected error trace was retained and its private URL attribute was stripped. Prometheus scraped Spring, PostgreSQL, PgDog, node exporter and Alloy. Grafana loaded both dashboards. A synthetic alert reached Mailpit.
- Tested all 20 panels across both Grafana dashboards in the built-in browser using the provisioned dashboard files and local data sources. Signed synthetic traffic exercised photo publication, voting, Activity and friend-link acceptance. The diagnostics API accepted samples that plotted two HTTP 200 uploads, one HTTP 503 upload and one timeout. Grafana hit its 320 MiB container limit while loading the panels. With the revised split, browser testing peaked at about 375 MiB for Grafana and 63 MiB for Prometheus. Direct PUT charts now place each 15-minute aggregate at its first observed report within the selected range. The same three-minute view reproduced the original missing points and rendered both corrected plots.
- `./scripts/dev check` passed 53 backend tests, 19 mobile tests, OpenAPI generation and TypeScript checking. It exercised the metrics token, diagnostics body limit, deduplication and withdrawal, and verified that the private moderation endpoint receives the current W3C `traceparent`. Hosted `dev` and `prod` started on the Mac with fixture settings and disposable PostgreSQL. Both returned readiness, emitted structured request, trace and span IDs, and appeared up simultaneously in Prometheus. The Grafana SQL role could read the diagnostics view and was denied access to account and raw diagnostics tables. Expo resolved all three app profiles and excluded the crash smoke controls from `prod`.
- The Spring integration suite exercised eight concurrent stalled photo workers and verified diagnostics opt-in, batch deduplication and withdrawal deletion. A mobile test withdrew consent with an offline batch queued and verified that the previous account's late completion was discarded. The PostgreSQL and S3Mock caps were applied to the running local containers. At idle, PostgreSQL used about 61 MB, S3Mock 212 MB, Prometheus and Grafana 405 MB combined, and GlitchTip 250 MB. The 6 GiB setting was checked as a dry run and remains to be measured under ADR 0001. The running Mac VM was left at its original size while other development services were active.
- The Apple Silicon launcher uses the AMD64 GlitchTip 7.0.0 image with its bundled Uvicorn server. The image's normal Granian server fails under emulation. The same GlitchTip ASGI app, database queue and worker accepted a synthetic Sentry envelope, grouped it as an issue and stored the event. The Compose service confirmed a 14-day event retention window. Native x86 environments use the image's standard all-in-one startup.
- Both local `Release` builds used `com.howuliking.app.local@0.1.0+1` with Spring unavailable. The iPhone Simulator sent uncaught JavaScript event `655a090a-bc6c-4c9c-9ebf-b8a0fc84785e`. Android sent JavaScript event `32299e09-fe2f-45c9-a5f3-5ab37c2312ad` after a crash with delivery blocked and a relaunch with delivery restored. The Hermes maps resolved both to `setTimeout$argument_0` in `crash-reporting.ts:125`.
- Xcode generated the simulator dSYM before the upload phase. GlitchTip accepted the ARM64 companion `f67672ba-732c-3992-8bc9-816f30c811ab`, which matched the installed binary. The simulator's native event `dc99ff4d-4464-49d1-8d08-77f5b0219464` resolved to `+[SentrySDKInternal crash]` and the `AppDelegate.swift` entry frame. The SDK crash frame had line 0. Exact iOS native source-line verification remains a signed release check. A subsequent crash-disabled prebuild removed the fixture DSN and dSYM dependency from the generated project.
- The iPhone Simulator queued a native `SIGABRT` while GlitchTip was paused and delivered event `5c7d2f77-441e-4def-b88a-21f3adad885a` on relaunch after service recovery. A separate XCTest observed a queued native envelope, withdrew consent in Settings, verified the SDK cache was removed, then relaunched with connectivity restored. The native event count stayed at five. On the Android emulator, withdrawing consent after an offline JavaScript crash left the JavaScript event count unchanged after connectivity and relaunch.
- Android uploaded its R8 mapping and native debug artifacts. With the larger GlitchTip build budget, native event `36dea25c-8d42-4f34-aae0-6ba4a8c9545f` resolved to `RNSentryModule.java:47` and `RNSentryModuleImpl.java:258`. The signed builds still require their own upload, symbolication and withdrawal checks.

## ADR 0004

[Decision record](0004-closed-round-privacy-and-beta-capacity.md)

### Local verification on 2026-11-22

The [configuration reference](../../configuration.md#how-to-read-the-beta-numbers) identifies the measurement window for recovery, request latency and usability. The [load profiles](../../../config/benchmarks/adr-0004.json) supply the smoke and full traffic settings to the benchmark runner.

The working tree based on `dfe6124` passed `./scripts/dev check` on an Apple M3 Pro Mac with 36 GiB RAM. The 63 backend and 35 mobile tests include a 10,000-friend directory, tied cursor keys, both directions of pending friend requests, blocked-account paging, a group edit with an unloaded member, a membership replacement during a queued upload, private template search, notification 101, moderator report 101, direct and queued over-limit sends, and receipt replay. A mobile timer test allowed five more seconds after a response took 25 seconds to arrive. Scrolling through ten feed pages required two revalidation requests when the tenth page alone was visible.

Signed fixture sessions on the iPhone Simulator and Android Emulator found a friend outside the initial page. Both platforms cleared an open photo during an API outage, stayed clear on resume and restored results after reconnection. A drop from three ballots to two hid the averages and preserved the viewer’s scores. Blocking the viewer and moderator removal each cleared the open photo and round details. The moderation case used a recipient who missed voting. The closure review also exercised empty friend search and editing a group in signed iPhone and Android release builds. Both saved the new member and preserved the member outside the loaded page. In light appearance, both devices hid a visible notification during a 31-second API stall and displayed it again after a successful refresh.

Two local API instances connected directly to one disposable primary. Concurrent sends for the final slot returned 200 and 422, left 100 active recipients and one receipt, and replayed on the other instance. Racing a block against a send left the blocked viewer with no invitation, visible Activity or round access. Both readiness probes returned 503 when the test database refused connections. Both instances passed readiness, an authorized read and a fresh vote within 0.33 seconds of restoring connections.

A separate local fault exercise used Nginx, two API instances, PgDog and a PostgreSQL 17 streaming standby. With replay paused, a block existed on the primary while the standby still had zero blocks. Both instances returned 404 to the viewer’s old conditional results request and removed the private Activity and friend rows. Stopping the primary made both readiness probes return 503. Both instances served an authorized read and accepted a fresh vote within 0.36 seconds after primary restart. Cross-instance retries returned the original submission timestamps and the host count was two.

Two 30-second loopback smoke runs used 100 visible closed-round viewers and a fresh fixture for each topology. Both completed every scheduled request and reconciled all 60 new ballots. Each closed-result stream returned 100 full responses with ETags and 100 conditional responses. Reusing a spent fixture failed before measurement. These runs used idle upload queues and local service logging.

| Topology | Operation | Requests | p50 | p95 | p99 |
| --- | --- | ---: | ---: | ---: | ---: |
| One API, direct primary | Fresh ballot | 60 | 18.7 ms | 28.7 ms | 76.9 ms |
| One API, direct primary | Notifications | 120 | 11.4 ms | 20.3 ms | 25.2 ms |
| One API, direct primary | Closed results | 200 | 14.1 ms | 24.0 ms | 24.6 ms |
| Nginx, two APIs, PgDog, primary and standby | Fresh ballot | 60 | 25.5 ms | 36.6 ms | 54.1 ms |
| Nginx, two APIs, PgDog, primary and standby | Notifications | 120 | 13.6 ms | 22.6 ms | 28.1 ms |
| Nginx, two APIs, PgDog, primary and standby | Closed results | 200 | 16.3 ms | 27.7 ms | 31.2 ms |

### Repeatable fault verification on 2026-11-23

The former benchmark Compose project and fault runner passed on the Mac using the working tree based on `dfe6124`. The Linux containers ran in the four-vCPU, 4 GiB Podman VM. Both JDK 25 APIs used the `dev` profile, a 224 MiB Java heap limit, two visible JVM processors and four photo workers each. The bounded check used a signed synthetic issuer, private HTTPS, a real streaming standby, authenticated SeaweedFS storage and a controllable moderation fixture. Run `fault-3ad38f16-9033-44cb-8227-e71fe1e7d82c` sampled both Spring metrics endpoints with the collectors off. In a separate startup check, all six Prometheus targets were healthy, including both APIs, and Grafana reported a healthy database. The real CPU moderation container separately loaded its model and screened a synthetic JPEG.

| Fault | Observed result in the final run |
| --- | --- |
| Standby replay paused during a block | The block existed only on the primary. Both APIs changed the same conditional results request from 304 to 404 and removed the previously visible Activity. The standby received the block after replay resumed. |
| Primary stopped and restarted | Both readiness probes returned 503. From the return of the primary start command, API A was ready, served an authorized read and accepted a fresh vote in **500 ms**. API B did so in **461 ms**. The stop request through both unready observations took 12.459 s and the start command took 435 ms. Cross-instance replays preserved scores and original submission times, with two stored ballots. |
| Eight staged object reads stalled, then eight moderation calls stalled | In each window both Hikari pools reported zero checked-out connections, PostgreSQL had zero idle-in-transaction app sessions, and a fresh vote and authorized Activity read succeeded. Unsigned writes to the fixture bucket were denied and signed PUTs succeeded. |
| One API killed with four photo claims outstanding | The peer accepted retries and published all eight jobs exactly once. The queue drained **117.048 s** after release of the moderation stall, including expiry of the two-minute photo leases. Every Send had one round, one recipient invitation, one notification and a readable approved photo. The stopped instance then returned to readiness. |

The 60-second gate applies to service recovery after the primary returns. Upload-job recovery uses its own two-minute lease. The [workstation procedure](../../runbooks/workstation-benchmarks.md#start-the-stack-and-verify-recovery) reproduces the fault check without generating sustained traffic.

## ADR 0006 workstation analytics, 29 November 2026

A disposable workstation cluster ran the pinned Helm chart 2.4.7 with the repository’s Umami 3.5.0-r1 and PostgreSQL 17-r2 images. One synthetic event appeared in the dashboard metrics API. After PostgreSQL pod replacement, the same volume, website and dashboard count were available again in 22 seconds. A fresh database restored with `scripts/analytics/backup umami` and `pg_restore` held the website and zero raw events or sessions. The source retained its event. Running the repository’s expiry SQL kept the fresh and 89-day events and removed the 91-day event. [Workstation values](../../../config/benchmarks/workstation/umami-values.yaml) · [Archive exclusions](../../../scripts/analytics/backup) · [Expiry SQL](../../../config/umami/expire-events.sql)

The standalone collector accepted and stored all 120 synthetic events at four per second over 30.1 seconds. Collector HTTP P95 was 18.0 ms. Five-second samples from Kubernetes Metrics Server peaked at 31.8 millicores and 161.8 MiB for Umami, and 17.1 millicores and 55.4 MiB for PostgreSQL. These requests went directly to the collector.

### Signed application workload, 29 November 2026

A separate synthetic API used the workstation candidate image, its own PgDog and application PostgreSQL, and a dedicated Helm Umami database. The signed workload used 100 fixture viewers and the same warmed API for two 30-second windows. Each window verified 60 committed ballots, 120 Activity reads and 200 closed-result reads with no failures or dropped requests. The exporter was enabled in both windows and reconciled every five seconds for this exercise. [Workload runner](../../../scripts/beta-capacity.mjs) · [Fixture settings](../../../config/benchmarks/adr-0004.json) · [Exporter](../../../backend/src/main/java/app/howuliking/ProductAnalyticsExport.java)

| Measurement | No accounts opted in | 60 accounts opted in |
| --- | ---: | ---: |
| Ballot / Activity / closed-result P95 | 11.5 / 6.5 / 6.3 ms | 9.5 / 5.4 / 5.6 ms |
| Umami highest sampled CPU / memory | 15.2 millicores / 141.5 MiB | 1.0 millicore / 141.3 MiB |
| Umami PostgreSQL highest sampled CPU / memory | 16.1 millicores / 38.9 MiB | 14.6 millicores / 38.4 MiB |

The no-grant window produced zero eligible events. In the second window, 60 accounts granted consent through the API, then each sent one app-active event and cast one ballot. The dashboard counted 60 of each. All 120 event IDs, audience IDs and names matched the application projection. After 30 accounts withdrew, both stores retained exactly the other 30 accounts’ events. After the remaining withdrawals, the application had zero eligible events, and Umami had zero events and sessions. The dashboard confirmed erasure after 4.5 seconds. The paired windows establish correctness and provide a short latency comparison. The sustained release workload is tracked in ADR 0001. [Signed consent API](../../../backend/src/main/java/app/howuliking/ProductAnalyticsController.java) · [Workstation capacity](../in-progress/0001-workstation-beta-and-performance-testing.md#umami-helm-qualification)
