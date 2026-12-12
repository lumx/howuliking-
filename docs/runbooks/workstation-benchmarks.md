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

## Compare OCR and SingGuard

Use the [inference benchmark](../../backend/src/test/java/app/howuliking/media/MediaInferenceBenchmark.java) in a disposable Linux environment. It exercises both model endpoints with the same JPEG, production prompt and verdict parser. It does not publish photos. Use isolated loopback listeners and a new trial key. Never point the runner at a persistent service.

1. Prepare an absolute `INFERENCE_FIXTURES` directory with a private `api-key` file, at least two distinct synthetic prepared JPEGs and `labels.json`. Use a varied, balanced holdout for qualification. Each entry has a relative file name, an expected `allow`, `sexual_activity` or `gore` verdict and an exact expected OCR transcription. Use an empty string for no text.
2. Start a separate copy of the [pinned SingGuard runtime](application-chart.md#invited-workstation-media) with the trial key, `--host 127.0.0.1 --port 19443` and the [baseline flags](../../config/workstation/howuliking-visual-shadow.service). Use a dedicated test GPU window. Run the candidate PP-OCRv5 CPU image with its port 8090 mapped to loopback 18090. For two independent OCR engines map a second copy to loopback 18091. Keep the aggregate CPU budget fixed.
3. Run each rate for ten minutes. The runner warms the engines first and caps concurrency at four image pairs. It reports aggregate p95, completion, dropped work, exact matches and mean reused prompt tokens when available. A negative mean indicates missing timing data. Incomplete or dropped checks fail the trial. Compare matches separately for each labelled class and reject regressions.

```json
[
  {"file":"plain.jpg","verdict":"allow","text":""},
  {"file":"caption.jpg","verdict":"allow","text":"sample"}
]
```

```sh
for rate in 72 120 180; do
  backend/mvnw -B -ntp -pl backend -am test -Dsurefire.failIfNoSpecifiedTests=false \
    -Dtest=MediaInferenceBenchmark -Dinference.rate="$rate" -Dinference.seconds=600 \
    -Dinference.ocrSlots=1 -Dinference.tokens=48 || exit 1
done
```

Change one setting per trial. Start with `OCR_INTRA_OP_THREADS=2` and compare 1 and 3. Compare two single-threaded containers with `-Dinference.ocrSlots=2`. For SingGuard verify Flash Attention selection, then compare `-fa on`, `-ctk q8_0 -ctv q8_0`, `-c 8192 -np 2` to retain the per-slot context, `--image-max-tokens 768` and `-Dinference.tokens=32` separately. Sample GPU memory and utilization on the isolated device with `nvidia-smi --query-gpu=memory.used,utilization.gpu --format=csv -l 1`. Record the model and runtime revisions, peak memory, throughput and accuracy before considering a rollout.

Repeat the signed upload trial above with `--derived-thumbnail --uploads-per-minute=72`, then 120 and 180. The signed runner repeats one fixture, so use the varied replay for cache and accuracy comparisons. Monitor photo observation and review dispatch delays separately from publication. Compare the optional `rating.visual.shadow.tokens` and `rating.visual.shadow.inference` meters with provider duration, incomplete outcomes and queue age.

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
