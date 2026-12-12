# Workstation resource budget

See the [production tuning record](workstation-production-tuning.md) for the runtime limits inside these container budgets and the mixed-load measurements.

The persistent beta and disposable rehearsal share a Ryzen 9 5950X, 62.7 GiB of usable RAM and one RTX 3090 with 24 GiB of VRAM. Each k3d node advertises 32 logical CPUs and 62.7 GiB allocatable. The two schedulers count the same hardware twice. Budget for the combined load.

## Invited beta on 10 December 2026

At revision 57 (chart 0.16.3), the API had two ready replicas, each requesting 1 CPU and 512 MiB with a 768 MiB memory limit and uncapped CPU. The notification sender had one replica requesting 500m and 256 MiB. Scaling is manual. All beta replicas share one node.

| Kubernetes node | CPU requests | Memory requests |
| --- | ---: | ---: |
| Persistent beta | 10.870 | 8,460 MiB |
| Synthetic rehearsal | 11.475 | 10,380 MiB |
| Combined | 22.345 | 18,840 MiB |

Both nodes run on the same 28 logical CPUs. This leaves 5.655 CPUs above requests before host work. The API rolls with one extra pod and zero unavailable, leaving 4.655 CPUs above requests during an API surge. Simultaneous sender replacement consumes another 500m and 256 MiB. Recheck both nodes before changing replicas or starting concurrent upgrades.

The moderation model requests 4 CPUs and can burst. PP-OCR requests 2 and is capped at 3. The moderation worker requests 100m and is capped at 1 CPU. The privacy and archive workers request 50m each and are capped at 250m and 500m respectively. PostgreSQL requests 250m and 512 MiB with a 2 GiB memory limit. The workstation release sets `production.apiReplicas=2` and alerts when fewer than two API targets are up. Repeat the mixed run when the traffic mix, model, concurrency or replica count changes.

The 10 December isolated Compose test used revision 55 artifacts, one fixture sender, three APIs and CPU OpenModerate. Run `scripts/workstation-capacity mixed-moderation` on disposable data only. At 100% baseline for 180 seconds, the test processed 12 photos per minute. The 14,400 ballots reconciled, all 3,888 expected fixture deliveries were accepted and the sender queue drained. All 36 photos and 36 rounds completed moderation. The 29 queue samples had zero pending reviews. Voting p95 was 7 ms, Activity p95 was 3.2 ms and the full signed photo workflow p95 was 1.25 seconds. The run recorded zero failed, invalid or dropped requests. A separate cold run with the API, sender and worker pinned to four CPUs returned HTTP 503s. These loopback results cover the tested CPU placement and traffic mix. [Benchmark setup](../../config/benchmarks/compose-capacity/README.md)

