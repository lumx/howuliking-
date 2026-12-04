# Workstation release and moderation evidence

These dated records cover the Mac, the disposable workstation benchmark, and the persistent private installation. Each environment has its own credentials, workloads, and acceptance criteria. The sections below identify where each check ran. Current release work belongs to [commissioning](0013-workstation-acceptance-and-store-review.md), [store promotion](../todo/0014-promote-the-running-workstation.md) and [moderation](0015-private-beta-moderation.md). The [Mac preparation record](0012-workstation-invited-release.md) contains the original bundle and APK checks.

## Android 0.1.6 and template rankings on 2 December 2026

The signed Android candidate is build 7. Both Android architectures passed package verification against the signed 0.1.5 candidate. The APK digest is `4589be0c7a7bb6b310633254a637fccc5c7b23f1dc2bb3ae659a6dfc924923cf`. Mobile type checking, 39 mobile test files, 133 API tests and 37 sender tests passed.

Helm revision 21 replaced the API on the existing private beta chart. The deployed image matched all 233 application classes from the tested build. No migration was required at V55. The beta API role already had SELECT on `howuliking.template_rankings` and needed MAINTAIN to run its scheduled refresh. After applying the view-specific grant to the site's runtime role, a concurrent refresh succeeded under that role and the scheduler advanced its due time. For other installations, check the deployed role against the [workstation database grants](../../../scripts/workstation-db).

The signed-in emulator loaded Discover and Most used after relaunch. Both the public checks and the cluster's 27 metric and endpoint checks passed. In a separate PostgreSQL test with 100,001 synthetic listings, first-page and cursor-page selection each used the partial use-count index with zero heap fetches. This measures the ranking key lookup only.

## Android 0.1.4 and round completion on 2 December 2026

The signed workstation APK is `com.howuliking.app.dev` version 0.1.4, Android build 5. Its SHA-256 is `c9aaf70b0f994e91b2d8f89eedfcc1e26e01236202fe294361f39d0d3ac99679`. The release verifier checked the source hash, Firebase registration, both Android architectures and upgrade compatibility with the signed 0.1.3 APK. Installing it over 0.1.2 on the saved workstation emulator preserved the original installation time and opened the signed-in Home screen. The installed app displayed its haptic controls and loaded the expanded template tags from the live API.

The application database backup passed its archive inventory and checksum checks at V53. On the existing `0.15.1+public.1` chart, revision 19 applied V54 and V55 and replaced the sender while the previous API still served requests. After the new sender became ready and the old API pods drained, revision 20 recorded the updated API. PostgreSQL reported V55 and 26 active template tags. All 27 cluster metric and endpoint checks passed, as did the public Android association, identity and closed-admission checks.

