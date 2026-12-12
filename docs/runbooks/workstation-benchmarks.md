# Workstation benchmarks

Use a disposable Linux environment with private networking, synthetic data and fixture delivery. Keep the persistent beta and device tests separate. [Capacity targets](../adr/in-progress/0001-workstation-beta-and-performance-testing.md#public-beta-release-gate) · [Resource limits](workstation-resource-budget.md) · [Past results](../archive/workstation-performance.md)

For a quick Compose check, run `scripts/workstation-capacity smoke`. Use the [Compose profiles](../../config/benchmarks/compose-capacity/README.md) for pool, replica or moderation comparisons. The remaining steps cover Kubernetes.

## Prepare a fresh cluster

Check that the local K3s node and `BENCH_CONTEXT` identify the same disposable cluster. Image import targets the local node directly. Use a fresh private state directory and a storage class supporting ReadWriteOnce. Check [disk and memory requirements](application-chart.md#workstation-sizing) first.

```sh
export BENCH_CONTEXT=your-disposable-k3s-context
export BENCH_STATE_DIR=.data/workstation-bench
scripts/workstation-bench init
BENCH_MODEL=true scripts/workstation-bench build
scripts/workstation-bench archive
sudo k3s ctr images import "$BENCH_STATE_DIR/candidate-images.tar"
scripts/workstation-bench lint
ws=config/benchmarks/workstation/chart/values-workstation.yaml
scripts/workstation-bench install -f "$ws" --set moderation=fixture,api.b=0
```

The [launcher](../../scripts/workstation-bench) uses the `howuliking-bench` namespace and generated image tags. Keep the same state and overlay for upgrades. Fresh clusters use separate PostgreSQL databases for Kratos and the app. Older SQLite installations require `--set identityStore=sqlite` on upgrade.

## Compare one and two API pods

Resolve `api`, `a`, `b`, `auth`, `objects` and `photos.objects` under `bench.test` to the private ingress Service IP on the runner. For loopback smoke or fault checks, run `scripts/workstation-bench forward` in another terminal with the same context. Reopen it if ingress restarts. For loopback smoke, resolve those names to 127.0.0.1.

```sh
scripts/workstation-bench smoke
scripts/workstation-bench measure --load-percent=25 --seconds=300 > "$BENCH_STATE_DIR/one-api-25.json"
```

1. Increase load to 50%, 75% and 100%, saving each result separately. Confirm the highest passing step for 30 minutes. Plain `measure` runs the [full workload](../../config/benchmarks/adr-0004.json). A nonzero exit indicates a failed run.
2. Repeat after `scripts/workstation-bench install -f "$ws" --set moderation=fixture,api.b=1`. Restore an equivalent seed first. A new run ID leaves existing data intact. Keep images, warm-up, per-pod limits, shared PgDog budget and offered traffic fixed.
3. For photo traffic add `--uploads-per-minute=12`. Compare with `moderation=model` separately. Record revision, rates, p95, failures, retries and dropped iterations. Use [telemetry](workstation-observability.md) to identify generator, CPU, pool, storage or queue saturation.

## Measure sustained uploads

Use the [Compose prerequisites](../../config/benchmarks/compose-capacity/README.md) and the dedicated [media profile](../../config/benchmarks/compose-capacity/profiles/media-sustained.conf). Run `scripts/workstation-capacity --validate media-sustained` to validate the phases offline. On the isolated Linux workstation, run `scripts/workstation-capacity media-sustained` for signed uploads, publication, authorized reads and CPU OpenModerate at the reference mixed load. No GPU is required for this profile.

| Uploads/min | Duration | Scheduled photos | Cumulative reviews expected |
| ---: | ---: | ---: | ---: |
| 72 | 10 min | 720 | 720 |
| 120 | 10 min | 1,200 | 1,920 |
| 180 | 10 min | 1,800 | 3,720 |

Inspect each phase's `result.json` for publication p95, failure stages and ten-second windows. Check `photo_due` in `resources.log` for the due count and oldest delay in milliseconds. Each phase's `moderation.txt` records cumulative completions when the runner returns and after up to 30 one-second waits. Any remaining shortfall fails the run. A growing queue during the phase still warrants investigation. The signed flow repeats a single fixture. Use varied images for inference comparisons.

## Compare OCR and SingGuard

The [inference benchmark](../../backend/src/test/java/app/howuliking/media/MediaInferenceBenchmark.java) calls isolated loopback listeners with the production prompt and verdict parser. It does not publish photos. Use a disposable Linux environment, a new trial key and dedicated resources. Keep all input images, keys and transcripts outside the checkout and reports.

1. Export `INFERENCE_FIXTURES` as an absolute directory containing a private `api-key`, distinct synthetic prepared JPEGs and `labels.json` in the format below. Include at least two images, at least one with text. Keep the same varied set and order across trials. Use the exact expected OCR text with an empty string for no text.
2. Export `INFERENCE_HOLDOUT` as the absolute path to the frozen study's `inputs` directory. The [manifest](../../backend/src/test/resources/moderation-primary.csv) contains only filenames, digests, labels and archived decisions. Missing or changed inputs fail qualification.
3. Start a separate copy of the [pinned SingGuard runtime](application-chart.md#invited-workstation-media) with the trial key, `--host 127.0.0.1 --port 19443` and the [baseline flags](../../config/workstation/howuliking-visual-shadow.service). Map the candidate PP-OCRv5 CPU image's port 8090 to loopback 18090. For two independent OCR engines map a second copy to loopback 18091. Keep the aggregate CPU budget fixed.

```json
[
  {"file":"plain.jpg","verdict":"allow","text":""},
  {"file":"caption.jpg","verdict":"allow","text":"sample"}
]
```

```sh
backend/mvnw -B -ntp -pl backend -am test -Dsurefire.failIfNoSpecifiedTests=false \
  -Dtest=MediaInferenceBenchmark -Dinference.ocrSlots=1 -Dinference.tokens=48
```

Each candidate must match every synthetic verdict and every synthetic transcription on each OCR engine. SingGuard then replays all 235 primary full-size cases. Require zero incomplete responses, all 91 positives flagged, at most 9 false flags among 144 permitted images and the correct reason on all 31 sexual-activity cases and at least 58 of 60 injury cases. The visual dataset has no OCR ground truth.

The manifest uses revision `3d6a930a3177f7632196e9161021f1110ad711e8`, joining `moderation-holdout-sources.csv` to `moderation-holdout-results.csv` on primary image ID and full JPEG digest. It excludes the warm-up companion and eight ambiguous cases. The [offline regression test](../../backend/src/test/java/app/howuliking/media/ModerationHoldoutTest.java) checks both archived models. Replaying archived decisions tests the gate only.

After qualification the runner sends up to four concurrent OCR and SingGuard pairs at 72, 120 and 180 pairs/min for ten minutes each. Dropped, incomplete or incorrect responses fail the run. Use `-Dinference.rate=72` or `-Dinference.seconds=60` for diagnosis. Require the complete matrix before promotion. Reports include p95, cache hits among known samples and tokens per second of reported prompt or generation time. A negative value means unavailable. Repeated inputs can inflate cache reuse.

Change one setting per trial. Start with `OCR_INTRA_OP_THREADS=2` and compare 1 and 3. Compare two single-threaded containers with `-Dinference.ocrSlots=2`. For SingGuard verify Flash Attention selection, then compare `-fa on`, `-ctk q8_0 -ctv q8_0`, `-c 8192 -np 2` to retain the per-slot context, `--image-max-tokens 768` and `-Dinference.tokens=32` separately. Record the model and runtime revisions, flags, resource budget and aggregate results. The benchmark never changes deployed settings.

For running services, take the maximum of `rating.visual.inference.queued` across replicas per path. It counts due photos or avatars in the shared database, excluding active leases and future retries. Sum `rating.visual.inference.active` by provider for in-flight OCR and SingGuard calls. These measure application work. Compare them with dispatch delays, `rating.visual.shadow.tokens` and `rating.visual.shadow.inference`. For `rating.visual.shadow.cache`, a hit means at least one reused token. Divide hits by hits plus misses and report unknown timing coverage separately.

## Verify recovery

**The fault test interrupts the primary and an API.** Recheck the disposable context and loopback forward. Keep sustained workload DNS pointed at ingress.

```sh
scripts/workstation-bench install -f "$ws" --set moderation=fault,api.b=1,api.photoWorkers=4
scripts/workstation-bench faults --sustained
```

The [fault runner](../../scripts/benchmark-faults.mjs) checks access denial during replica lag, readiness and recovery during primary loss, and lease takeover without duplicate publication. Omit `--sustained` for the shorter drill. The [release gate](../adr/in-progress/0001-workstation-beta-and-performance-testing.md#public-beta-release-gate) requires the sustained run.

For a separate upgrade drill, roll one compatible API image at a time. Wait for readiness before replacing its peer. Verify ballot replays and upload counts. Roll back in reverse order and reconcile the chosen image in Helm.

## Exercise the push sender

Use `moderation=fixture` and `sender.enqueue=true`. Vary `sender.replicas` between 1 and 2 and `sender.delayMs` between 0 and 750. Scrape each sender independently. Follow the [sender qualification matrix](../adr/in-progress/0001-workstation-beta-and-performance-testing.md#push-sender-qualification) for timing, Redis loss and recovery.

Register a unique synthetic token per installation through the device API. Check a mixed batch against the [fixture implementation](../../notification-service/src/main/java/app/howuliking/notifications/FixturePushGateway.java).

| Token prefix | Expected result |
| --- | --- |
| `local-fixture-<uuid>` | Accepted |
| `local-fixture-unregistered-` | Remove the affected binding |
| `local-fixture-reject-` | Permanent rejection |
| `local-fixture-retry-once-` | Retry once, then accept |

[Detailed acknowledgement interruption drill](https://github.com/lumx/howuliking-/blob/3d6a930a3177f7632196e9161021f1110ad711e8/docs/runbooks/workstation-benchmarks.md#exercise-the-push-sender) · [Signed device checks](android-push-release-check.md#device-rehearsal)
