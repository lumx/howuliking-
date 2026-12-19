# Workstation release and moderation evidence

[Full record at 3d6a930](https://github.com/lumx/howuliking-/blob/3d6a930a3177f7632196e9161021f1110ad711e8/docs/adr/done/workstation-release-evidence.md) includes the detailed checks and supporting evidence. Use the [operator guides](../../runbooks/README.md) for current procedures.

## Invited beta on 19 December 2026

Helm revision 84 deployed [7541b16](https://github.com/lumx/howuliking-/commit/7541b16997f5063538f86ad586deb782dfd2ba63) with chart 0.17.4. The API, migration runner and both privacy deployments use verified image digests. Trivy’s 19 December database found 123 medium and three low findings per image, with none rated high or critical. The upload webhook remains off.

The encrypted backup passed its checksum and archive read before migration. Flyway applied V92 on the primary. The shared runtime role executed the new function and the refresh queue was empty. Revision 83 remains the application rollback target against V92.

Both API replicas and both privacy workers were ready. The installed changes matched the reviewed chart. All 60 live checks, four admission metrics, public route restrictions and reviewer isolation passed. Registration stayed closed. Some idle dashboard filters had no samples.

[Android 0.1.40, build 43](https://github.com/lumx/howuliking-/commit/c581ea2fbb7eaa2331a4b8320627486970972ea0) passed [CI](https://github.com/lumx/howuliking-/actions/runs/50526790455) and the workstation release checks. The existing emulator started on build 41. The archived build 42 was installed first, then build 43 preserved the installation and opened the signed-in home screen after dismissing the terms prompt. The installed bytes and private downloads matched the signed APK and checksum. Physical device push delivery and native iOS were not tested.

## Invited beta on 18 December 2026

Helm revision 83 deployed [4602663](https://github.com/lumx/howuliking-/commit/460266377cd7713d884326c8a0cc04c697114823) with chart 0.17.3+beta.apk38.1. The site package retained revision 82’s Redis certificate annotation and ExternalSecret retention policy. The rollback target is revision 82. The only application image change was the API at `sha256:2fc0eeb3f52cd4e047f9b9a24ed9ab0f990e4947d84482aca5ab34efbe82cfc1`. Trivy’s 17 December database reported 111 medium, three low and no high or critical findings.

Both API replicas were ready with zero restarts and all four admission metrics. Reviewer isolation and closed registration passed. OpenBao and 14 synchronized credentials passed. Grafana initially served the previous overview queries. After the dashboard refresh, all 60 live checks passed. Some filters had no samples. The [signed Android release](../../releases/README.md#workstation-artifacts) reached the Terms of Use screen.

## V2 template publication fixes on 17 December 2026

Helm revision 80 deployed the API from [122639e](https://github.com/lumx/howuliking-/commit/122639e1f15ee7f03ee43d08c22ae1e8358eef9a) on the revision 79 chart. The rendered change was limited to the API digest `sha256:d0a55018890aace1a51a7f4528221ff897b24b28b0e224c39f300b370fead649`. Only TemplateService changed in the unpacked application, including nested project libraries. The image scan reported no high or critical findings, 111 medium and three low. Both replicas were ready without restarts. V91 remained current. The subscriptions login retained five readable columns for readiness. Firebase remained active.

The workstation passed 354 backend and 65 notification tests, mobile verification, moderation, wire examples and release checks. Benchmarks were excluded. All 58 live checks passed, including verification of the private dashboards, with some idle or missing push samples. Both API replicas reported fresh admission metrics. Reviewer isolation, closed registration, the Android signing association and all eight anonymous denial probes passed.

The signed workstation APK **0.1.33 (36)** from the same source passed signer, Firebase, HTTPS origin, mobile source and native architecture checks against archived build 35 and installed build 34. Its SHA-256 is `382585d4ab2ffcdaea55cc8023e31c82295cca684b8ac25f6b888bed87dceebf`. The emulator upgraded in place from build 34, preserved its first installation time and opened the updated Terms of Use dialog. No terms were accepted. Physical push delivery and use beyond that dialog remain unverified.

## V2 observability on 17 December 2026

Helm revision 79 updated the API image and Alloy log filter on the invited workstation. Only the tested `RequestDiagnostics` and `ApiRetention` classes changed inside the revision 76 application archive. The first replacement pod could not read the archive as UID 10001. Both original replicas remained ready. Revision 78 rolled back the failed attempt. After correcting file permissions and checking the Spring Boot archive as the runtime user, both replacement replicas ran digest `sha256:a14b4f4a269138e9454458fd8d9fa0359a2a3348c6bcac55600c1d371b917ef0` with zero restarts. Trivy’s 17 December database reported no high or critical findings, 111 medium and three low.

Grafana executed 152 queries across six dashboards. Some filters had no samples, including slow requests and push delivery timings. All 58 live checks passed after the retired scrape targets expired. OpenBao and 14 credentials were healthy. Loki showed fresh Umami statuses and all 40 anonymous v1 and v2 probe completions with matching request and trace IDs. Four sampled traces were retrieved through Grafana. No alerts were firing. The installed Alloy filter passed positive and negative retention fixtures. Admission overload and database failures were tested locally to avoid disrupting beta.

## V2 API cutover on 17 December 2026

Helm revision 76 updated only the API image on the workstation beta. Both replicas matched the scanned digest `sha256:031b1baff9bab816a62b39a76eca7e049c80ffe97109761ac76143cd28307791` and became ready without restarts. Flyway remained at V91. The scanner reported no high or critical findings, 111 medium and three low. The [client migration and rollback guide](../../runbooks/application-chart.md#v2-api-cutover) covers the 12 retired operations and the separate unpaged reviewer list.

On the working tree based on `1b7dc19`, 351 backend and 65 notification tests passed alongside contract generation, mobile, moderation and release checks. Benchmarks were excluded. On beta, five retained reads and all three V2 edits returned 401 with request IDs for anonymous requests. Reviewer routing and the 58 live metric and endpoint checks passed. After the first scrape, all four admission metrics passed on both replicas. Some dashboard filters had no samples. Authenticated edits used synthetic fixtures. This rollout did not distribute signed clients or verify device delivery.

## Primary V2 backend on 17 December 2026

The invited workstation beta now uses **Helm revision 75 and Flyway V91** on the existing primary. Revision 74 deployed the migration, API, sender and privacy workers from the working tree based on `1b7dc19`. Revision 75 updated the Nginx routing template and ingress checksum on chart `0.17.2+beta.infrastructure.2`. Other site values, closed registration, reviewer Access, Redis TLS, authentication and private observability remained in place.

Before the cutover the synthetic V81 restore advanced through V90 to V91. With old writers stopped, the encrypted local V90 application archive passed its checksum and decrypted catalog checks. The transactional migration preserved ordered question, interaction and template revision fingerprints, counts of accounts, rounds, ballots, scores, media and exports, and the expected count of issued download hashes. The application catalog went from 65 to 60 tables and from 224 to 212 indexes. No failed migration or invalid index remained. The obsolete subscription markers were derived cache state. Pending delivery queues were empty. [Migration and recovery](../../runbooks/workstation-postgres.md#template-interaction-reads)

The four scanned Linux amd64 images matched their deployed digests. Trivy 0.76.2 with the 17 December 07:10 UTC database reported zero critical or high, 111 medium and three low findings per image with Ubuntu and Java inventories. The private release archive contains the full reports, digests and checksums. Two API replicas, the sender and both privacy workers became ready without restarts.

The first live V2 probe returned 404 at the ingress. After the routing fix, the three V2 edit paths and five V1 reads rejected unauthenticated callers with 401. Unlisted V2 paths stayed closed. Reviewer isolation, all six public pages, closed admission, fresh metrics for both replicas, 14 credential syncs and 58 live checks passed. Six dashboards executed 152 queries. Some filters had no samples. Functional verification passed for 351 backend and 65 notification tests, mobile, moderation, wire examples, the edge fixture and release checks. No benchmark was run. Signed-in edits ran against synthetic databases. This release did not distribute a new mobile build or verify push delivery on devices.

**Recovery boundary.** Revision 73 and earlier writers cannot run on V91. Revision 74 has compatible storage but lacks the public V2 ingress paths. Keep the revision 75 routing fix when rolling forward.

## V90 workstation beta on 17 December 2026

The invited k3d beta moved from Helm revision 71 and Flyway V81 to **revision 73 and V90**. The build used the working tree based on `1b7dc19`. The deployed chart stayed at `0.17.2+beta.infrastructure.1` to preserve the installed ingress, Redis and monitoring changes. Only the API, migration runner, notification service and shared privacy worker image pins changed. The V1 schema and closed admission remain in use. V90.1 belongs to the isolated rewrite.

Before migration, the encrypted local application archive passed its checksum and decrypted catalog checks. The V81 synthetic restore exercise covered the upgrade path. The direct-primary job applied V82–V90. The runtime role has read-only access to the interaction view. Save, favourite and rating totals matched the original tables with no duplicate interaction keys. API and sender roles could read Activity. No failed migration or invalid application index remained.

Trivy 0.76.2 with the 17 December 07:10 UTC database found high-severity issues in Pebble and shadow utilities. Removing those unused tools and rescanning the four final Linux amd64 images left zero critical, zero high, 111 medium and three low findings per image with Ubuntu and Java inventories. The private release archive contains the full digests, scans and checksums.

Revision 72 exposed a missing release-only fix when Cloudflare rewrote three email actions. Revision 73 restored the template exclusion and regression test. All six pages, closed admission, reviewer isolation, five unauthorized API reads, 14 credential syncs, both API replicas, both privacy workers and the sender passed. Six dashboards executed 152 queries with some idle or missing series. All 58 live checks passed. Both API replicas reported all four admission metrics after a fresh scrape. The focused backend and release checks passed. Signed-in writes, device delivery, interactive reviewer login and capacity testing were outside this deployment.

While the site was on V90, revision 71 could use the forward migrations and view. That rollback ceased to be safe at V91. Revision 72 lacks the email fix. Preserve current consent and erasure state during any [disaster recovery](../../runbooks/umami.md).

## OpenBao recovery on 17 December 2026

The Docker and containerd packages updated on 16 December before the beta node stopped at 21:17 UTC during a Docker restart. The Fedora host stayed up. The OpenBao process started at 21:18 UTC with its existing Raft storage and Shamir seal. The store became unavailable and 14 credential syncs failed. The incident preceded revisions 70 and 71.

On revision 71 the workstation operator helper unsealed the existing member. The store validated and all 14 ExternalSecrets refreshed between 00:52:30 and 00:52:32 UTC on 17 December. All 14 refreshed again between 00:57:30 and 00:57:32 UTC on the normal five-minute cycle. Cluster verification and 58 live Grafana health checks passed. Prometheus stopped firing the 15 related alerts and Alertmanager reported zero active alerts. No credential rotation or workload restart was needed. [Restart recovery](../../runbooks/production-secrets.md#restart-recovery)

The follow-up monitoring candidate adds a private member check beside the client Service check. The server-side dry run against revision 71 changed two ConfigMaps and the Prometheus and blackbox exporter deployments. Offline HTTPS fixtures covered 200, 501 and 503 responses. Rule fixtures verified a single OpenBao incident during a cascade and a separate credential alert if failures persist after recovery. These checks do not constitute a live rollout. [Monitoring changes](../../runbooks/workstation-observability.md#openbao-and-credential-health)

## Beta infrastructure on 17 December 2026

Revision 71 added one Infrastructure dashboard, expanded API and database diagnostics and extended the numeric Nginx logs with timings, byte counts, active connections and limiter state. The candidate used revision 70 with monitoring and origin changes from the working tree at `1b7dc19`. The server dry run changed only the two monitoring ConfigMaps, the origin template and the Prometheus, Grafana, Alloy and ingress deployments. No app image or schema changed. Revision 70 is the previous Helm configuration.

Grafana served six boards and 152 query executions. All 24 scrape targets responded. Once distinct samples arrived, all 30 Infrastructure panels had data, including the seven beta Docker containers, 25 pods, hardware sensors and Helm history. The sampled log-to-trace lookup and the revision annotation query returned results. Idle error, limiter and slow-request queries could be checked for execution only. The existing OpenBao and credential synchronization failures remained visible. [Infrastructure operation](../../runbooks/workstation-observability.md#infrastructure-on-the-existing-beta)

## Grafana consolidation on 17 December 2026

Beta revision 70 used chart `0.17.2+beta.observability.1` based on revision 69 and the monitoring changes in the working tree at `1b7dc19`. The server dry run changed only two monitoring ConfigMaps and the Grafana and Alloy deployments. The upgrade skipped migration hooks and retained the deployed image pins and Redis annotations. Revision 69 is the previous monitoring configuration.

Grafana 13.4.0 served five dashboards and 97 query executions. All 23 scrape targets responded. Some filters had no traffic. Through Grafana, Loki matched 16 anonymous API denials by request and trace ID. Tempo returned a sampled trace and the reverse query found its log. All three Umami services reported state, expiry completions were visible, and the private heartbeat returned 200. The signed-out dashboard redirected to Access. Owner browser access was not tested.

The full check also surfaced a pre-existing sealed OpenBao member and failed credential synchronization dating to 16 December. Repeat the cluster and Grafana checks after custodian recovery. [Monitoring guide](../../runbooks/workstation-observability.md#cloudflare-access)

## Dashboard route recovery on 12 December 2026

Invited beta Helm revision 58 omitted the dashboard Access values. Nginx returned 404 for the Grafana hostname while Grafana was healthy and signed-out traffic still reached Cloudflare Access. Revision 59 restored the Grafana, Alertmanager and GlitchTip virtual hosts using the saved site values on chart 0.16.4 with the same image pins. The origin returned 403 for all three hosts without an Access assertion, and Grafana returned 401 for an invalid assertion. Signed-out requests to all three dashboard hostnames reached Cloudflare Access.

Grafana could reach the private Loki, Tempo and Prometheus readiness endpoints. Umami uses a separate Compose proxy. Its private heartbeat returned 200, the Cloudflare hostname redirected to Access, and the proxy denied unsigned requests. API and identity discovery responded successfully, and signed-out moderation redirected to Access. The owner browser session remains to be verified. [Access verification](../../runbooks/workstation-observability.md#cloudflare-access)

## Photo storage cleanup on 10 December 2026

The invited beta deployed `b10a623` in Helm revision 56 with Flyway V76. Revision 57 retained the scanned images. The encrypted pre-migration archive passed checksum and decryption checks and contained 604 entries. The API runtime role had SELECT and UPDATE on the sweep cursor. A live Prometheus scrape recorded successful approved-object listings, and admission checks passed on both ready API pods in revision 57. Public registration remained closed.

Before adding synthetic probes, the inventory matched all 22 photo objects and both export archives to database records. Both buckets reported unversioned storage. The enabled lifecycle rules covered photos under `staging/` after two days and the dedicated export bucket after seven days. The workstation recorded a successful initial read of one synthetic object in each bucket and scheduled twice-daily expiry observations through 21 December. The initial reads establish the baseline for the later expiry checks.

## Workstation API scale on 10 December 2026

Revision 57 reduced the installed API count from three to two and retained chart 0.16.3 and the image pins.

## Browser moderation qualification on 8 December 2026

On 8 December the workstation passed 216 backend tests and exercised the browser against a disposable database. Release `07e4e4b` advanced the invited site to revision 33.

## Parallel photo moderation rollout on 7 December 2026

The persistent site advanced from revision 31 to 32. The comparison below used a separate synthetic stack.

## OCR CPU headroom rollout on 7 December 2026

Revision 31 raised the OCR CPU limit from two to three. A synthetic JPEG returned the expected text.

## Parallel OCR and SingGuard soak

With three workers, one GPU slot and 72 signed uploads/minute for ten minutes, parallel checks reduced moderation p95 from 50.35 to 2.93 seconds. Pending work stayed at three instead of growing from eight to 59. Each trial verified 720 uploads under the former two-image policy.

## Signed Android photo resize

A disposable Android release-mode build used the debug key. A synthetic host picked a 1,920 × 1,080 JPEG and submitted it through the normal app flow. See the [current media contract](../../media.md).

## HDD logging and tracing rollout on 7 December 2026

The persistent beta advanced from revision 28 to 30. The original measurements include a rejected batch containing old Redis logs. See [log recovery](../../runbooks/workstation-observability.md#log-delivery-and-recovery-on-the-hdd).

## Private beta security closeout on 7 December 2026

Revision 27 passed the V59 rollout checks, local recovery and signed Android emulator smoke. Independent storage recovery and handset qualification remained separate checks.

## Local recovery rehearsal on 7 December 2026

An isolated PostgreSQL 17 restore preserved both databases and V59 migration history. All 14 approved photo objects matched after retrieval from a separate SeaweedFS instance.

## Database, release and APK preparation on the Mac

The signed dual-ABI workstation build reached the invited email field on a fresh arm64 emulator.

## Store profile and admission rehearsal

The EAS resolver selected production identities and store distribution. Expo resolved all five profiles. [Store promotion](../todo/0014-promote-the-running-workstation.md) covers the signed candidate.

## Fedora workstation evidence, 28 November 2026

The persistent release used the k3d beta context and namespace. Recheck the installed state before choosing an upgrade or rollback.

## MacBook and workstation latency

The comparison used identical image IDs on an M3 Pro and the Ryzen workstation. See the [matched results](0015-private-beta-moderation.md#earlier-comparison-of-main-images-and-thumbnails).

## Larger image moderation model measurements

The Mac experiment used SingGuard 4B as a baseline. The [invited policy](0015-private-beta-moderation.md) uses 8B for observation.

## Integrated workstation upload and outage trials

The synthetic trial exercised CPU OpenModerate, OCR and the historical GPU text classifier through signed uploads. The results describe the earlier enforcement experiment.
