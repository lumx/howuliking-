# Workstation release and moderation evidence

[Full record at 3d6a930](https://github.com/lumx/howuliking-/blob/3d6a930a3177f7632196e9161021f1110ad711e8/docs/adr/done/workstation-release-evidence.md) includes the detailed checks and supporting evidence. Use the [operator guides](../../runbooks/README.md) for current procedures.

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