With the [beta kubeconfig and tools](README.md#existing-persistent-k3d-beta) selected, read each node's **Allocated resources** table. Use the complete node totals to include system and init-container reservations.

```sh
kubectl --context k3d-howuliking-beta describe node k3d-howuliking-beta-server-0
docker exec k3d-howuliking-workstation-server-0 kubectl describe node k3d-howuliking-workstation-server-0
```

## CPU reservation and GPU

Fedora reserves the sibling pairs 0, 1, 16 and 17. Both k3d nodes, the tunnel and SingGuard share CPUs 2–15 and 18–31. Recheck affinity after recreating containers. Kubernetes pod totals exclude host processes, container overhead and GPU memory. SingGuard runs outside Kubernetes with one GPU slot and a 12 GiB host RAM ceiling.

## Per-workload resources

Use the [runtime settings](workstation-production-tuning.md#runtime-settings) and both nodes’ actual reservations. Include the larger of each pod’s regular-container sum and largest ordinary init-container request for each resource. A scheduler reservation and observed use answer different questions.

The [November inventory](https://github.com/lumx/howuliking-/blob/3d6a930a3177f7632196e9161021f1110ad711e8/docs/runbooks/workstation-resource-budget.md#per-workload-resources) records earlier per-container requests, limits, usage and startup jobs. Its one-API totals predate the December rollout.

## Observability and disks

[Monitoring and recovery](workstation-observability.md) covers scrape targets, private alerts and log placement. Check free space and filesystem health on the host. A local volume claim alone does not enforce a quota on its backing filesystem.

| Persistent beta data | Requested capacity | Verified backing or retention |
| --- | ---: | --- |
| Application, sender and Kratos | Shared 16 GiB claim | Separate application and identity databases on the same primary, home NVMe |
| GlitchTip | 10 GiB uploads | Home NVMe, separate `rating_crash` database on the primary |
| Umami | Dedicated PostgreSQL | Compose volume `howuliking-umami-beta_analytics-data` |
| OpenBao data | 5 GiB | Home NVMe |
| Loki chunks, index, compactor and WAL | 64 GiB | HGST HDD, 90-day retention |
| Prometheus TSDB | 4 GiB | HDD, up to 14 days or 1 GB |
| Tempo traces | 4 GiB | HDD, 72 hours |
| Grafana database | 4 GiB | HDD |
| Alertmanager state | 4 GiB | HDD |
| Alloy collection positions | 4 GiB | HDD |
| OpenBao audit | 2 GiB | Original retained claim, underlying path bind-mounted from the HDD |
| Kubernetes node pod logs | Node filesystem | Node /var/log mounted from the HDD |
| SeaweedFS photo objects | 40 GiB | 100 GB decimal ext4 loop volume on Fedora’s 1 TB SSD |

The six observability claims are bound to retained local volumes with class `howuliking-log-hdd`. Filesystem checks identified the same ext4 HDD device under the six volume paths, node logs and audit directory. The media volume uses `howuliking-object-ssd`. The loop backing file is `~/.local/share/howuliking-beta/kubernetes/volumes/howuliking-beta-ssd.img` on Fedora’s /home. The file establishes a hard filesystem ceiling of 100 GB decimal (93.1 GiB). Kubernetes local claim sizes are scheduling declarations on the shared filesystem. The host system journal, container image store and disposable rehearsal are separate. Direct checks found the rehearsal Loki and SeaweedFS local-path volumes and its node logs on the Fedora NVMe. The 2 TB SSD is outside both deployments.

## Tuning and repeat checks

* Adjust API memory and CPU through `api.resources` and the worker count through `api.photoWorkers`. The invited site uses one worker per replica. The JVM has a 55% maximum-heap target and two active processors. Compare publication p95, queue age, throttle and OOM events at the same arrival rate before increasing workers.
* Set both `resources.openmoderate` and `modelRuntime.threads` for CPU image inference. The invited-site `resources.ppocr` settings request two logical CPUs and allow bursts up to three. Watch dropped or busy observations independently of publication success. SingGuard host RAM and GPU slots are set in the systemd unit.
* Change individual telemetry and exporter budgets under `resources`. Size Loki and Prometheus against ingestion, compaction and query peaks. Metrics-server and the local-path provisioner have no memory ceiling. K3s owns these components. The OpenBao server and External Secrets controllers have separate Helm values.
* Docker preserves the CPU mask on a container restart. Reapply the mask if recreating either k3d node or the tunnel. A native K3s installation needs its own verified CPU reservation. Verify the GPU process affinity in `/proc/<pid>/status` as well as its unit settings.

To repeat, read `kubectl get deployments,statefulsets,jobs -A -o json`, `kubectl top pods -A --containers` and `kubectl get pv` on each context. Run `scripts/workstation-grafana --context k3d-howuliking-beta --namespace howuliking-beta` against the site and the read-only `site-volumes --check` in the storage runbook.

[Application defaults](../../config/benchmarks/workstation/chart/values.yaml) · [Production overrides](../../config/benchmarks/workstation/chart/values-production.yaml) · [Rehearsal overrides](../../config/benchmarks/workstation/chart/values-workstation.yaml) · [Invited site](../../config/workstation/values-invited.yaml) · [External Secrets](../../config/workstation/values-external-secrets.yaml) · [GPU service](../../config/workstation/howuliking-visual-shadow.service) · [Observability and storage checks](workstation-observability.md)
