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

The 10 December isolated Compose test used revision 55 application artifacts, one fixture sender, three APIs and a CPU OpenModerate worker pipeline. After a 15-second warm-up, the generator ran the mixed profile at 100% baseline for 180 seconds (12 photos per minute). Services shared CPUs 2–15 and 18–31. The 14,400 ballots reconciled, all 3,888 expected fixture deliveries were accepted and the sender queue drained. All 36 photos and 36 rounds completed moderation. The 29 queue samples had zero pending reviews. Voting p95 was 7 ms, Activity p95 was 3.2 ms and the full signed photo workflow p95 was 1.25 seconds. The run recorded zero failed, invalid or dropped requests. A separate cold run with the API, sender and worker pinned to four CPUs returned HTTP 503s. These loopback results cover the tested CPU placement and traffic mix. [Benchmark setup](../../config/benchmarks/compose-capacity/README.md)

From the workstation with the beta kubeconfig and tools selected, read each node's **Allocated resources** table. Use the complete node totals to include system and init-container reservations.

```sh
kubectl --context k3d-howuliking-beta describe node k3d-howuliking-beta-server-0
docker exec k3d-howuliking-workstation-server-0 kubectl describe node k3d-howuliking-workstation-server-0
```

## November baseline

The 28 November revision 11 check of the beta and revision 20 check of rehearsal confirmed effective requests of 9,070m / 6,348 MiB and 11,475m / 10,380 MiB respectively. These figures include init-container scheduling. The revision 9 usage samples below remain historical measurements. [Host capacity diagram](../diagrams/beta-capacity.svg)

Revision 13 adds one notification-service pod at 500m CPU and 256 MiB requested, with a 512 MiB RAM limit. At revision 13 the beta requested **9.570 CPUs and 6,604 MiB**. Including synthetic rehearsal, the two clusters request **21.045 CPUs and 16.59 GiB**, leaving 6.955 of the 28 logical CPUs above requests. The new pod used 216 MiB in one post-rollout sample. The following tables preserve the earlier measurement with the sender off.

At revision 13 the production API and notification service each had one desired replica. For a simultaneous rolling update, allow another **1.5 logical CPUs and 768 MiB of requests** for the replacements (API 1 CPU / 512 MiB, notifications 500m / 256 MiB), plus headroom for terminating pods.

## CPU reservation and GPU

Linux CPUs **0, 1, 16 and 17** are the sibling pairs for two physical cores. Both k3d nodes, the tunnel and the live SingGuard process run on **2–15,18–31**, leaving 14 physical cores and 28 logical CPUs for the beta and rehearsal. A CPU request is a scheduler reservation and affects CPU shares under contention. A limit of two CPUs gives PP-OCRv5 two logical CPUs’ worth of runtime per period. The scheduler can distribute that runtime across the allowed cores. Fedora can use any core.

The live SingGuard 8B systemd service has one GPU inference slot, four inference threads, a 12 GiB host RAM ceiling and no Kubernetes GPU allocation. Its process used about 6.8 GiB VRAM in the sample. The host had about 45 GiB RAM available while rehearsal and beta were running. Both k3d nodes have no Docker RAM ceiling and advertise zero GPU resources. Kubernetes working sets below exclude the host, GPU VRAM and container runtime.

## Per-workload resources

Snapshot from the Kubernetes workload specs and Metrics API on 28 November 2026 after beta release revision 9 (chart 0.13.0). Each CPU or RAM setting is **request / limit per container**. “Used” is a sampled CPU rate and memory working set, summed across the workload’s running replicas. Each listed active workload had one replica. A dash in a budget means that value is unset. “Off” means installed with zero replicas. An empty workload cell means the workload was absent from that cluster. These samples include background traffic and do not establish peak usage.

### Observability

