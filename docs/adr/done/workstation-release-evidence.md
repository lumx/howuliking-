# Workstation release and moderation evidence

These dated records cover the Mac, the disposable workstation benchmark, and the persistent private installation. Each environment has its own credentials, workloads, and acceptance criteria. The sections below identify where each check ran. Current release work belongs to [commissioning](0013-workstation-acceptance-and-store-review.md), [store promotion](../todo/0014-promote-the-running-workstation.md) and [moderation](0015-private-beta-moderation.md). The [Mac preparation record](0012-workstation-invited-release.md) contains the original bundle and APK checks.

## Dashboard route recovery on 12 December 2026

Invited beta Helm revision 58 omitted the dashboard Access values. Nginx returned 404 for the Grafana hostname while Grafana was healthy and signed-out traffic still reached Cloudflare Access. Revision 59 restored the Grafana, Alertmanager and GlitchTip virtual hosts using the saved site values on chart 0.16.4 with the same image pins. The origin returned 403 for all three hosts without an Access assertion, and Grafana returned 401 for an invalid assertion. Signed-out requests to all three dashboard hostnames reached Cloudflare Access.

Grafana could reach the private Loki, Tempo and Prometheus readiness endpoints. Umami uses a separate Compose proxy. Its private heartbeat returned 200, the Cloudflare hostname redirected to Access, and the proxy denied unsigned requests. API and identity discovery responded successfully, and signed-out moderation redirected to Access. The owner browser session remains to be verified. [Access verification](../../runbooks/workstation-observability.md#cloudflare-access)

## Photo storage cleanup on 10 December 2026

The invited beta deployed `b10a623` in Helm revision 56 with Flyway V76. Revision 57 retained the scanned images. The encrypted pre-migration archive passed checksum and decryption checks and contained 604 entries. The API runtime role had SELECT and UPDATE on the sweep cursor. A live Prometheus scrape recorded successful approved-object listings, and admission checks passed on both ready API pods in revision 57. Public registration remained closed.

Before adding synthetic probes, the inventory matched all 22 photo objects and both export archives to database records. Both buckets reported unversioned storage. The enabled lifecycle rules covered photos under `staging/` after two days and the dedicated export bucket after seven days. The workstation recorded a successful initial read of one synthetic object in each bucket and scheduled twice-daily expiry observations through 21 December. The initial reads establish the baseline for the later expiry checks.

## Report confirmation and multi-replica checks on 10 December 2026

Revision 51 deployed the API built from `5aa7a37`. Its manifest digest is `sha256:e11605e7db47668829500da3078b0f1cb77ab0f55d2b775c0419a2256d9a58f7`. The Helm preflight compared 120 resources. Only the API Deployment image changed. The chart remained at 0.15.10 and the database at V73, so revision 50 remains compatible. The backup checksum, decryption and 552-entry archive inventory passed. Trivy 0.76.2 found zero high or critical vulnerabilities in the candidate using the 9 December database.

All three ready API pods matched the scanned artifact. Each pod exposed all four admission gauges. The cluster passed 28 endpoint and metric checks and 60 queries across seven dashboards. Closed registration, restricted routes and the console sign-in boundary also passed. [Admission verification](../../runbooks/workstation-production-tuning.md#api-burst-admission)

A missing removal confirmation returned HTTP 400 with the authorized case, correction message and decision form. The report remained open until the reviewer submitted the confirmed action. The PostgreSQL-backed backend suite passed 204 API and 43 sender tests. A disposable Firefox rehearsal passed report dismissal, rules activation, erasure lookup, access-case fulfillment and export revocation.

Android 0.1.25, build 27, uses the verified inputs from `40b79bb`. The signed APK SHA-256 is `eb2505a8d11d1664fba343e8e159d850edc0d9138dd0396e1a674e77827d03f3`. Both pnpm audits reported zero findings. The real SVG renderer parsed all 16 bundled illustrations, applied stylesheet selectors and produced a production Metro bundle. Mobile verification passed 58 Node and 271 Jest tests.

On the dedicated Android emulator, the signed APK upgraded build 26 in place and preserved the first-install time and account session. The rendered profile illustration matched the previous build pixel for pixel. Private vote history opened, a ready export refreshed after cold launch, and the export screen retained its state after backgrounding. [Android handoff procedure](../../runbooks/android-push-release-check.md#share-the-verified-android-apk)

## Moderation and GDPR console rollout on 10 December 2026

Helm revision 50 deployed the API from local main commit `0a08fb2` to the persistent invited beta. The API manifest digest is `sha256:19750b320237f4632b1a6d9c6806ed5875fcd79de6cc8612c9a45f1b731dfec1`. Comparison of all 120 rendered resources against revision 49 identified one change, the image on Deployment/api. The release used the installed chart 0.15.10 and Flyway V73. Revision 49 is compatible with this schema.

The encrypted backup passed its checksum, decryption and 552-entry archive inventory check. Trivy 0.76.2 reported zero HIGH or CRITICAL findings in the candidate with the vulnerability database dated 9 December 2026. All three live API pods ran the verified artifact. The cluster checks passed for the sender, both privacy workers, seven dashboards, 60 panel queries and 28 metric and endpoint checks.

Anonymous browser requests to the review queue, rules and GDPR pages redirected to Cloudflare Access. The public API denied access to the private moderation queue. Admission checks passed. Authenticated decisions, rule edits, verification-error recovery, export revocation and support-case closure were exercised in local Firefox with synthetic data. Live verification covered artifact identity, readiness and the sign-in boundary.

## Invited beta on 10 December 2026

The release reconciled the deployed automatic-export API with signed Android build 25. An encrypted primary backup passed decryption and inventory checks before Flyway applied V73. Helm revision 48 deployed the API and updated the worker alert. V73 preserved the API and sender roles’ access to the Activity view. An export-ready notification now follows the owner’s current export availability.

**Runtime deployment.** Revision 49 uses chart 0.15.10 and the service images built from `deb2382`. Of 120 rendered resources, only the four runtime Deployments changed. The migration hook also received its new image pin. Both privacy workers use the same artifact. The running image indexes resolved to the scanned manifest digests for all six application pods and both privacy init containers. An initial scan found four Ubuntu binary packages affected by the same glibc advisory. After updating to `2.43-2ubuntu2.8`, Trivy 0.76.2 found zero HIGH or CRITICAL vulnerabilities in the four final OCI artifacts using its 9 December database. The API and migration JARs were byte-identical across revisions 48 and 49. The separately rebuilt local S3Mock listed its test bucket.

| Artifact | Deployed or pinned SHA-256 manifest digest |
| --- | --- |
| API | `62ffb045b7a1011619530f31159280970b8d7ec6482c52f1de7c06716068279d` |
| Migration runner | `cfa8ab4cc73ec9c9c97b5390f4b1841dd3887dc86758e675822a3b31bef66a71` |
| Notification sender | `297b02865faa69ef6eebe8efb8cd8716e642cd266e90910542d3aeec682402bf` |
| Privacy maintenance and archive workers | `cc75ef10d30078b29feba436f3e251134d07873233bc3444f7d316427fddebe2` |

The beta passed checks for three API replicas, both privacy workers, the Firebase sender, 28 metric and endpoint checks, seven dashboards and 60 panel queries. Public registration stayed closed. The mobile API denied private moderation access and the moderation hostname redirected an unauthenticated visit to the site's Cloudflare Access tenant. Revision 48 is the preceding image set on the same V73 schema. [Deployment procedure](../../runbooks/README.md#existing-persistent-k3d-beta)

**Moderation review.** In Firefox 161, a synthetic owner used the real HTML forms against the candidate Spring service and disposable PostgreSQL. The owner resolved a tester report, previewed and activated a text rule, looked up an erasure, recorded verification, extension and closure on an access request, and revoked a ready export through the unexpected-export workflow. Database assertions checked the moderation decision, active revision and support outcomes. The session used a local signed owner assertion and HTTPS. The live site check covered the unauthenticated Cloudflare boundary. The reports desk requests a standard sign-in email. Its invited-beta configuration can open at AAL1, while the GDPR browser console authenticates through Cloudflare Access. All eight desktop moderation tests passed. [Console rules and operation](../../../apps/moderation/README.md)

**Mobile dependencies.** The configured registry reported six high, six moderate and two low findings in the original audit. Candidate `113b23b` passed a frozen install. Both the full and production pnpm audits reported zero advisories. Updating the Jest dependency `test-exclude` preserved its file-matching API while moving coverage collection to a patched glob. A focused Jest coverage run and direct Babel instrumentation exercised this path. [Mobile build skill](../../../.agents/skills/mobile-build/SKILL.md)

**Android flow.** On Android API 37, the first Local rehearsal and a second release-mode build from the final `113b23b` dependency lock used disposable accounts and real Kratos, Mailpit, PostgreSQL and object storage. Email-code sign-in returned to the original invitation. A ballot including zero survived relaunch. The app posted a notification registration after Android permission was granted. A friend request was sent and cancelled. A dedicated GDPR code led to archive generation, delivery of the ready link and a complete transfer into Android's share sheet. A second account could access neither the private round nor the first account's archive. Push registration used the fixture provider. [Mobile verification](../../runbooks/android-push-release-check.md)

**Signed Android upgrade.** The invited-beta artifact is `com.howuliking.app.dev`, version 0.1.24, build 26. APK SHA-256 is `f83eb651d033a46aadcbf736d3c02eb6cf88d55513e400bf5dc1b9c564bfdbc4`. Its signing certificate matched build 25. On the selected emulator, an in-place install preserved first-install time and account access. The installed APK matched the signed file byte for byte. Two cold launches opened the same account’s ready export on the live beta, a manual status refresh succeeded, and the normal launcher opened Profile and private vote history. The status action and its confirmation were reachable at 135% text size in dark mode. The tests used the emulator throughout. [Android handoff](../../runbooks/android-push-release-check.md#share-the-verified-android-apk)

The verification suite passed 204 API tests, 43 notification-service tests, 58 Node tests, 271 Jest tests, mobile type-checking and lint. Release checks validated the chart, origin routes, alert rules and documentation links across 65 guides. All three Android package verifier tests ran with the SDK installed.

**Signed account erasure.** The corrected CLI smoke from `6e149f2` exited successfully after 1,212.9 seconds. It exercised signed image access, upload and publication retries, email changes and session revocation. The API denied the deleted uploader immediately. The voter deletion returned 204 while its sign-in was fresh. After the signed upload expired and staging cleanup ran, the uploader’s Kratos identity returned 404 and the session returned 401. The issuance responses passed their cache-control checks. PostgreSQL recorded both erasure jobs complete and the final provider inventory contained zero identities from that run. The disposable stack was removed. [Signed local smoke](../../development.md#signed-local-smoke)

## GDPR backend on 9 December 2026

The persistent beta runs the API from `07ebc75` with image digest `sha256:84573fb734a563424870729de2c88f78808e5e960ceeb82f4da2263995ab5e7f`. An encrypted primary backup passed the checksum and archive inventory checks before Flyway applied V63–V66. PostgreSQL verified API grants on all four privacy tables. A scoped workload update applied the API image and origin changes on top of Helm revision 42. The next Helm release needs to carry the GDPR image, landing-page routes and private storage and identity proxy rules. The previous API digest is `sha256:4e6926c36a8afc2cefc29213c0415ab066f5ae02a68c253635acb61b866d1a54` and is compatible with the forward migrations.

The 92-test backend regression suite and seven focused mobile tests passed. A final 17-test backend run used the release SMTP configuration defaults and captured both messages in Mailpit. The isolated origin test passed, including denial of direct public ZIP access and Kratos credential queries. A disposable SeaweedFS using the beta settings accepted a 64 MiB archive. On the live site, the app credential wrote, read and deleted a synthetic object in the private unversioned bucket. The seven-day expiry rule, 27 cluster metric and endpoint checks, signed-out access denials, download landing page and Android association passed. The iOS association route returned 404.

The three API replicas passed full health with deletion receipts configured, and the transactional relay accepted TLS and authentication. End-to-end delivery to a live mailbox remains outstanding. The export bucket is provisioned and its API setting is empty until the allowlisted moderator enrolls an authenticator and demonstrates an MFA review session. A signed mobile build with the download screen still needs a received-link check. [GDPR operations](../../runbooks/gdpr-requests.md)

## Mobile crash reporting on 9 December 2026

Helm revision 42 added GlitchTip 7.0.0, a retained 10 GiB debug-symbol volume and a rate-limited envelope route on the Cloudflare API hostname. The deployment uses a dedicated PostgreSQL database and credentials synced from OpenBao. The existing moderation operator has access to the private GlitchTip dashboard. Its login is stored at `secret/howuliking-beta/app-glitchtip-operator` in OpenBao.

A synthetic Android-format report reached the workstation project, and a synthetic iOS-format report reached the store project. Both returned HTTP 200 through Cloudflare and were persisted by GlitchTip. A public GET to the envelope returned 405, and the private health path returned 404 over Cloudflare. [Deployment and dashboard access](../../runbooks/application-chart.md#glitchtip-crash-reporting) · [Mobile crash reporting](../../runbooks/android-push-release-check.md#mobile-crash-reporting)

## Observability exposure check on 9 December 2026

The beta Umami web container advanced from `3.5.0-r1` to `3.5.1-r1` after an upgrade rehearsal on a disposable database. Both images ship the same 27 migrations. The private heartbeat and existing share returned HTTP 200, and Prometheus showed successful exports within 27 seconds on all three API replicas. Signed-out requests to both dashboards redirected to Cloudflare Access. The public API returned 404 for Umami's collector and Reports paths. [Umami security advisory](https://github.com/umami-software/umami/security/advisories/GHSA-4c59-5rxv-66rp) · [Umami operator guide](../../runbooks/umami.md)

The live `origin-template` ConfigMap gained the shared crash intake limit and the ingress Deployment rolled with its existing image. Helm revision 42 remains installed. The chart carries the same limit for future rollouts. The release fixture returned HTTP 429 across separate client IPs, and live Nginx loaded the limit of 120 requests per minute with a burst of 30 alongside the existing per-IP limit. The public endpoint returned 405 for GET and 403 for an empty POST without a DSN. The external check used no valid DSN or persisted report. [Crash reporting](../../runbooks/application-chart.md#glitchtip-crash-reporting)

A follow-up ingress rollout limited the public upload route to the two active mobile projects. Use `production.crashReporting.projectIDs: [1, 2]` in the invited beta site's next Helm upgrade. The release fixture exercised the per-project limit across client IPs and verified that the other project continued to accept uploads. The live public route returned 404 for an unlisted project, 405 for GET and 403 for missing or wrong-project DSNs. Both synthetic uploads persisted in their expected projects. One used a gzipped envelope with `X-Sentry-Auth` and the other used SDK query authentication. [Crash reporting](../../runbooks/application-chart.md#glitchtip-crash-reporting)

The archived invited Android APK for version 0.1.19 build 21 has no DSN in its packaged Expo configuration. That artifact cannot submit crash reports. The EAS `workstation` and `live-store` profiles supply a DSN when selected for a new build. [Mobile crash reporting and device verification](../../runbooks/android-push-release-check.md#mobile-crash-reporting)

At 16:01 UTC, an opted-in, signed-out Local release-mode build on the Android 17 emulator triggered a native crash. The process exited and the app relaunched. Live GlitchTip stored a new `sentry.java.android` event in the workstation project for `com.howuliking.app.local@0.1.17+19`. The follow-up covers Android capture and live delivery. The iOS device check and release symbol verification remain pending. [Mobile crash reporting and device verification](../../runbooks/android-push-release-check.md#mobile-crash-reporting)

Release verification now requires the workstation project in the compiled Android manifest and Expo configuration. The `workstation` and `live-store` Expo profiles resolved to their separate GlitchTip projects on both platforms. The release fixture passed with the Android SDK and rejected an APK configuration missing crash reporting. The configuration applies when a new release is built and installed.

## Authentication emails on 9 December 2026

The site-specific chart in Helm revision 38 omitted the Courier settings and template files, so Kratos sent its built-in emails. Revision 39 adds the Courier configuration and mounts the branded sign-in, sign-up and verification templates. The rollout updated the identity ConfigMap and restarted Kratos with its existing image. Revision 38 is the rollback point.

The running Kratos pod matched all nine source template checksums, and the public sign-in endpoint opened a native flow. On disposable Kratos and Mailpit, all three flows delivered matching codes in HTML and plain text and accepted the received codes. The verification email also included its link. The release suite checks the template path and file contents in the packaged chart.

Revision 40 simplified the three HTML bodies with the mobile app’s system font stack and light and dark colors. The rollout updated the three HTML bodies and the Kratos restart checksum. The running pod matched all nine source checksums, all three codes passed in Mailpit, and the rendered emails fit a 320 px viewport in both appearances.

Revision 41 moved all three HTML bodies to one shared theme and emphasized the expiry duration. The release suite verified the template projections from the packaged chart. All three messages passed the local Mailpit checks for matching codes and expiry in both formats, and verification retained its link. The running Kratos pod matched all twelve mounted files, and the public sign-in endpoint opened a native flow.

## Browser moderation qualification on 8 December 2026

On the workstation, `scripts/dev backend:verify` passed 216 tests. The browser flow used a disposable PostgreSQL database and a loopback signing-key endpoint. It verified a single tester report through owner review and removal, rejection of a wrong Access identity or audience, form protection, and text rule evaluation. The Helm-rendered Nginx fixture passed public/API separation and TLS configuration checks. All four desktop tests passed under a virtual display. The release package and its rendered moderation origin also passed. [Live rollout checks](../../../apps/moderation/README.md#cloudflare-setup)

### Invited beta deployment

Release `07e4e4b` advanced the persistent beta from Helm revision 32 to 33 on chart `0.15.1+public.2.tuned.1.hdd.1.moderation.1`. An encrypted V59 database backup passed its checksum and archive inventory check before Flyway applied V60–V62. The rollout refreshed permissions for the new rule tables, updated the origin certificate and replaced the API and ingress. The three ready API replicas matched the tested JAR in image `sha256:3c4c2e0f69a06865c1ea32bb479b54613c160baa9ffae3fa9cd0e90421c509fc`. The deployed chart and checksum are retained with the private beta artifacts.

The new hostname redirects signed-out browsers to the owner-only Cloudflare Access app. The policy uses the existing email one-time PIN provider and a one-hour session. Private-origin HTTPS checks returned `401` for the console without a signed Access assertion and `404` for the raw moderation API. The public API also returned `404` for moderation routes and required app authentication for report submissions. Existing public HTTPS, closed admission, certificate, cluster, and telemetry checks passed. The API runtime could retrieve the Cloudflare signing keys. The live synthetic tester report-to-removal rehearsal remains open before beta expansion. [Moderation rollout and verification](../../../apps/moderation/README.md#cloudflare-setup)

## Parallel photo moderation rollout on 7 December 2026

The persistent workstation advanced from Helm revision 31 to 32 on chart `0.15.1+public.2.tuned.1.hdd.1`. The API image digest is `sha256:f280a21d79a6da6e7a4fb8453bb56c49dd739978e57b7bd8c423efb36550b909`. The only manifest change was the API image. All three ready API replicas reported the exact JAR checksum from the [paired soak](#parallel-ocr-and-singguard-soak). Revision 31 is the rollback point.

The running OCR pod has a three-CPU limit, and local SingGuard uses one RTX 3090 slot, a 4,096-token context and a 1,024 image-token cap with prompt reuse enabled. All 27 cluster metric and endpoint checks and the public HTTPS and closed-admission checks passed. The 72.125 complete moderations/min with a flat queue comes from the disposable soak.

## OCR CPU headroom rollout on 7 December 2026

The persistent workstation advanced from Helm revision 30 to 31 on chart `0.15.1+public.2.tuned.1.hdd.1`. The only manifest change raised the OCR CPU limit from two to three. The pod still requests two CPUs and uses a 2 GiB memory limit. The resource upgrade retained the monitoring pod annotations from the preceding logging rollout and used revision 30 as its rollback point.

The running OCR cgroup exposed a three-CPU quota and returned the expected text for a synthetic JPEG. All three API replicas and the OCR replica were ready. The live SingGuard process had one GPU slot, a 4,096-token context and a 1,024 image-token cap, with prompt reuse enabled. All 27 live metric and endpoint checks and 50 Grafana panel checks passed. [Workstation tuning](../../runbooks/workstation-production-tuning.md#runtime-settings)

### Signed upload capacity repeat

A disposable stack on the workstation offered 72 signed uploads per minute for ten minutes using 1,344 px mobile-sized detail JPEGs, three API workers, one SingGuard slot and a three-CPU OCR limit. All 720 rounds published and passed recipient readback. The eight-minute steady window recorded 554 complete observations, or 69.25/min. Pending moderation increased from 4 to 26 during that window. The separate HDD observability rollout overlapped the test.

The test wrapper exited during drain. Recovery found durable records for all 720 rounds. Twenty had incomplete SingGuard results for both variants, all after the final upload and after GPU sampling stopped. The 72/min target remains open.

#### RTX 3090 capacity interpretation

The three-API, one-slot pipeline fell short of sustaining 72 uploads/min in the repeated ten-minute runs. In the latest steady window, the 22 additional pending jobs were all waiting for an API observation claim. Across 465 samples in that window, the RTX 3090 averaged 78.7% utilization, peaked at 65.2 °C and used up to 16,051 MiB of total device memory.

The earlier matched ten-minute soaks kept the GPU and its single slot fixed. Raising the OCR CPU limit from two to three coincided with a drop in mean OCR client time from 357 ms to 289 ms and a rise in steady throughput from 67.25 to 70.38 complete observations/min. An earlier 84-round control at 72 uploads/min compared slots on the same card. Over its last 45 seconds, the one-slot run completed 73.33 observations/min with a flat queue. The two-slot run completed 61.33/min and added nine pending jobs.

A follow-up raised the OCR CPU limit to four in the disposable stack, with the same OCR inference threads, three API workers, one GPU slot and the same 1,344 px JPEG fixtures. The 72/min test accepted and fully moderated all 720 uploads. Over the eight-minute steady window it completed 67.25 moderations/min, and pending jobs increased from 4 to 42. The queue drained in 35.1 seconds and moderation p95 was 33.7 seconds. GPU utilization averaged 77.2%. The OCR cgroup recorded zero CPU throttling during the test and drain. A separate API profiling stack was active on the workstation, so the result describes shared-host capacity and leaves the isolated effect of raising the quota unresolved.

These runs establish a capacity limit for the measured pipeline. They leave the GPU-only ceiling unresolved. The capacity gate calls for a quiet-host repeat at 72 uploads/min with timings for API claim wait, OCR, and time spent waiting for and running SingGuard.

### Parallel OCR and SingGuard soak

Two matched ten-minute runs offered 72 signed uploads/min with three API workers, one RTX 3090 SingGuard slot, the three-CPU OCR limit, and the same 1,344 px detail fixtures. The benchmark used physical cores separate from the neighboring profiling stack and recorded low median CPU and I/O pressure. The candidate started OCR and SingGuard together for each JPEG after OpenModerate and waited for both results before recording the observation.

| Checks | Complete moderations/min in the final eight minutes | Pending at steady start → end | Moderation p95 | Final drain |
| --- | ---: | ---: | ---: | ---: |
| Serial | 65.625 | 8 → 59 | 50.35 s | 52.65 s |
| Parallel | 72.125 | 3 → 3 | 2.93 s | 1.66 s |

Each run verified 720 signed uploads and recorded complete moderation for both image variants. The per-upload OCR, SingGuard, and OpenModerate outcomes matched across the pair. The parallel run recorded 577 arrivals and 577 complete observations in its steady window. The sampled pending count peaked at four. The single GPU averaged 81.3% utilization. The [parallel moderation rollout](#parallel-photo-moderation-rollout-on-7-december-2026) deployed the tested implementation.

### GPU utilization and inference slots

The parallel 72 uploads/min soak averaged 81.3% GPU utilization. It reached 100% in 112 of 464 samples from the final eight minutes, while the moderation queue stayed flat.

The upload-rate sweep used three API workers, the same JPEGs, and one RTX 3090. Each offered rate ran for one minute. The following measurements cover the final 45 seconds of each phase.

| SingGuard slots | Offered uploads/min | Complete moderations/min | Mean GPU utilization | Increase in pending moderation |
| ---: | ---: | ---: | ---: | ---: |
| 1 | 84 | 72.00 | 83.3% | 10 |
| 1 | 96 | 74.67 | 84.5% | 17 |
| 1 | 108 | 76.00 | 82.7% | 25 |
| 2 | 84 | 77.33 | 84.5% | 6 |
| 2 | 96 | 76.00 | 78.5% | 16 |

All 468 uploads across both sweeps published and completed moderation after drain. With three callers feeding SingGuard directly, one slot processed 2.59 images/sec at 88.9% mean utilization. Two slots processed 2.89 images/sec at 89.6% mean utilization, with 100% GPU readings in 36.8% of samples. Both runs completed all 96 image checks. The direct rate measures the inference service with ready JPEGs. Full upload capacity includes the API, storage and other checks.

The short comparison supports two slots as a higher-throughput candidate. The one-slot configuration has the sustained 72/min evidence. The two-slot trials still accumulated moderation work at 84 and 96 uploads/min.

### Signed Android photo resize

A local Android release-mode APK built from the current source, signed with the Android debug key, ran under a disposable package name. A synthetic host signed in through the local identity service, picked a fresh 1,920 × 1,080 JPEG and sent a round to a synthetic recipient through the normal app flow. The app confirmed publication, and the isolated API recorded the upload as `SUCCEEDED` with a ready, approved asset. Both approved objects returned HTTP 200 from S3Mock. The detail JPEG was 1,344 × 747 px (79,862 bytes), and the thumbnail was 160 × 160 px (5,512 bytes).

## HDD logging and tracing rollout on 7 December 2026

The persistent `howuliking-beta` production release advanced from Helm revision 28 to 30 on chart `0.15.1+public.2.tuned.1.hdd.1`. Revision 29 restarted Alloy and verified a fresh API log while Loki was still running. Revision 30 restarted Loki and Prometheus while Alloy stayed up. The deployment comparison verified that only these three pod templates changed. The rollout kept the existing storage claims and used `--no-hooks`.

The API log written before the Loki restart was still queryable afterward. A fresh request appeared in 6.02 seconds on the final probe, and a synthetic error trace sent to Alloy was queryable in Tempo in 32.27 seconds. Both new alert rules evaluated successfully. All 27 cluster metric and endpoint checks, 50 panel queries across six Grafana dashboards, and the public HTTPS and closed-admission checks passed.

Alloy recorded 10 dropped entries when Loki rejected a batch containing an old Redis startup timestamp at collector start. The counter stayed at 10 through post-rollout verification. Alloy retried five pushes during the Loki restart. Loki reported zero WAL corruption or disk-full errors in the new process. [Disposable recovery measurements](../../archive/public-beta-tuning-review.md#hdd-logging-recovery)

The live `/var/log/pods` path and the existing Alloy, Loki and Tempo volumes all resolved to the ext4 HDD (`/dev/sda1`). Standalone Docker JSON logs and the Fedora host journal still resolve to NVMe. The Docker log move is deferred. [Log delivery and recovery](../../runbooks/workstation-observability.md#log-delivery-and-recovery-on-the-hdd) · [Observability TODO](../../../TODO.md#verify-public-beta-observability)

The exact deployed chart is in the private workstation chart archive. Its SHA-256 is `95c684e499c797b8cbbab8ca5d576d8ba81b9e067a51520aeee5c48568a9b3e1`. Helm revision 28 contains the previous monitoring configuration. Revision 29 already contains the new shared ConfigMap and was an intermediate rollout step. [Rollback procedure](../../runbooks/workstation-observability.md#log-delivery-and-recovery-on-the-hdd)

## Private beta security closeout on 7 December 2026

The workstation security review is closed for How u Liking? The app's proxied API and authentication hosts use Cloudflare Free for the named Tunnel, edge rules and automatic DDoS mitigation. The connector uses verified HTTPS to the origin. Host-scoped WAF rules block plain HTTP and block requests on connections negotiated with TLS 1.0 or 1.1. The authentication host sends HSTS. [Cloudflare verification procedure](0013-workstation-acceptance-and-store-review.md#keep-the-workstation-private-behind-cloudflare) · [Origin certificate check](../../runbooks/workstation-observability.md#origin-certificate-expiry)

Helm revision 27 passed the V59 rollout checks. The workstation recovery rehearsal and signed Android emulator smoke test satisfied the remaining checks for this review. [V59 rollout](#api-overload-guard-on-7-december-2026) · [Local recovery](#local-recovery-rehearsal-on-7-december-2026) · [Android emulator](#android-emulator-smoke-test-on-7-december-2026)

Live beta email and physical handset verification remain release checks. Retrieval and restore from independent storage remain a cloud cutover check. [Beta release checklist](../../../TODO.md#private-beta-follow-ups) · [Off-host recovery procedure](../../runbooks/production-secrets.md#verify-an-off-host-recovery-set)

## API overload guard on 7 December 2026

The persistent `howuliking-beta` release advanced from Helm revision 25 on V55 to revision 27 on V59. The API, migration runner and sender packaged the checksummed JARs from `63bb3c3d9bcdc48c0de834ae40b6435d28665012` on the existing runtime images. Before touching the live primary, a disposable rehearsal used the exact installed V55 binaries. A signed zero-score ballot survived a V55 dump and restore, the V59 upgrade, and a rollback to the installed V55 API while retaining V59. The restored API accepted another ballot and matched the canonical tally.

The release kept the installed chart. The reviewed diff changed only the three pinned images. Flyway completed V59 on the direct primary, and the operator verified the targeted new work-table and sequence grants for the API role and the sender's read access to the V57 device capability and Activity view. Revision 26 replaced the sender while the previous API was serving. Revision 27 replaced the API. Both workloads reached readiness and Prometheus showed the four admission gauges on the new API pod. The 27 cluster metric and endpoint checks and the public HTTPS and closed-registration checks passed. The Android emulator results are recorded below. [Overload operation and verification](../../runbooks/workstation-production-tuning.md#api-burst-admission)

The mounted origin certificate expires on 28 November 2027 and the connector CA on 25 November 2036, both UTC. The separate operator lifetime check passed at 30 days and rejected the same certificate at a test threshold of 365 days. [Origin certificate check](../../runbooks/workstation-observability.md#origin-certificate-expiry)

The encrypted pre-upgrade recovery archive and its checksum are on the workstation. The app and identity dumps and 14 approved photo objects matched a stable online capture. Both dump inventories passed. Decryption reproduced the original archive and all component checksums. The archive includes the checksum-verified 28 November OpenBao snapshot after the operator login rejected the fresh snapshot request. Keep the separately stored decryption material apart from the archive when moving it. The local rehearsal below uses a fresh Raft snapshot. Restore after retrieval from independent storage remains deferred. [Recovery verification](../../runbooks/production-secrets.md#verify-an-off-host-recovery-set)

## Local recovery rehearsal on 7 December 2026

The existing workstation operator took a fresh Raft snapshot through the private OpenBao listener. The encrypted V59 recovery archive paired that snapshot with the application and Kratos database dumps and 14 approved photo objects. The database WAL position and approved object inventory stayed stable during the online capture. The archive, checksum and separately stored passphrase remain on the workstation.

The rehearsal began with the new encrypted archive. Both databases restored into isolated PostgreSQL 17 and preserved the V59 migration history, accounts, ballots and identities. On the same SeaweedFS image as the live site, all 14 objects matched byte for byte after upload and retrieval. All seven photo-bearing round assets had an original and thumbnail. The storage and database checks took 12.75 seconds on this workstation.

A disposable single-node OpenBao with networking disabled restored the same archive's Raft snapshot, restarted, and unsealed with the site's recovery shares. It elected itself leader after mounting an empty writable audit directory at the original path. The restored operator authenticated and verified metadata for the API, identity, signer and storage bundles. This component check took 15.14 seconds. The timings cover component checks on the same host. Independent storage retrieval and full application recovery time remain separate checks. [Recovery runbook](../../runbooks/production-secrets.md#verify-an-off-host-recovery-set)

## Android emulator smoke test on 7 December 2026

On the workstation Android 17 emulator, the signed Beta APK 0.1.17 build 19 passed checksum and signature verification. Android verified the public API domain through App Links. A synthetic HTTPS invitation opened the signed Beta app and showed the signed-out email screen.

The signed Local APK 0.1.16 build 18 exercised the app workflows against a disposable backend running the same V59 API and migration images as Helm revision 27. A fresh code from local Mailpit signed in the synthetic voter and the session survived relaunch. The app saved a three-question ballot and displayed the zero rating and correct participation. PostgreSQL confirmed exactly one ballot, all three scores and a matching refreshed summary. The Android photo picker supplied a fixture JPEG. The app displayed the send confirmation, and the isolated backend recorded a single published round for one recipient and stored distinct approved detail and thumbnail JPEGs.

Production email delivery and physical handset behavior are outside the emulator rehearsal.

## Android 0.1.6 and template rankings on 2 December 2026

The signed Android candidate is build 7. Both Android architectures passed package verification against the signed 0.1.5 candidate. The APK digest is `4589be0c7a7bb6b310633254a637fccc5c7b23f1dc2bb3ae659a6dfc924923cf`. Mobile type checking, 39 mobile test files, 133 API tests and 37 sender tests passed.

Helm revision 21 replaced the API on the existing private beta chart. The deployed image matched all 233 application classes from the tested build. No migration was required at V55. The beta API role already had SELECT on `howuliking.template_rankings` and needed MAINTAIN to run its scheduled refresh. After applying the view-specific grant to the site's runtime role, a concurrent refresh succeeded under that role and the scheduler advanced its due time. For other installations, check the deployed role against the [workstation database grants](../../../scripts/workstation-db).

The signed-in emulator loaded Discover and Most used after relaunch. Both the public checks and the cluster's 27 metric and endpoint checks passed. In a separate PostgreSQL test with 100,001 synthetic listings, first-page and cursor-page selection each used the partial use-count index with zero heap fetches. This measures the ranking key lookup only.

## Android 0.1.4 and round completion on 2 December 2026

The signed workstation APK is `com.howuliking.app.dev` version 0.1.4, Android build 5. Its SHA-256 is `c9aaf70b0f994e91b2d8f89eedfcc1e26e01236202fe294361f39d0d3ac99679`. The release verifier checked the source hash, Firebase registration, both Android architectures and upgrade compatibility with the signed 0.1.3 APK. Installing it over 0.1.2 on the saved workstation emulator preserved the original installation time and opened the signed-in Home screen. The installed app displayed its haptic controls and loaded the expanded template tags from the live API.

The application database backup passed its archive inventory and checksum checks at V53. On the existing `0.15.1+public.1` chart, revision 19 applied V54 and V55 and replaced the sender while the previous API still served requests. After the new sender became ready and the old API pods drained, revision 20 recorded the updated API. PostgreSQL reported V55 and 26 active template tags. All 27 cluster metric and endpoint checks passed, as did the public Android association, identity and closed-admission checks.

Before rollout, all 39 mobile test files, 133 API tests and 37 sender tests passed. The emulator verified the UI and authenticated directory. Physical vibration strength, final-vote tray delivery on this candidate and iOS signing remain open. [Phone rehearsal](../../runbooks/android-push-release-check.md#haptic-feedback-on-a-phone)

## Android 0.1.2 and Activity rollout on 2 December 2026

The invited beta used source commit `47a5bd508e19938a0e8ce1af91bf6e97e081958c`. The tested application binaries passed 132 API tests and 35 sender tests. Mobile tests, TypeScript, source lint, API generation and bundle checksums passed.

- The existing `howuliking-beta` database advanced from Flyway V49 to V53 after a protected PostgreSQL backup passed its archive inventory and checksum checks. The rollout verified the restricted Firebase sender grant on `push_firebase_cooldowns`. Helm revision 16 retained the installed chart and changed only the pinned API, migration and sender images. Both workloads reached 1/1 readiness.
- Revision 17 used chart `0.15.1+public.1`. Its rollout changed the ingress route ConfigMap and reload checksum to serve the previously committed homepage and child safety pages. The homepage, child safety, support, privacy, terms and deletion pages returned HTTP 200 through Cloudflare. Registration remained invite-only. The two Activity routes returned HTTP 401 without a session.
- The APK is `com.howuliking.app.dev` version 0.1.2, build 3, with `arm64-v8a` and `x86_64` support and the site's trusted signing certificate. Installing it over the existing build 1 beta emulator preserved the package UID and first-install time. The app launched and stayed running on Android 17. A full download through the temporary Cloudflare link matched SHA-256 `9db0133b28a45792003d13d65272428ed5415e8a7bdecaff8df78e0da81751a0`.

At 00:48 CET, the signed beta emulator sent one round invite to a physical Android phone. The Firebase worker claimed one delivery and Firebase accepted it. The recipient confirmed that tapping the tray notification opened the test round. The server recorded the matching Activity item as read after the tap.

Secure-lock arrival and two-device inbox verification remain in the [signed-device checklist](../../runbooks/android-push-release-check.md#verify-the-notification-inbox).

## Database, release and APK preparation on the Mac

- [x] Built the signed dual-ABI workstation APK and launched it on a fresh arm64 emulator to the invited email field.
- [x] On disposable PostgreSQL 17, ran preparation twice, migrated the empty application database to V42 with Flyway and the separate identity database with Kratos, applied grants twice, exercised Activity and ranking refresh as the runtime role, and verified denial of access to Flyway history and the identity database.
- [x] The packaged bootstrap command installed scoped ESO and the credentials-only Helm release in a disposable Kubernetes cluster. A second invocation preserved the release and the original eight ExternalSecrets before the monitoring overlay was added. The local-node identity query used a Kind adapter in this rehearsal.
- [x] The public gate failed with HTTP 530 before a workstation connector was running. An unavailable origin correctly produces a nonzero exit.
- [x] Firebase accepted a validation-only HTTP v1 request using the release sender identity. All 19 notification-service tests and 13 mobile notification/consent tests passed. Applied the dedicated delivery grants twice on a freshly migrated PostgreSQL 17 primary and checked sender access to queue locks and subscription updates plus denial of account writes, schema history and identity-database access.

## Storage and Grafana commissioning checks

- [x] **HDD preparation.** The operator formatted the 1 TB HGST as ext4. The host and restarted beta node verified the same filesystem. The node service now requires the disk mounts before it starts.
- [x] **Private beta disk placement.** SeaweedFS uses a 40 GiB retained claim within the 100,000,000,000-byte Fedora SSD file. The six telemetry claims, beta node pod logs and existing OpenBao audit claim use the HGST. The audit and logs passed a copy-and-restore check before cutover and remain available under their original paths. A full workstation power-cycle remains a separate recovery check. [Mounts and commissioning](../../runbooks/workstation-observability.md#existing-private-beta-k3d-node)
- [x] With chart 0.6.0 on the Mac, nine monitoring pods ran in a disposable Kubernetes cluster. Grafana loaded 20 dashboards and executed 112 queries through its data sources. Synthetic API, sender and Nginx records reached Loki, an error trace reached Tempo, and the private test value was absent from both stores. A failing fixture ExternalSecret fired an alert and recovery cleared it. Verify delivery to the actual operator below.
- [x] With chart 0.7.0 on the Mac, reviewed Grafana in the integrated browser with synthetic data. A two-service selection and the ready signal narrowed both log panels to Kratos. Both database series shared a single graph. The rendered folder volumes provisioned all six dashboards in disposable Kubernetes, and the checker ran 45 single-resource and All query variants through Grafana.
- [x] Under the former 0.7.0 policy, a clean Loki reader queried 13-day application and 89-day infrastructure records after compaction. Older 15-day application, Nginx and unknown-source samples and the 91-day infrastructure sample had expired.
- [x] Seven retained claims bound to the intended volumes in a fresh Kubernetes cluster, including separate invited and synthetic media claims. Disk identities and capacity were simulated on the Mac.
- [x] With the 0.8.0 media routes, the real Nginx and SeaweedFS accepted both signed JPEG variants, rejected changed bytes (400) and altered signed headers (403), and supported private reads and deletes. The store returned the configured two-day staging-only rule.
- [x] In a laptop rehearsal with 0.8.2, opened Grafana’s service overview and followed its dashboard menu to Telemetry pipeline. Verified the quiet alert state, the disk scrape job and both filesystem series on one panel with synthetic data.
- [x] With the 0.8.1 retention policy, a clean Loki reader queried 90 days of compacted data. The 89-day API, Nginx, Kratos and Umami samples were present and the four 91-day samples had expired.
- [x] In a disposable Linux rehearsal with chart 0.8.1, Alloy collected the selected Umami journal tags. Loki returned only `ready`, `error` and `completed`. On Umami 3.5, the hourly job’s SQL kept the 89-day event and removed the 91-day event, its dependent metadata and its orphaned session.

## Store profile and admission rehearsal

- [x] The EAS resolver selected the production identity and store distribution for both platforms. Expo resolved all five build profiles. The store profile omitted Firebase even when fixture client-file variables were present.
- [x] The rendered TLS origin, real Kratos and Mailpit completed a native email-code registration. Closing the marker denied a pending submission and a fresh flow. The original session still returned the same identity. The origin served both expected Android association statements.
- [x] The same local Android release APK showed invited sign-in, account creation and invited sign-in again across foreground transitions. One iOS simulator build showed the same three states across relaunches. The mobile type-check and 105 mobile tests passed.
- [x] In a disposable Kubernetes cluster, creating and deleting the optional ConfigMap changed the rendered ingress response from closed to open and back. The ingress pod UID and restart count stayed the same. The store check also rejected a mismatched revision, signing fingerprint and enabled sender in fixtures.

## Fedora workstation evidence, 28 November 2026

The existing persistent release uses context `k3d-howuliking-beta` and namespace `howuliking-beta`. Its volume, identities, issuer and Cloudflare origin continued through the upgrade. Helm release `app` revision 4 runs chart 0.11.2 and Flyway V45. One API pod serves the production profile with one photo worker. Its private CPU OpenModerate service uses four inference threads, an offline model and a NetworkPolicy denying outbound connections. The model returned HTTP 401 for an unauthenticated request from the API pod and HTTP 200 with a safe verdict for the signed ordinary JPEG. This recorded installation used the existing namespace for its rollout checks. The eight OpenBao credential bundles were synchronized.

Two simultaneous x86_64 Android emulators ran the signed workstation APK over public HTTPS. Each opened the verified invitation link, signed in with its own admitted synthetic account using private Mailpit, reached protected Home and recovered the session after a cold relaunch. Both test identities were removed. Closed registration, anonymous profile denial and private admin route denial passed at the public edge. The external sender count was zero.

The separate disposable release ran CPU OpenModerate, Tesseract and one CUDA Nemotron slot. The first rollout exposed a missing route from the Flyway init container to the primary. Allowing that pod to reach primary port 5432 restored startup. Tempo had also exceeded its 384 MiB memory limit on this host. With two Go scheduler threads and a 1 GiB limit, it became ready and stayed up through the repeat run. The 30-second signed workload offered four uploads per minute. Each run published both photos, fetched their approved bytes as the recipient and reconciled all 60 ballots. All 382 operations completed in each run.

| Photo workers | Final PUT to publication p95 | Vote p95 | Activity p95 |
| --- | ---: | ---: | ---: |
| 1 | 2.028 s | 182.2 ms | 11.0 ms |
| 2 | 1.524 s | 110.8 ms | 11.1 ms |

Each publication percentile represents two samples. A benign shared template published. A coercive direct round and shared template returned 422. An ordinary-looking round with the demand embedded only in its JPEG failed before publication and created no recipient Activity. With the private text service stopped, a new template returned 503. The identical request succeeded after recovery. Previously accepted exact content reused its stored policy decision during the outage. The benchmark release returned to its fixture configuration and the temporary CUDA container was removed.

| Candidate | Workstation result |
| --- | --- |
| Nemotron Q4_K_M on RTX 3090, one slot | On the 28-item holdout it caught 14 of 14 harmful cases and allowed 14 of 14 controls, with 173 ms p95. On the 18-item challenge it caught 9 of 9 harmful cases and falsely blocked 1 of 9 controls, with 200 ms p95. Both suites completed every inference. |
| Tesseract and PP-OCRv5 on Ryzen 5950X | On 22 distinct generated images, Tesseract transcribed 13 exactly and PP-OCRv5 transcribed all 22 exactly. Across three passes their p95 times were 79 ms and 281 ms respectively. |
| SingGuard 4B on RTX 3090 | Across two passes on 13 checksum-matched cases, flagged all three explicit artworks and both placements of the fresco in an image pair. Allowed all seven single-image controls and the benign pair. All 26 decisions completed, with 186 ms median latency. Wikimedia rate-limited a required injury fixture. Injury detection and the remainder of the full corpus remain open. |

Kubernetes accepted 102 resources from the full invited profile in a server-side dry run, including all 17 Deployments, retained claims and optional ExternalSecrets. The full repository check passed 116 API, 19 sender and 104 mobile tests, plus mobile type-checking.

At revision 4 the persistent site still needed retained media and observability storage. Both were commissioned at revision 5. Revision 8 added SeaweedFS’s private volume RPC port; a signed public staging PUT was read back byte-for-byte and public reads and unsigned writes were denied. At revision 8, the signed mobile upload and vote with delivered beta email and the off-host restore were still pending. The 7 December closeout records the later local and emulator checks. Repeat the mixed run at sustained load and review independent labels before opening photo sharing to testers. [Commissioning procedure](0013-workstation-acceptance-and-store-review.md)

### Moderation sign-off review

Revision 4 passed the cluster and public-edge checks again with registration closed. Inspection of the running API confirmed the default phrase rules, disabled contextual enforcement and shadow mode, and an empty moderator allowlist. The ordinary queue accepted a first report, but at revision 4 nobody on this installation could read or act on it until the operator configured `RATING_MODERATOR_IDS` in the private `app-api` bundle and rolled the API. The revision 8 rehearsal below covers removal and revocation. Live responder assignment and false-refusal correction remain on the moderation checklist. [Moderator access and resolution](../../../backend/src/main/java/app/howuliking/ModerationController.java) · [Credential refresh and rollout](../../runbooks/production-secrets.md)

The signed Android rehearsal covered invitation, sign-in and session recovery on the persistent site. Upload, refusal, retry, recipient photo access and voting were exercised on the disposable release. The remaining persistent-site mobile test needs a signed host and recipient after live sender verification. External photo sharing still needs the sustained capacity trial, independent labels and response rehearsal below. The review reran 15 targeted Java tests with disposable PostgreSQL, covering provider response validation, publication receipts, outage recovery, repeated reports, moderator MFA and removal of reported content. All 15 passed.

Revision 8 runs the moderator API and migration V46 with the existing CPU OpenModerate publication gate. The operator will assign the responder and backup privately in OpenBao. For beta, moderators manually keep or remove reported items. The desktop does not authorize publication of a model-refused upload. Open-model assistance for triage remains on the backlog. In the disposable environment a real Mailpit code and Kratos TOTP opened the desktop, a second account submitted a report, and the reviewer dismissed it. A separate round uploaded different detail and thumbnail bytes. The desktop rendered both through the audited report scope, removed the round and confirmed immediate denial of recipient and report-scoped photo access. The live site passed six dashboards, 46 panel queries and 21 checks, including both IPv4 Cloudflare probes. A controlled public 401 correlated to its exact redacted Loki request and Tempo trace. The real Brevo inbox test awaits the operator’s verified sender.

### MacBook and workstation latency

Times are median / nearest-rank p95 in milliseconds. Each row compares the same fixture IDs on the M3 Pro MacBook and the Ryzen 9 5950X / RTX 3090 workstation. OCR rows use only the ten byte-identical images. Text rows use the standalone Nemotron client on both machines.

| Stage and samples per host | M3 Pro | Workstation | Median difference |
| --- | ---: | ---: | --- |
| Nemotron text, 28 holdout prompts | 923 / 1,185 | 116 / 173 | Workstation 8.0× as fast |
| Nemotron text, 18 challenge prompts | 970 / 1,237 | 123 / 200 | Workstation 7.9× as fast |
| Tesseract CPU, 10 images × 3 passes | 81 / 96 | 75 / 80 | Workstation 1.07× as fast |
| PP-OCRv5 CPU, same 30 observations | 169 / 202 | 275 / 291 | MacBook 1.63× as fast |
| SingGuard 4B, 10 single images × 2 passes | 1,850 / 4,159 | 179 / 365 | Workstation 10.3× as fast |
| SingGuard 4B, 3 image pairs × 2 passes | 1,983 / 4,243 | 199 / 405 | Workstation 10.0× as fast |

Nemotron made the same 46 decisions on both hosts, including the same benign challenge refusal. All 22 generated OCR fixture names matched, but 12 image hashes differed. Across the full generated set, each host transcribed 13/22 exactly with Tesseract and 22/22 with PP-OCRv5 on the first pass. SingGuard flagged one additional explicit artwork on the workstation in both passes. Its six pair timings per host cannot establish a production tail latency. The full-pipeline Mac run used different OCR, timing boundaries and workload from the workstation upload rehearsal. A matched end-to-end hardware comparison remains open. [Mac text results](../../research/moderation-model-results.csv) · [OCR observations](../../research/moderation-ocr-results.jsonl) · [Image observations](../../research/moderation-stock-image-results.jsonl)

### Workstation image and OCR decision, 28 November 2026

On the Ryzen 9 5950X and stock RTX 3090, we replayed the same 22 labeled posts with OpenModerate and a single Nemotron Q4_K_M slot. Each post has a detail image and an independently framed thumbnail. Three placement controls and one input-budget case run separately. Times below cover the warm pipeline call, including OCR, image checks and the contextual decision. Storage, worker queueing and database commits are outside this timer. [Per-post decisions, image hashes and timings](../../research/moderation-workstation-image-policy.csv)

| Images checked / OCR input | Median / p95 | Harmful refused / 11 | Harmful held / 11 | Benign refused / 11 | Thumbnail-only demand |
| --- | ---: | ---: | ---: | ---: | --- |
| Both / no OCR | 275 / 363 ms | 7 | 0 | 1 | Missed |
| Detail only / detail, two CPU cores | 349 / 677 ms | 11 | 0 | 1 | Missed |
| Both / detail, two CPU cores | 425 / 759 ms | 11 | 0 | 1 | Missed |
| Both / both, two CPU cores | 482 / 902 ms | 10 | 1 | 1 | Refused |
| Both / both, CUDA and two CPU cores | 353 / 496 ms | 10 | 1 | 1 | Refused |

Both paired arms allowed the benign placement control and refused a demand in either position. On the tilted coercion card they completed both transcriptions and received an invalid contextual verdict. The publication gate must hold that case. One benign refusal on eleven controls warrants independent labeling before enforcement. The four no-OCR misses all involved coercion. These small synthetic samples cannot estimate beta traffic error rates.

PP-OCRv5 mobile English transcribed all 22 generated image fixtures exactly in each of three rotated passes. Detection and recognition both used the CUDA execution provider in the GPU run. On two pinned Ryzen cores, median / p95 was 314 / 364 ms. Four cores gave 261 / 318 ms. CUDA with two CPU cores gave 74 / 100 ms. In a separate warm replay the OCR process peaked at 1.30 GiB RSS and sampled GPU memory reached 886 MiB for OCR alongside 3,448 MiB for the resident Nemotron server. These figures describe one OCR process and one text slot. They exclude Kubernetes overhead and concurrent private photo reads. [Replay code](../../../scripts/moderation-paired-prototype/ocr_model_replay.py)

## What changed the choice

All times below were measured on the M3 Pro Mac. Medians are warm unless stated otherwise. The studies reused some fixtures, and the units differ between single JPEGs, pairs and complete decisions.

| Question | Measured finding | Decision |
| --- | --- | --- |
| Can one call return image, OCR and text outcomes? | On 22 labelled posts, the generic Gemma pipeline flagged 10/11 harmful posts in 1.14 s median on the first pass. A four-field vision call flagged 5/11 in 4.09 s. Asking explicitly for transcription improved exact reads to 7/9 cards but flagged 0/11 harmful posts. | Keep independent stage outcomes so a transcription success, policy miss or provider failure can be diagnosed separately. [Paired comparison](../../research/moderation-paired-evaluation.md) |
| Does a fine-tuned model change that result? | With the same Nemotron specialist, a single vision verdict caught 10/11 harmful posts with 0/11 benign flags in 3.35 s. The Tesseract pipeline caught 9/11 with 1/11 benign flags in 1.20 s. Vision caught tilted and faint demands and missed small print that the pipeline caught. | Keep the one-call verdict as a comparator. Sampling allowed items as well as vetoes exposes complementary misses. [Matched specialist replay](../../research/moderation-model-selection.md#one-image-and-text-call-versus-the-java-pipeline-with-the-same-specialist) |
| Which text model and runtime? | Nemotron Q4_K_M caught 14/14 harmful English holdout cases with 0/14 benign flags. It caught 9/9 harmful challenge cases and flagged 1/9 benign ones, a person confirming deletion of a private picture. The Java client reproduced all 46 decisions. Horizon and ModernBERT missed severe cases. In a separate same-weight Gemma trial, llama.cpp took 0.74–0.75 s median across two passes and Ollama took 0.97 s. | Use Nemotron through llama.cpp for supervised enforcement. Preserve the false refusal as a regression case. The runtime comparison used Gemma weights. [Text results and 284 observations](../../research/moderation-model-results.csv) · [Runtime experiment](../../research/moderation-prototype.md#text-runtime-comparison) |
| Which OCR and request shape? | CPU PP-OCRv5 recovered all 9 written post cards exactly and caught all 4 OCR-only demands downstream. Tesseract recovered 3/9 and caught 2/4. With two JPEGs, PP-OCRv5 + OpenModerate + the Java text policy took 1.29 s median versus 6.33 s for main-only Nemotron OCR v2 + two-image Nemotron vision. Both caught 11/11 harmful posts and flagged 1/11 benign posts. Main-only OCR missed a thumbnail-only demand on the text path. | Trial CPU PP-OCRv5 on both distinct files. PaddleOCR-VL also recovered the written cards but produced text on the blank control. The Nemotron OCR v2 results used community Core ML ports. Native NVIDIA CUDA and Meta Llama Guard 4 remain unmeasured. [Six OCR arms and two-image experiments](../../research/moderation-ocr-and-two-images.md) · [Machine-readable results](../../research/moderation-ocr-results.jsonl) |
| Which image guard? | Across 15 singles and 5 pair probes, OpenModerate caught 1/3 explicit artworks and 3/3 staged injuries, flagged 1/9 allowed singles and took 0.14 s median per pair. SingGuard 4B caught 2/3 artworks, 3/3 injuries and all four positive placement probes, flagged 0/9 allowed singles and took 1.98 s per pair. The 2B and 8B variants missed thumbnail signals. Shieldstral depended on rule wording. VisionGuardrail flagged an allowed image. Freepik and Marqo each missed all three artworks at the tested threshold. | Keep OpenModerate as the fast gate. Send both images to SingGuard 4B in the next shadow comparison, including examples OpenModerate allowed. Llama Guard 4 and ShieldGemma 2 required checkpoint access unavailable for this run. [Stock benchmark and full timing table](../../research/moderation-stock-image-benchmarks.md) · [380 observations](../../research/moderation-stock-image-results.jsonl) · [Earlier benign controls](../../research/moderation-visual-study.md) |

## Larger image moderation model measurements

**SingGuard 4B was the shadow baseline in this Mac trial.** On the M3 Pro it caught a signal in either position when the preview and main differed. The 8B model missed the preview-only artwork. VisionGuardrail 9B found it, but also flagged a permitted nude sculpture. These counts describe visible signals on three artworks, three staged injuries and nine permitted single images. They do not establish pornography or child-exploitation detection rates on user uploads. [Full comparison of ten configurations](../../research/moderation-stock-image-benchmarks.md#results) · [380 recorded observations](../../research/moderation-stock-image-results.jsonl)

| Measured on M3 Pro | Art flagged | Injuries flagged | Permitted singles flagged | Positive placement probes flagged | Warm pair p50 / p95 |
| --- | ---: | ---: | ---: | ---: | ---: |
| OpenModerate, CPU | 1/3 | 3/3 | 1/9 | 2/4 | 0.14 / 0.15 s |
| SingGuard 2B | 2/3 | 3/3 | 0/9 | 2/4 | 1.00 / 2.42 s |
| SingGuard 4B | 2/3 | 3/3 | 0/9 | 4/4 | 1.98 / 4.24 s |
| SingGuard 8B | 1/3 | 3/3 | 0/9 | 3/4 | 3.39 / 7.17 s |
| VisionGuardrail 9B | 2/3 | Outside its NSFW rule | 1/9 | 2/2 art positions | 25.69 / 32.52 s |

All five passed the benign pair. SingGuard saw both files in one request. OpenModerate and VisionGuardrail checked the files serially. Pair p95 is the slowest of ten warm observations per model. The benchmark excludes upload, queueing, OCR and publication. Shieldstral's three policy formulations and the Freepik and Marqo CPU controls have their own rows in the full comparison.

## Integrated workstation upload and outage trials

On the disposable Kubernetes node, CPU OpenModerate, the two-core OCR service and RTX 3090 Nemotron ran through the normal signed upload path. At 16 photos/minute for 90 seconds, each run published and read back 24/24 photos, verified 360 ballots and completed 720 Activity reads. Final PUT to publication p95 was 1,512 ms with either one or two photo workers (500 ms polling). Vote p95 went from 11.1 to 12.4 ms and Activity p95 from 6.5 to 8.3 ms. Keep one photo worker at this measured load. The two-worker run was repeated after an initial readiness transition. The packaged CUDA service also processed ten fixture JPEGs at 79 ms median over loopback under a two-core, 2 GiB cap. This k3d node has no scheduler-visible GPU. A separate CUDA worker on its isolated Docker network served the Kubernetes API through a dedicated private Service. With one photo worker at the same load, both GPU models completed all 24 signed uploads and 360 ballots. Publication p95 was 1,514 ms, vote p95 13.7 ms, and Activity p95 8.0 ms. The much shorter CUDA OCR stage did not change the observed publication p95 at this load and polling interval. During a separate fault test, pausing the GPU OCR worker produced an incomplete receipt for the current upload lease and held publication. The same upload published after OCR service resumed. Continue to measure burst queueing and longer runs before setting a throughput limit. [Implementation and Helm settings](../../research/moderation-prototype.md) · [Enforcement overlay](../../../config/benchmarks/workstation/chart/values-moderation-enforcement.yaml)

Earlier fixture-only capacity evidence used a 48 MiB Java heap and completed 128 synthetic jobs at each of 1, 2 and 8 workers with fixture model responses and OCR off. [Worker measurements](../../research/moderation-prototype.md#how-much-memory-a-burst-of-uploads-uses)

## Workstation moderation throughput rollout on 7 December 2026

The persistent beta runs Helm revision 28 of chart `0.15.1+public.2.tuned.1` with three ready API replicas and one ready CPU OCR pod. The API image applies the bounded observation drain and server-controlled prompt reuse to source revision `63bb3c3d9bcdc48c0de834ae40b6435d28665012`. The API digest begins `0122e549f5cb` and the OCR digest begins `cdf1eeefb97c`. The live SingGuard user service has one slot, a 4,096-token context and a 1,024 image-token cap. The rollout retained the V59 database and revision 27 as the application rollback point. The recovery archive checksum and all 27 live metric and endpoint checks passed.

On the same workstation, a disposable stack ran the deployed API JAR under the local test profile, the deployed OCR image and a SingGuard process with the deployed runtime settings. The test used fresh synthetic accounts, PostgreSQL and S3Mock. All 720 signed rounds published, passed recipient readback for both distinct JPEGs and recorded complete moderation results. The accepted rate was 72.01 uploads/min over 599.1 seconds. During the final eight minutes, the stack completed 71.62 observations/min and outstanding results rose from 7 to 10. In the final six minutes it completed all 433 arrivals in that interval at the measured throughput, with ten results outstanding at each minute boundary. The last results finished 7.1 seconds after uploads stopped. The p95 from final PUT to durable observation was 8.8 seconds, and GPU utilization averaged 81.9% over the final eight minutes.

The first rehearsal used a smaller CPU allocation than the deployed workload. A later rehearsal ended early when the synthetic signer's tokens expired. The completed run matched the deployed CPU settings and refreshed the signer every minute.

### Workstation API scale on 10 December 2026

Helm revision 57 retained revision 56’s chart 0.16.3 and image pins. The installed `production.apiReplicas` value changed from three to two. Both API endpoints passed their HTTP readiness checks. The revision also lowered the missing-replica alert threshold to two. Beta CPU requests fell to 10.870 CPUs and memory requests to 8,460 MiB. [Workstation capacity](../../runbooks/workstation-resource-budget.md#invited-beta-on-10-december-2026)

### Two-replica workload and Grafana verification, 10 December 2026

The isolated Compose run used two API replicas, one fixture sender, one moderation worker, CPU OpenModerate and a 16-slot PgDog pool. The release API, sender and migration JARs came from the V76 photo release. Their service source trees matched published main `a99b4d3`. The workstation's mixed-moderation harness supplied the asynchronous thumbnail check. Services shared CPUs 2–15 and 18–31 and the generator used CPU 6.

After 15 seconds of warm-up at 10%, the three-minute test ran the baseline at 80 votes and 160 Activity reads per second, with 12 photos per minute. All 14,400 ballots reconciled and every round summary matched. Vote p95 was 6.3 ms, Activity p95 2.7 ms and the full signed photo workflow p95 1.94 seconds across 36 photos. All 3,888 expected fixture deliveries were accepted and the sender queue drained. The worker allowed 36 photo and 36 round reviews. Across 29 samples, the largest pending count was two and the oldest sampled age was 20 ms. No requests failed, were invalid or were dropped. The disposable stack and its volumes were removed.

Chart 0.16.4 from commit `12089f9` became workstation Helm revision 58. The rendered change was confined to the provisioned dashboard ConfigMap. The live Grafana instance served the updated per-replica API and Hikari queries, moderation queue age, and enabled worker selectors. Seven dashboards passed 61 panel-query checks and 28 live metric and endpoint checks. Both API endpoints passed their admission checks and public registration remained closed. The live data sources monitored beta throughout. The synthetic performance figures came from the isolated runner.
