# Private Grafana on the invited workstation

The invited Grafana home page opens **Operations → Service overview** by default. The firing-alerts graph shows a zero line while the site rules are evaluating and no alert is firing. It leaves a gap when that evaluation signal is stale. Choose the affected endpoint and time range. The **Workstation dashboards** menu carries that time range into the next dashboard. Grafana has six dashboards with 32 panels by default. Configuring a private node exporter adds one capacity panel comparing the HDD and capped SSD filesystem.

| Folder | Dashboard | Question it answers |
| --- | --- | --- |
| Operations | Service overview | Can the workstation reach the two Cloudflare routes, Kratos, OpenBao, OpenModerate, SeaweedFS and the optional Umami heartbeat? Are credentials ready or alerts firing? |
| Application | Requests and dependencies | Which HTTP status classes are affected? Compare API and Nginx traffic and P95 latency, then check moderation and analytics export failures. |
| Application | Databases and connection pools | Which PostgreSQL database has more sessions or deadlocks? Are PgDog clients waiting or Redis keys being evicted? |
| Application | Push delivery | Is the sender enabled? Is work overdue, failing, slow locally or waiting on the provider? |
| Diagnostics | Service logs | Which services emitted the selected signal? Compare counts and inspect the matching records on the same screen. |
| Diagnostics | Telemetry pipeline | Which scrape targets are healthy? Are logs arriving, spans being refused or alert notifications failing? |

Grafana recommends reusing dashboards through variables. Google's SRE practice starts with traffic, errors, latency and saturation. These informed the shared status and database panels, and the decision to keep sender queue age and provider time together. The alert rules and underlying metrics remain available for deeper investigation in Explore. [Grafana dashboard practices](https://grafana.com/docs/grafana/latest/visualizations/dashboards/build-dashboards/best-practices/) · [Google SRE monitoring](https://sre.google/sre-book/monitoring-distributed-systems/)

Helm provisions nine monitoring deployments and five persistent claims. Grafana queries Prometheus, Loki and Tempo. Alertmanager routes notifications to the operator. On an upgrade, the file provider retires obsolete dashboards it owned. Grafana may retain an empty legacy folder named **Workstation services**. The fresh installation creates the three folders above.

Umami keeps product events in its own database and dashboard. For service health, set `production.umamiHealthURL` to a private, reachable `/api/heartbeat` URL. A Compose instance bound to loopback needs a private access-controlled route for the probe. Leave the value empty until available. The baseline has zero push senders and the optional heartbeat disabled, so those traffic panels can legitimately have no samples.

## Find an event in Loki