| Workload | Beta CPU | Beta RAM | Beta used CPU / RAM | Rehearsal CPU | Rehearsal RAM | Rehearsal used CPU / RAM |
| --- | --- | --- | --- | --- | --- | --- |
| Alertmanager | 25m / — | 32Mi / 128Mi | <1m / 22Mi | 25m / — | 32Mi / 128Mi | <1m / 14Mi |
| Alloy | 100m / — | 128Mi / 320Mi | 3m / 117Mi | 100m / — | 128Mi / 320Mi | 5m / 106Mi |
| Blackbox exporter | 20m / — | 32Mi / 96Mi | <1m / 18Mi |  |  |  |
| Grafana | 100m / — | 192Mi / 512Mi | 3m / 176Mi | 100m / — | 192Mi / 512Mi | 2m / 145Mi |
| Loki | 100m / — | 128Mi / 384Mi | 3m / 101Mi | 100m / — | 128Mi / 384Mi | 3m / 92Mi |
| PostgreSQL exporter | 25m / — | 32Mi / 96Mi | <1m / 12Mi | 25m / — | 32Mi / 96Mi | 1m / 13Mi |
| Prometheus | 150m / — | 128Mi / 384Mi | 1m / 87Mi | 250m / — | 256Mi / 1Gi | 2m / 96Mi |
| Redis exporter | 25m / — | 16Mi / 48Mi | <1m / 10Mi | 25m / — | 16Mi / 48Mi | <1m / 12Mi |
| Tempo | 100m / — | 256Mi / 1Gi | 1m / 149Mi | 100m / — | 256Mi / 1Gi | 1m / 66Mi |

In the beta the nine observability workloads request 944 MiB, have 2,992 MiB of combined RAM limits and use 691 MiB in this sample.

### Application, data and control plane

| Workload | Beta CPU | Beta RAM | Beta used CPU / RAM | Rehearsal CPU | Rehearsal RAM | Rehearsal used CPU / RAM |
| --- | --- | --- | --- | --- | --- | --- |
| API | 1 / — | 512Mi / 768Mi | 12m / 281Mi | 1 / — | 512Mi / 768Mi | 34m / 256Mi |
| API B |  |  |  | 1 / — | 512Mi / 768Mi | Off |
| External Secrets certificate controller | 25m / — | 96Mi / 256Mi | <1m / 67Mi |  |  |  |
| External Secrets controller | 25m / — | 64Mi / 192Mi | <1m / 61Mi |  |  |  |
| External Secrets webhook | 25m / — | 64Mi / 192Mi | <1m / 54Mi |  |  |  |
| K3s CoreDNS | 100m / — | 70Mi / 170Mi | <1m / 21Mi | 100m / — | 70Mi / 170Mi | <1m / 21Mi |
| K3s local-path provisioner | — / — | — / — | <1m / 11Mi | — / — | — / — | <1m / 15Mi |
| K3s metrics-server | 100m / — | 70Mi / — | 2m / 28Mi | 100m / — | 70Mi / — | 2m / 31Mi |
| Kratos | 100m / — | 64Mi / 256Mi | <1m / 31Mi | 100m / — | 64Mi / 256Mi | <1m / 75Mi |
| Mailpit | — / — | 32Mi / 128Mi | 0 / 8Mi | 25m / — | 32Mi / 128Mi | <1m / 21Mi |
| Nginx | 100m / — | 32Mi / 128Mi | <1m / 7Mi | 100m / — | 32Mi / 128Mi | <1m / 7Mi |
| Notification service | 500m / — | 256Mi / 512Mi | Off | 500m / — | 256Mi / 512Mi | <1m / 262Mi |
| OpenBao | 250m / — | 256Mi / 1Gi | 4m / 39Mi |  |  |  |
| OpenModerate | 4 / — | 2Gi / 6Gi | 13m / 938Mi | 4 / — | 2Gi / 6Gi | 13m / 944Mi |
| PgDog | 250m / — | 64Mi / 128Mi | <1m / 5Mi | 250m / — | 64Mi / 128Mi | <1m / 6Mi |
| PostgreSQL primary | 250m / — | 256Mi / 1Gi | 6m / 50Mi | 1 / — | 2Gi / 4Gi | 9m / 143Mi |
| PostgreSQL standby |  |  |  | 1 / — | 2Gi / 4Gi | 4m / 94Mi |
| PP-OCRv5 | 2 / 2 | 1536Mi / 2Gi | <1m / 289Mi | 2 / 2 | 1536Mi / 2Gi | <1m / 235Mi |
| Redis | 50m / — | 48Mi / 96Mi | 2m / 6Mi | 50m / — | 48Mi / 96Mi | 2m / 6Mi |
| SeaweedFS | 150m / — | 192Mi / 768Mi | 1m / 111Mi | 500m / — | 512Mi / 2Gi | 2m / 213Mi |

