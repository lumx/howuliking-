# Standalone Umami for the beta

Use **synthetic** for local fixtures and workstation rehearsal. Reserve **beta** for invited adults in EU member states and Kosovo after the collection decision in ADR 0003. The two environments have separate application data sources, Umami servers, website IDs, credentials, private Compose networks, PostgreSQL volumes and backup directories. A synthetic build or exporter gets only the synthetic destination. Keep the beta destination in the beta exporter configuration. Promote only the live beta database into production. [Privacy decision](../adr/todo/0003-privacy-and-gdpr.md#push-subscriptions-and-optional-product-measurement)

For the physical-device rehearsal, `scripts/mac-device observe` prepares a dedicated synthetic instance on loopback port 3302, rotates the initial admin password and configures the exporter. Its private network, website and volume belong to the Mac rehearsal. The ordinary synthetic instance on 3300 serves a separate application database. [Device session and operator logins](android-push-release-check.md#macbook-with-one-android-phone)

## Local setup

From the repository root, initialize the synthetic instance once. The script generates private credentials under the ignored `.data/umami/synthetic/` directory and refuses to replace them.

```sh
./scripts/umami-init synthetic
docker compose --env-file .data/umami/synthetic/instance.env -f compose.umami.yaml up --build -d --wait
```

Open the dashboard at `http://127.0.0.1:3300`. Sign in locally with the upstream initial credentials and immediately set a unique admin password under Profile. Create an exclusive website named `howuliking-product-synthetic` and record its UUID. Use `howuliking-product-beta` only on the separate live instance. The API and dashboard share the loopback port. PostgreSQL is reachable only inside the instance network. Stop with the same Compose command ending in `down` to retain the volume. [Upstream installation and initial login](https://docs.umami.is/docs/login) · [Release Compose file](https://github.com/umami-software/umami/blob/v3.5.0/docker-compose.yml)

For an approved beta deployment, run the initializer with `beta` on the beta host. Its env file selects `howuliking-umami-beta` and loopback port 3301. Restrict the dashboard and collector to their intended operator or exporter. Keep credentials and backups private to each environment. Mobile clients send only to their application API. The Helm chart and workstation validation belong to ADR 0001. [Workstation benchmarking](../adr/in-progress/0001-workstation-beta-and-performance-testing.md#umami-helm-qualification)

## Fedora workstation logging

Prepare the HDD mounts and install the bundled journal drop-in before starting the containers. The journal and Loki write to the HDD. Umami’s PostgreSQL data, indexes and database WAL stay on the database volume. [Workstation disk setup](workstation-observability.md#place-the-workstation-filesystems-before-starting-k3s)

From the extracted release, use the bundled Compose files. The first build of these optional standalone images needs internet access. On first setup only, generate credentials with `./scripts/umami-init synthetic` and keep the resulting env file in a private persistent location. Set `UMAMI_ENV_FILE` to its absolute path. Reuse the same env file and named volume on upgrades. For an approved invited instance, initialize `beta` separately and use its own env file. In a source checkout, the overlay is under `config/workstation/`.

```sh
docker compose --env-file "$UMAMI_ENV_FILE" -f compose.umami.yaml -f compose.umami-journal.yaml up --build -d --wait
```

Set `monitoring.umamiJournalEnvironment` to `synthetic` for rehearsal or `beta` for the invited instance in the private Helm site values. An empty value disables journal collection. With SELinux enforcing, verify that Alloy can read the mounted journal and write cursors under `/var/log/howuliking-alloy-positions` on the HDD. Scope any necessary host permissions to the collector and its cursor directory. Alloy reads the three matching container tags and limits catch-up to the last 24 hours after downtime. The original journal is operator-only, with a shared 8 GiB budget and up to 90 days of history.

In Grafana’s **Service logs**, use the service filter or query `{job=~"umami-(web|db|retention)"}` in Explore. To confirm an hourly expiry run, query `{job="umami-retention"} |= "completed"`. A successful cleanup emits one line. Other messages entering Loki retain only a severity or lifecycle word. For private host troubleshooting, use the exact instance tag, for example `sudo journalctl CONTAINER_TAG=howuliking-umami-synthetic-retention --since today`. Product events, consent and erasure are handled in the application and Umami databases. [Alloy journal source](https://grafana.com/docs/alloy/latest/reference/components/loki/loki.source.journal/) · [Docker journald tags](https://docs.docker.com/engine/logging/drivers/journald/)

## Synthetic exporter

Use the matching application profile and a dedicated Umami database containing only its intended data environment. Set a random private `RATING_PRODUCT_EXPORT_PASSWORD` in the operator environment. Initialize the exporter login after Umami has created its tables.

```sh
docker compose --env-file .data/umami/synthetic/instance.env -f compose.umami.yaml \
  exec -T -e RATING_PRODUCT_EXPORT_PASSWORD db psql -X -U umami -d umami < config/umami/exporter-role.sql
```

Set `RATING_PRODUCT_EXPORT_NETWORK` to the synthetic Compose project's default network, `RATING_PRODUCT_EXPORT_WEBSITE` to the site's UUID and `RATING_PRODUCT_ANALYTICS_ENABLED=true` on the synthetic API and notification service. Include `-f compose.yaml -f compose.analytics-export.yaml` when starting the application. Keep the dashboard, public collection API and database behind private operator access. The website is exclusively mirrored from Spring. Manual entries in it disappear at reconciliation. Umami 3.5 storage is pinned. Rehearse the role and schema before upgrading. Release the dashboard to named operators only. Analyze funnel denominators inside the application database using the read-only weekly report. The pseudonymous Umami events support breakdowns without disclosing the round or friend graph. To inspect one consenting synthetic account, read its authenticated `GET /v1/me/product-analytics` response and look up its `analyticsId` as the Umami visitor ID. Compare `PUSH_ACCEPTED_ROUND_INVITE`, `PUSH_OPENED_ROUND_INVITE`, `PUSH_BALLOT_READY_ROUND_INVITE` and `PUSH_VOTE_ROUND_INVITE` alongside `VOTE_SUBMITTED`. Count observed opens over accepted device dispatches using the weekly SQL report. Apply the candidate migrations through V31 before upgrading either service. Rounds and ballots predating V31 keep their application data and are excluded from product measurement because the switch at commit time cannot be reconstructed. Each refresh processes up to 256 changed visitors and acknowledges their revisions after the Umami transaction commits. An hourly full reconciliation also repairs restored destinations and expires old rows. Monitor the oldest pending change, the last successful export and export failures before relying on dashboard counts. Older clients can withdraw and require an updated app to accept the expanded notice.

## Raw-event expiry

The application and Umami sweep hourly at an age of 89 days and 23 hours, allowing one sweep before the 90-day limit. The packaged cleanup job enforces this policy on the self-hosted database. [Umami retention FAQ](https://docs.umami.is/docs/faq) The exporter uses the same early cutoff. Withdrawal or deletion clears application events immediately on server confirmation. The next successful mirror removes destination events and the pseudonymous session, normally within a minute. If maintenance or export fails, hold dashboard access, repair connectivity, run expiry and verify reconciliation before resuming access. Monitor failures and the age of the oldest retained raw event before live rollout.

## Backup and restore rehearsal

Back up the instance env file (including the two-factor encryption key) in its own secret store. Use a private backup directory and include the environment in the backup inventory. These commands illustrate a synthetic dump.

```sh
umask 077
mkdir -p .data/umami/synthetic/backups
docker compose --env-file .data/umami/synthetic/instance.env -f compose.umami.yaml \
  exec -T -e PGUSER=umami -e PGDATABASE=umami db sh -s umami < scripts/analytics/backup > .data/umami/synthetic/backups/rehearsal.dump
```

Restore to a fresh project and empty database using the same Umami release. Use a separate private env file with new database credentials, a free loopback port and the source application and two-factor secrets. Keep the restore in the same data environment as the source.

```sh
restore() { docker compose -p howuliking-umami-synthetic-restore \
  --env-file .data/umami/synthetic/restore.env -f compose.umami.yaml "$@"; }
restore up -d --wait db
restore exec -T db pg_restore --exit-on-error --no-owner -U umami -d umami \
  < .data/umami/synthetic/backups/rehearsal.dump
restore run --rm --no-deps retention psql -X -v ON_ERROR_STOP=1 -f /maintenance/expire-events.sql
restore up -d --wait
```

The archive contains website configuration and dashboard accounts. All raw tables start empty. For the application use `scripts/analytics/backup application` with libpq settings for the application primary. Ordinary archives omit the choice, event, push receipt and template use contribution tables. With writers fenced, run `scripts/analytics/restore-choices` against the authoritative source before serving the recovered application. This rebuilds public template use counts from surviving consented contributions. If no authoritative source survives, keep measurement off, start with empty grant and contribution tables, and reset both `templates.use_count` and `template_stat_buckets.uses` to zero in one transaction in the application schema before serving traffic. Apply this to every backup destination. Raw database snapshots, WAL archives or provider backups that contain analytics need a separately verified expiry and erasure policy before enabling them.

Keep application writers, dashboard and exporters fenced during recovery. Reconcile account deletion on the recovered primary first. For a live cutover use a current authoritative source, fenced at the same point, with the same migration version. Set two distinct libpq service names and run the following on a trusted host with a private encrypted temporary directory. The transfer applies current choices and only retained events for surviving accounts in one destination transaction. Check a declined account, a deleted account and an opted-in account with a retained event before allowing writes.

```sh
SOURCE_PGSERVICE=authoritative RESTORED_PGSERVICE=recovered scripts/analytics/restore-choices
```

If the authoritative source is unavailable, leave the ordinary restore's analytics tables empty and keep the dashboard closed. Require a fresh choice before collecting again. Reapply account deletions before releasing the application, run expiry, then reconcile the exclusive website and verify a new synthetic event in rehearsal. Keep synthetic archives and credentials on the synthetic side throughout.