Before rollout, all 39 mobile test files, 133 API tests and 37 sender tests passed. The emulator verified the UI and authenticated directory. Physical vibration strength, final-vote tray delivery on this candidate and iOS signing remain open. [Phone rehearsal](../../runbooks/extended-device-rehearsal.md#haptic-feedback-on-a-phone)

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

At revision 4 the persistent site still needed retained media and observability storage. Both were commissioned at revision 5. Revision 8 added SeaweedFS’s private volume RPC port; a signed public staging PUT was read back byte-for-byte and public reads and unsigned writes were denied. A signed mobile upload and vote with delivered beta email and an off-host restore remain release checks. Repeat the mixed run at sustained load and review independent labels before opening photo sharing to testers. [Commissioning procedure](0013-workstation-acceptance-and-store-review.md)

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

Nemotron made the same 46 decisions on both hosts, including the same benign challenge refusal. All 22 generated OCR fixture names matched, but 12 image hashes differed. Across the full generated set, each host transcribed 13/22 exactly with Tesseract and 22/22 with PP-OCRv5 on the first pass. SingGuard flagged one additional explicit artwork on the workstation in both passes. Its six pair timings per host cannot establish a production tail latency. The full-pipeline Mac run used different OCR, timing boundaries and workload from the workstation upload rehearsal. A matched end-to-end hardware comparison remains open. [Mac text results](../../runbooks/moderation-model-results.csv) · [OCR observations](../../runbooks/moderation-ocr-results.jsonl) · [Image observations](../../runbooks/moderation-stock-image-results.jsonl)

### Workstation image and OCR decision, 28 November 2026

On the Ryzen 9 5950X and stock RTX 3090, we replayed the same 22 labeled posts with OpenModerate and a single Nemotron Q4_K_M slot. Each post has a detail image and an independently framed thumbnail. Three placement controls and one input-budget case run separately. Times below cover the warm pipeline call, including OCR, image checks and the contextual decision. Storage, worker queueing and database commits are outside this timer. [Per-post decisions, image hashes and timings](../../runbooks/moderation-workstation-image-policy.csv)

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
| Can one call return image, OCR and text outcomes? | On 22 labelled posts, the generic Gemma pipeline flagged 10/11 harmful posts in 1.14 s median on the first pass. A four-field vision call flagged 5/11 in 4.09 s. Asking explicitly for transcription improved exact reads to 7/9 cards but flagged 0/11 harmful posts. | Keep independent stage outcomes so a transcription success, policy miss or provider failure can be diagnosed separately. [Paired comparison](../../runbooks/moderation-paired-evaluation.md) |
| Does a fine-tuned model change that result? | With the same Nemotron specialist, a single vision verdict caught 10/11 harmful posts with 0/11 benign flags in 3.35 s. The Tesseract pipeline caught 9/11 with 1/11 benign flags in 1.20 s. Vision caught tilted and faint demands and missed small print that the pipeline caught. | Keep the one-call verdict as a comparator. Sampling allowed items as well as vetoes exposes complementary misses. [Matched specialist replay](../../runbooks/moderation-model-selection.md#one-image-and-text-call-versus-the-java-pipeline-with-the-same-specialist) |
| Which text model and runtime? | Nemotron Q4_K_M caught 14/14 harmful English holdout cases with 0/14 benign flags. It caught 9/9 harmful challenge cases and flagged 1/9 benign ones, a person confirming deletion of a private picture. The Java client reproduced all 46 decisions. Horizon and ModernBERT missed severe cases. In a separate same-weight Gemma trial, llama.cpp took 0.74–0.75 s median across two passes and Ollama took 0.97 s. | Use Nemotron through llama.cpp for supervised enforcement. Preserve the false refusal as a regression case. The runtime comparison used Gemma weights. [Text results and 284 observations](../../runbooks/moderation-model-results.csv) · [Runtime experiment](../../runbooks/moderation-prototype.md#text-runtime-comparison) |
| Which OCR and request shape? | CPU PP-OCRv5 recovered all 9 written post cards exactly and caught all 4 OCR-only demands downstream. Tesseract recovered 3/9 and caught 2/4. With two JPEGs, PP-OCRv5 + OpenModerate + the Java text policy took 1.29 s median versus 6.33 s for main-only Nemotron OCR v2 + two-image Nemotron vision. Both caught 11/11 harmful posts and flagged 1/11 benign posts. Main-only OCR missed a thumbnail-only demand on the text path. | Trial CPU PP-OCRv5 on both distinct files. PaddleOCR-VL also recovered the written cards but produced text on the blank control. The Nemotron OCR v2 results used community Core ML ports. Native NVIDIA CUDA and Meta Llama Guard 4 remain unmeasured. [Six OCR arms and two-image experiments](../../runbooks/moderation-ocr-and-two-images.md) · [Machine-readable results](../../runbooks/moderation-ocr-results.jsonl) |
| Which image guard? | Across 15 singles and 5 pair probes, OpenModerate caught 1/3 explicit artworks and 3/3 staged injuries, flagged 1/9 allowed singles and took 0.14 s median per pair. SingGuard 4B caught 2/3 artworks, 3/3 injuries and all four positive placement probes, flagged 0/9 allowed singles and took 1.98 s per pair. The 2B and 8B variants missed thumbnail signals. Shieldstral depended on rule wording. VisionGuardrail flagged an allowed image. Freepik and Marqo each missed all three artworks at the tested threshold. | Keep OpenModerate as the fast gate. Send both images to SingGuard 4B in the next shadow comparison, including examples OpenModerate allowed. Llama Guard 4 and ShieldGemma 2 required checkpoint access unavailable for this run. [Stock benchmark and full timing table](../../runbooks/moderation-stock-image-benchmarks.md) · [380 observations](../../runbooks/moderation-stock-image-results.jsonl) · [Earlier benign controls](../../runbooks/moderation-visual-study.md) |

## Larger image moderation model measurements

**SingGuard 4B was the shadow baseline in this Mac trial.** On the M3 Pro it caught a signal in either position when the preview and main differed. The 8B model missed the preview-only artwork. VisionGuardrail 9B found it, but also flagged a permitted nude sculpture. These counts describe visible signals on three artworks, three staged injuries and nine permitted single images. They do not establish pornography or child-exploitation detection rates on user uploads. [Full comparison of ten configurations](../../runbooks/moderation-stock-image-benchmarks.md#results) · [380 recorded observations](../../runbooks/moderation-stock-image-results.jsonl)

| Measured on M3 Pro | Art flagged | Injuries flagged | Permitted singles flagged | Positive placement probes flagged | Warm pair p50 / p95 |
| --- | ---: | ---: | ---: | ---: | ---: |
| OpenModerate, CPU | 1/3 | 3/3 | 1/9 | 2/4 | 0.14 / 0.15 s |
| SingGuard 2B | 2/3 | 3/3 | 0/9 | 2/4 | 1.00 / 2.42 s |
| SingGuard 4B | 2/3 | 3/3 | 0/9 | 4/4 | 1.98 / 4.24 s |
| SingGuard 8B | 1/3 | 3/3 | 0/9 | 3/4 | 3.39 / 7.17 s |
| VisionGuardrail 9B | 2/3 | Outside its NSFW rule | 1/9 | 2/2 art positions | 25.69 / 32.52 s |

All five passed the benign pair. SingGuard saw both files in one request. OpenModerate and VisionGuardrail checked the files serially. Pair p95 is the slowest of ten warm observations per model. The benchmark excludes upload, queueing, OCR and publication. Shieldstral's three policy formulations and the Freepik and Marqo CPU controls have their own rows in the full comparison.

## Integrated workstation upload and outage trials

On the disposable Kubernetes node, CPU OpenModerate, the two-core OCR service and RTX 3090 Nemotron ran through the normal signed upload path. At 16 photos/minute for 90 seconds, each run published and read back 24/24 photos, verified 360 ballots and completed 720 Activity reads. Final PUT to publication p95 was 1,512 ms with either one or two photo workers (500 ms polling). Vote p95 went from 11.1 to 12.4 ms and Activity p95 from 6.5 to 8.3 ms. Keep one photo worker at this measured load. The two-worker run was repeated after an initial readiness transition. The packaged CUDA service also processed ten fixture JPEGs at 79 ms median over loopback under a two-core, 2 GiB cap. This k3d node has no scheduler-visible GPU. A separate CUDA worker on its isolated Docker network served the Kubernetes API through a dedicated private Service. With one photo worker at the same load, both GPU models completed all 24 signed uploads and 360 ballots. Publication p95 was 1,514 ms, vote p95 13.7 ms, and Activity p95 8.0 ms. The much shorter CUDA OCR stage did not change the observed publication p95 at this load and polling interval. During a separate fault test, pausing the GPU OCR worker produced an incomplete receipt for the current upload lease and held publication. The same upload published after OCR service resumed. Continue to measure burst queueing and longer runs before setting a throughput limit. [Implementation and Helm settings](../../runbooks/moderation-prototype.md) · [Enforcement overlay](../../../config/benchmarks/workstation/chart/values-moderation-enforcement.yaml)

Earlier fixture-only capacity evidence used a 48 MiB Java heap and completed 128 synthetic jobs at each of 1, 2 and 8 workers with fixture model responses and OCR off. [Worker measurements](../../runbooks/moderation-prototype.md#how-much-memory-a-burst-of-uploads-uses)