Open **Diagnostics → Service logs**, select one or more log sources, and narrow the time around the incident. **Contains any** filters both panels. The default opens the last hour of API logs. To search for an exact phrase, a numeric field, or a known request ID, open Grafana Explore, choose Loki, and use LogQL. Narrow the stream and time first, apply a literal line filter next, then parse the remaining records. Request and trace IDs stay in the record body. For a sampled trace still in retention, expand the API or sender record and follow its **Trace** link. [Loki query practices](https://grafana.com/docs/loki/latest/query/bp-query/)

| Investigation | Explore query |
| --- | --- |
| API failures | `{job="spring"} \|= "API request failed"` |
| One known request | `{job="spring"} \|= "REQUEST_ID" \| json \| requestId="REQUEST_ID"` (replace both placeholders) |
| Upstream errors at Nginx | `{job="nginx"} \|= "status=5" \| logfmt \| status=~"5[0-9]{2}"` |
| OpenBao or ESO warnings and failures | `{job=~"openbao\|external-secrets"} \|~ "(?i)warn\|err\|fail"` |

Alloy reads allowlisted containers in the application namespace and the scoped ESO release. Nginx emits numeric status, duration and upstream status. API and sender records pass structured allowlists. Other collected container output is reduced to a single severity or lifecycle word before entering Loki. For standalone Umami, an optional journal input selects the web server, database and cleanup worker of one instance. Only a severity or lifecycle word enters Loki. The private OpenBao audit file, general host journal, application PostgreSQL server log and Umami product events remain outside Grafana log search. Cloudflare is monitored with HTTPS probes from the cluster. Use the private host journal for connector troubleshooting.

## Retention and disk placement

| Data | Placement and policy |
| --- | --- |
| All invited-workstation Loki streams | 90 days on the HDD, including redacted API and sender records, Nginx timings, reduced infrastructure logs and optional Umami service signals. Choose a custom time range in Grafana to compare releases. |
| Umami product events | 90-day window in the instance’s own PostgreSQL database. The hourly sweep starts at 89 days 23 hours. [Expiry and erasure](umami.md#raw-event-expiry) |
| Original pod output and persistent system journal | HDD. Kubelet rotates original container files by size. The host journal rotates daily with a 90-day age limit and an 8 GiB size budget shared across all services. It can rotate earlier under pressure. Measure actual growth on the workstation. These raw, operator-only sources can contain more information than Loki. |
| OpenBao audit file | Separate private HDD claim, initially 2 GiB. Set and test restricted file rotation and `SIGHUP` per the secrets runbook. Loki retention applies only to Loki. |
| Prometheus and Tempo | Existing volumes, up to 14 days or 1 GB for metrics, 72 hours for sampled traces. |
| SeaweedFS media | Invited and synthetic media use separate credentials, buckets in separate instances, and separate retained SSD volumes. The invited claim requests 40 GiB and the synthetic claim requests 16 GiB. Both share the hard filesystem ceiling with the other SSD-backed Helm claims. |

Loki places chunks, the write-ahead log, TSDB active index/cache and compactor state under `/loki` on the HDD. Its 24-hour index and persistent compactor enforce the 90-day workstation policy. A full-window search uses day-long query splits with up to four parallel TSDB subqueries per query to limit concurrent reads on the 5400 RPM disk. Deletion runs asynchronously. Retention changes apply to newly ingested logs. The initial 64 GiB claim is a sizing assumption. Local PV capacity describes scheduling and does not enforce a filesystem quota. Measure on-disk growth daily during the first week, including the audit file, journal and runtime. Reserve at least 20% free and allow for compaction and image imports. Loki's intake graph reports uncompressed bytes. Check retained blocks and actual free space on Fedora. [Loki retention](https://grafana.com/docs/loki/latest/operations/storage/retention/) · [Kubernetes local volumes](https://kubernetes.io/docs/concepts/storage/volumes/#local)

### Place the workstation filesystems before starting K3s

1. Identify both physical drives with `lsblk -o NAME,MODEL,SERIAL,TYPE,ROTA,SIZE,FSTYPE,UUID,MOUNTPOINTS`. The 1 TB log HDD currently uses NTFS. For this single 5400 RPM disk and low-volume workload, choose **ext4 with its default journaling and mount settings**. Red Hat identifies ext4 as a good fit for limited I/O bandwidth. The actual release workload on this HDD determines performance. Its backup, reformat and UUID mount are pending operator tasks in ADR 0013. [Red Hat filesystem selection](https://docs.redhat.com/en/documentation/red_hat_enterprise_linux/10/storage-choosing_a_local_file_system) Use persistent UUID mounts. The default mount for log data is `/srv/howuliking-hdd`. Use a dedicated partition or fixed-size logical volume on the 1 TB WD_BLACK SN850 for `/srv/howuliking-ssd`. Allocate **100 GB decimal** (about 93 GiB, e.g. a 93 GiB LV). An ordinary directory on the Fedora root filesystem would let Helm data consume the whole SSD. Select capacity already available on the drive and take a verified backup before any disk layout change. The provisioner checks the size and media and does no partitioning. On the separate 1 TB 5400 RPM HDD, measure search latency and image startup time under concurrent log writes. Keep the PostgreSQL data directory and database WAL on the database disk.
2. On the fresh machine, bind a dedicated HDD directory at `/var/log` and another at `/var/lib/rancher/k3s/agent/containerd` before installing K3s. The latter covers containerd's rotating log and puts its image cache and snapshots on the HDD too. The K3s datastore and local SeaweedFS volume can still use the SSD. For an existing installation, stop writers and migrate the directories offline with ownership, ACLs, xattrs and SELinux contexts preserved. Confirm the copy before mounting over existing paths. Configure PostgreSQL operational logs under `/var/log/postgresql` or send them to journald. For standalone Umami Compose on Fedora, add `-f config/workstation/compose.umami-journal.yaml` after `-f compose.umami.yaml` in the checkout. [Kubernetes node logging](https://kubernetes.io/docs/concepts/cluster-administration/logging/) · [K3s containerd paths](https://github.com/k3s-io/k3s/blob/main/pkg/agent/config/config.go)
3. Make the mounts persistent and ordered at boot. Example bind entries for `/etc/fstab`, after configuring both UUID mounts and creating each source and target directory:

   ```fstab
   /srv/howuliking-ssd/k3s-storage /var/lib/rancher/k3s/storage none bind,x-systemd.requires-mounts-for=/srv/howuliking-ssd 0 0
   /srv/howuliking-hdd/var-log    /var/log                            none bind,x-systemd.requires-mounts-for=/srv/howuliking-hdd 0 0
   /srv/howuliking-hdd/containerd  /var/lib/rancher/k3s/agent/containerd none bind,x-systemd.requires-mounts-for=/srv/howuliking-hdd 0 0
   ```

   For the K3s unit, install a systemd drop-in containing `[Unit]` and `RequiresMountsFor=/srv/howuliking-hdd /var/log /var/lib/rancher/k3s/agent/containerd /srv/howuliking-ssd /var/lib/rancher/k3s/storage`. Keep SELinux enforcing. Restore the Fedora policy labels for the mounted destinations and assign persistent container volume labels to the app-owned local PV directories. For instance, register `/srv/howuliking-hdd/howuliking-(live|bench)-[^/]+(/.*)?` with `semanage fcontext -a -t container_file_t` before provisioning app volumes, and the corresponding rule on the SSD. Verify `ls -Zd` and exercise a write through each pod. After mounting the HDD and preserving existing journal files, install the host-wide journal policy from the bundle:

   ```sh
   sudo install -D -m 0644 60-howuliking-journal.conf /etc/systemd/journald.conf.d/60-howuliking-journal.conf
   sudo systemctl restart systemd-journald
   sudo journalctl --flush
   sudo journalctl --disk-usage
   ```

   At 8 GiB, an average of about 91 MiB/day uses the full raw journal budget over 90 days. Loki has its own storage and expiry. Confirm `/var/log/journal` and `/var/log/pods` exist on the HDD. Kubelet rotation can start at 10 MiB per file and three files per container. Review and qualify raw log expiry separately, including quiet pods.
4. On the prepared host, `workstation-deploy bootstrap` and `backend` call `workstation-storage live` before Helm. The helper checks the local cluster, actual mount and rotational media, checks the default K3s provisioner path, reserves separate retained volumes for Loki, the OpenBao audit file and photos, and verifies bindings after rollout. It requires sudo for host directory setup. If using a different HDD path set `WORKSTATION_LOG_MOUNT`. If resizing before first install, match `WORKSTATION_LOKI_GIB` to the site value `production.logStorageSize`. For an existing bound claim, plan an offline backed-up copy and restore to the new volume before upgrading. Bound claims and retained directories are never automatically repurposed.
5. For HDD and SSD free-space monitoring, enable a private node exporter on Fedora and put its address in `monitoring.hostTargets` and actual mounts in `monitoring.logMountpoint` and `monitoring.ssdMountpoint` in the private site values. Prometheus collects size, available bytes and read-only status for the two configured mounts. Both share one capacity panel. The disk exporter appears in the scrape-job filter. Alertmanager signals low space, missing per-mount measurements and read-only mounts. The full workstation check requires each configured exporter to report both mounts writable with at least 20% available. Loki disk-full write failures and stalled retention are monitored even without the host exporter.

The 100 GB is one hard limit shared by Helm filesystem claims on the SSD. The per-claim requests guide scheduling. The default local-path volumes for Grafana, Tempo, Prometheus, OpenBao data and other Helm workloads use the capped mount. The benchmark overlay requests 8 GiB per database claim. Fedora, the host PostgreSQL data directory and the K3s control-plane datastore have separate disk budgets. The HDD handles Loki, the audit file and raw logs.

From the release bundle, repeat `./workstation-storage live --context "$APP_CONTEXT" --check` after reboot. For the synthetic benchmark, first run `./workstation-storage benchmark --context "$BENCH_CONTEXT" --ssd /srv/howuliking-ssd` on the benchmark node. From the checkout, pass the disk overlay on the first install:

```sh
./scripts/workstation-bench install -f config/benchmarks/workstation/chart/values-workstation.yaml \
  -f config/workstation/values-benchmark-disks.yaml
./scripts/workstation-storage benchmark --context "$BENCH_CONTEXT" --ssd /srv/howuliking-ssd --check
```

## First installation

1. Run `./workstation-db prepare`, then `./workstation-db metrics-password` to initialize the monitoring login on the direct primary. The login has `pg_monitor`, a three-connection limit and no application table grants. Allow its TLS connection through the site firewall and PostgreSQL authentication policy. Preserve the application and identity credentials on an existing installation.
2. Before the full Helm upgrade, seed the additional OpenBao bundle. Create `app-observability.json` in the operator's private directory, with string fields from the table below. Keep the private directory off the release archive. The standard namespace reader policy already covers the new path.
3. Run `./workstation-deploy backend`. The installer imports the nine monitoring images, waits for credential synchronization and waits for all monitoring pods. Confirm provisioning with `./workstation-grafana --context "$APP_CONTEXT" --provisioning-only`. Once the tunnel connects, `./workstation-check cluster --context "$APP_CONTEXT"` also verifies service scrapes, endpoint health and both public probes.

| OpenBao key | Private operator input |
| --- | --- |
| `grafana-password` | A new random initial Grafana admin password. Grafana stores its password in its persistent database. Coordinate later changes there and in the credential bundle. |
| `postgres-uri` | Direct primary, for example `postgres.site.internal:5432/howuliking_live?sslmode=verify-full&sslrootcert=/run/db-tls/root.crt`. Supply the matching CA in `app-db-ca`. |
| `postgres-password` | Password for `howuliking_metrics` |
| `alertmanager.yaml` | The complete Alertmanager configuration with an operator-owned receiver, a route to it and resolved notifications enabled. Store any receiver credential here. Reload Alertmanager after a rotation. |

```sh
bao kv put -mount=secret "$APP_NAMESPACE/app-observability" "@$PRIVATE_INPUT_DIR/app-observability.json"
```

## Operator access

From a machine with access to the workstation Kubernetes context, start a loopback port-forward, then open Grafana at `http://127.0.0.1:3000`. If kubectl runs on Fedora, forward the same port from the laptop using SSH.

```sh
kubectl --context "$APP_CONTEXT" -n howuliking-live port-forward --address 127.0.0.1 svc/grafana 3000:3000
# On the laptop when kubectl runs on Fedora:
ssh -N -L 3000:127.0.0.1:3000 "$WORKSTATION_SSH"
```

The checker uses the initial admin credential from Kubernetes. For repeated checks set `GRAFANA_TOKEN_FILE` to an operator-owned 0600 file containing a Grafana service account token with dashboard and data source read/query access. It evaluates every panel through Grafana and writes only pass counts or the failing check. A quiet panel can have no samples until a relevant request, failure or delivery occurs. The Cloudflare panels measure end-to-end availability from the cluster. A physical phone on mobile data provides the independent off-network check. An outage of the entire workstation also takes its alert sender offline.


[Workstation acceptance checklist](../adr/0013-workstation-acceptance-and-store-review.md)