The two releases together reserve 20.545 of the 28 available logical CPUs, leaving 7.455 logical CPUs after init-container scheduling allowances. Both clusters admit pods independently, so a concurrent scale-up or rollout can use that margin twice. Review the combined requests before raising replicas.

### Totals and startup jobs

| Running pods | CPU requests | RAM requests | Configured RAM limits, sum | CPU sampled | RAM sampled | Effective scheduled CPU / RAM requests including init |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Beta | 9.070 | 6.20 GiB | 15.93 GiB | 0.055 | 2.64 GiB | 9.070 / 6.20 GiB |
| Rehearsal | 11.450 | 10.14 GiB | 23.59 GiB | 0.083 | 2.81 GiB | 11.475 / 10.14 GiB |
| Combined | 20.520 | 16.34 GiB | 39.52 GiB | 0.138 | 5.44 GiB | 20.545 / 16.34 GiB |

Pods with unset RAM limits can raise actual usage above the sum of configured limits. Scheduling uses the larger of the regular-container sum and largest ordinary init-container request, separately for CPU and RAM. The totals exclude completed jobs and zero replicas. A rollout can temporarily add a pod.

| Init or one-off workload | Where it runs | CPU request / limit | RAM request / limit |
| --- | --- | --- | --- |
| metrics-roles | rehearsal PostgreSQL exporter | 50m / — | 32Mi / 256Mi |
| migrate | rehearsal API, rehearsal API B, rehearsal Notification service | 100m / — | 128Mi / 512Mi |
| migrate-identities | beta Kratos, rehearsal Kratos | 50m / — | 32Mi / 256Mi |
| private-dns | rehearsal API, rehearsal API B | 50m / — | 32Mi / 256Mi |
| Flyway migration hook | Beta install and upgrade | 100m / — | 128Mi / 512Mi |
| K3s Gateway API CRD installer | K3s setup, completed | 100m / 32 | 10M / 32G |
| OpenBao Helm test | Manual chart test | — / — | — / — |

## Observability and disks

Grafana queries Prometheus for metrics, Loki for logs and Tempo for traces. Alloy forwards the allowlisted application logs and the API’s OTLP traces. Blackbox probes endpoints. PostgreSQL and Redis exporters publish database metrics. Alertmanager maintains alerts and silences. The installed Alertmanager configuration has zero outbound delivery integrations. The operator reviews the [private alert inbox](workstation-observability.md#private-alert-inbox). Metrics-server supplies current pod working sets. Historical per-pod memory and CPU are outside this Prometheus scrape configuration. No private host disk exporter is installed, so disk-free and read-only filesystem signals require the manual check below.

Private Grafana passed six dashboards, 49 panel queries and 23 live scrape, probe and configuration checks on Helm revision 9. Prometheus returned a session gauge for each of the two configured PostgreSQL databases. A controlled unauthenticated request through the beta HTTPS ingress returned 401. Its request ID matched a redacted API record in Loki and its sampled trace ID matched the request in Tempo. Both records were retrieved through Grafana. The two monitored beta databases at revision 9 were `howuliking` and `kratos`. Set `monitoring.postgresDatabases` to that pair in its site values. The fresh installation defaults to `howuliking_live` and `howuliking_identity_live`. Each site uses the same pair for the Prometheus allowlist and Grafana dropdown.

| Persistent beta data | Requested capacity | Verified backing or retention |
| --- | ---: | --- |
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
