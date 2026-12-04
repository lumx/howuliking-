# Workstation beta and performance testing

The [workstation resource inventory](workstation-resource-budget.md) lists the CPU and memory request, limit and measured use of the deployed workloads, including the private beta monitoring stack.

Follow this runbook to prepare the workstation and collect the measurements described in [ADR 0001](../adr/in-progress/0001-workstation-beta-and-performance-testing.md).

## Single-API Compose control

On the MacBook, measure the current candidate with one Spring API container before the USB Android session. Use a clean checkout with the default local settings, no project dotenv overrides, a running Podman machine and the Compose ports free. Use a new project and signing directory so the seed lands on a disposable primary. Run from the repository root in Bash.

```bash
(
  set -euo pipefail
  run="compose-$(node -p "require('node:crypto').randomUUID()")"
  export COMPOSE_PROJECT_NAME="howuliking-$run"
  export LOCAL_IDENTITY_VOLUME="${COMPOSE_PROJECT_NAME}-auth_identities"
  state="$PWD/.data/$run"
  export LOCAL_AUTH_KEY_DIR="$state/auth" OBS_SECRETS_DIR="$state/observability"
  trap 'podman compose -p "$COMPOSE_PROJECT_NAME" -f compose.yaml down --volumes' EXIT
  ./scripts/dev up
  node scripts/beta-capacity.mjs seed "$run" --smoke |
    podman compose -p "$COMPOSE_PROJECT_NAME" -f compose.yaml exec -T postgres \
      env PGOPTIONS='-c search_path=howuliking' psql -Xq -v ON_ERROR_STOP=1 -U howuliking -d howuliking
  BENCH_API=http://127.0.0.1:8080 BENCH_ISSUER=http://127.0.0.1:4433/ \
    BENCH_SIGNING_JWKS="$LOCAL_AUTH_KEY_DIR/signing.jwks.json" \
    node scripts/beta-capacity.mjs run "$run" --smoke | tee "$state/smoke.json"
)
```

The 30-second control schedules 60 fresh ballots, 120 Activity reads and 200 closed-result reads. Keep the JSON and candidate revision with the run evidence. The workstation capacity baseline uses one pod on Linux. To investigate Kubernetes overhead specifically, collect a one-container control on **the same Linux host**, matching the image, dependencies, network path, resource limits, seed and load. Daily Compose and workstation Helm differ in several of those settings.

### Fedora mixed Compose repeat · 3 December 2026

Two current Spring API containers behind private Nginx used a shared eight-connection PgDog pool, one PostgreSQL primary, S3Mock and synthetic accounts. Each 120-second sample offered 9,600 fresh ballots, 19,200 Activity reads, 16,000 closed-result reads and 16 photo publications with distinct approved variants. The first run overlapped the Android Gradle build. The repeat used a fresh workload seed after the builds and automated backend tests finished. Production services and their data were outside the test project.

| Sample | Vote p95 | Activity p95 | Results p95 | Result |
| --- | --- | --- | --- | --- |
| During Android build | 1,384.1 ms | 1,148.3 ms | 1,178.0 ms | 70 vote, 124 Activity and 108 result requests returned 503. One photo polling sequence failed. API logs recorded JDBC connection-acquisition errors. |
| Repeat | 4.9 ms | 2.1 ms | 2.5 ms | All 9,600 ballots reconciled. All reads and 16 photo checks passed with zero failures, invalid responses or drops. Photo publication p95 was 503 ms after both uploads finished. |

A separate 30-second mixed smoke verified 60 ballots, 120 Activity reads, 200 result reads and two photo publications. In a negative control, a loopback relay returned detail bytes for one thumbnail. The benchmark failed with one invalid authorized read even though it recorded zero request failures. The follow-up below reproduces the database checkout failures under measured CPU contention.

Use the Compose result as a two-minute control. The release gate calls for a 30-minute sample with a primary and standby, telemetry and eight stalled uploads. The matched native Mac and target Hetzner comparisons require their own environments. [Capacity gate](../adr/in-progress/0001-workstation-beta-and-performance-testing.md#public-beta-release-gate)

For a mixed control, append `--uploads-per-minute=12` to the runner command. By default, a loopback HTTP run accepts signed upload URLs at `http://127.0.0.1:9090`. If the disposable Compose project publishes S3Mock on a different loopback HTTP port, set `BENCH_UPLOAD_ORIGIN` to its exact origin, such as `http://127.0.0.1:19090`. Configure the app to sign URLs for that same origin. The HTTPS workstation runner accepts signed uploads only at `https://photos.objects.bench.test:18443`.

### Android build contention · 3 December 2026

An instrumented 120-second repeat while rebuilding the Android bundle on the unrestricted host reconciled all 9,600 ballots and verified 16 publications. It recorded zero Hikari checkout timeouts and zero PgDog waiters at the one-second samples. To isolate CPU contention, the next tests held both APIs, Nginx, PgDog, PostgreSQL and S3Mock on CPUs `4-5,20-21`, two physical cores on this workstation. The 30-second control without a build passed. Both 60-second follow-ups rebuilt the Android bundle with the same Gradle command, offered identical traffic and kept both Hikari and the shared PgDog pools at eight.

| Android build placement | Vote p95 | Activity p95 | Results p95 | Database and workload outcome |
| --- | --- | --- | --- | --- |
| Shared physical cores | 2,201.3 ms | 2,056.7 ms | 2,019.5 ms | Both Hikari pools filled, with 464 checkout timeouts and up to eight sampled PgDog waiters. The runner saw 464 HTTP 503s, five HTTP 500s and 461 transport failures. |
| Separate physical cores | 6.8 ms | 3.1 ms | 3.7 ms | Zero Hikari checkout timeouts and zero sampled PgDog waiters. All 4,800 ballots reconciled, all 17,600 reads passed, and both variants of all eight photos matched. Zero failures or drops. |

Collect qualification timings while builds are idle. For an intentional overlap on Linux, put build work on separate physical cores with `MOBILE_ANDROID_CPUSET`. The option pins Expo prebuild and Gradle and starts a fresh Gradle process so Android cannot reuse a daemon with a different affinity. Use `lscpu -e=CPU,CORE` to identify sibling threads and choose cores outside the test services' allocation. For the allocation above, `MOBILE_ANDROID_CPUSET=6-7,22-23 ./scripts/dev android:apk --offline` puts the build on separate cores. Capture build start and end, host CPU pressure, Hikari pending requests and checkout timeouts, and PgDog waiters alongside the result. The controlled trial establishes that CPU contention can reproduce the observed JDBC failure signature. The original run had no matching checkout and CPU samples.

### Android follow-up mixed retest · 4 December 2026

Two current APIs behind Nginx used the same eight-connection PgDog pool and disposable PostgreSQL and S3Mock. The signed 120-second sample started after the Android build and development bundle finished. Low-volume Android UI work used the same workstation. All 9,600 ballots reconciled, all 19,200 Activity reads and 16,000 closed-result reads completed, and both approved variants matched for all 16 photos. There were zero failures, invalid responses or drops. Vote, Activity and closed-result p95 were 197.6, 95.3 and 80.8 ms. Photo publication p95 was 1,743 ms after both uploads completed. Hikari and PgDog briefly queued requests, with zero Hikari checkout timeouts across 60 samples per endpoint. The active source of the brief waits remains unverified.

## Prepare the two environments

1. On the Linux Ryzen 9 5950X workstation (64 GB RAM, RTX 3090), prepare a disposable K3s cluster with Helm and a Linux runner with the repository’s Node version, psql and JDK 25 profiling tools. Record the revision, image versions, disk/filesystem and available CPU and memory before each comparison. Schedule heavy runs outside tester sessions.
2. Use the chart below for native MacBook applications first and then for one API pod behind ingress, PgDog, a PostgreSQL primary and streaming standby, Kratos/Mailpit, S3-compatible storage and a private moderator in the disposable workstation Helm environment. Native placement runs the candidate Flyway image in a Job. In pod placement each API and sender runs it in an init container against the direct primary. Keep run evidence outside its volumes.
3. Use `SPRING_PROFILES_ACTIVE=dev` for production-like runs. Use private HTTPS origins trusted by the Linux runner and participating containers. Set `RATING_JDBC_URL` to PgDog and `RATING_MIGRATION_JDBC_URL` to the direct primary. Use the same signing, auth, and storage rules in both moderation runs. The signed storage hostname, including the bucket hostname for virtual-host addressing, must resolve from the Linux runner and backend containers. Pass the signed PUT URL and headers through without rewriting them. Use Mailpit and synthetic identities for benchmarks. Use the fixture sender for every load or fault run. The dedicated physical-device installation below uses real FCM. [Hosted profile settings](../../README.md#environment-profiles)
4. Bind benchmark Nginx and the signed-upload ingress to the private network. Allow the Linux runner to reach them and keep direct app ports, PgDog, PostgreSQL, the Kratos admin listener, and the moderation service private. Run migrations before application traffic starts. Check each ready app instance through Nginx and verify that `pg_is_in_recovery()` returns `false` on the primary and `true` on the standby. Exercise an explicit replica read through PgDog. In the two-pod fault drill, delay replay and verify immediate read-after-write behavior and session revocation through both app instances. [PgDog routing](https://docs.pgdog.dev/features/load-balancer/manual-routing/)
5. Create a distinct beta project for real testers. Configure its own Kratos signing keys and SMTP, persistent S3-compatible storage with signed PUT enforcement and staging lifecycle cleanup, and encrypted off-host backups. Manage the tester domain in Cloudflare DNS and route the public API and auth hostnames through a named Cloudflare Tunnel. Give the phone signed PUTs to a private Hetzner Object Storage bucket. Approved photos go through the authenticated API, with media CDN caching deferred. Before inviting testers, verify a restore and run a low-volume smoke test from a phone on cellular through sign-in, background upload, publication, and voting. [Hosted configuration](../../README.md#environment-profiles) · [Backup retention](../../README.md#backup-retention)
   Keep Kratos self-service registration disabled in the tester namespace. The Mac `./scripts/dev` launcher enables registration for synthetic fixtures. Build the tester app with `SELF_REGISTRATION_OPEN=false`. On the identity host, or with the private admin service forwarded to loopback, provision each approved address using `node scripts/admit-beta-account.mjs < private-invited-address.txt`. First sign-in requires the emailed code. Verify an admitted login and a denied registration at the tester origin before opening access.
6. Provision monitoring in the workstation namespace with its own credentials and per-pod scrape targets. Use the [monitoring configuration](../../config/observability) for dashboards, rules and log allowlists. Mount a shared log directory read-only in Alloy and give each Spring instance its own `RATING_LOG_FILE` in that directory. Set `RATING_LOG_FILE_FORMAT=logstash`, `RATING_TRACING_EXPORT=true`, and the private `RATING_OTLP_TRACES_URL` for each instance. Supply private node-exporter addresses with `monitoring.hostTargets` for host disk, CPU and textfile backup metrics. Verify the host target is up before measuring. Sample the benchmark project once per minute using pod resource metrics. Capture runner CPU, memory and dropped iterations separately. Keep Alertmanager on Mailpit for synthetic tests. Start GlitchTip when testing mobile crash ingestion. [Telemetry settings and verification](../adr/todo/0003-privacy-and-gdpr.md)

## Physical Android and iPhone Simulator

The device session uses the same native split as the first load baseline. Use a fresh disposable cluster/context, state directory and database for this session. Keep the handset, Mac and cluster on a private routed network. Give Android a stable private address. Preserve its source IP to the ingress Service. Test that the phone can reach 18443 and cannot reach the admin port, database, Redis or moderator. Device DNS must resolve `api`, `auth`, `objects` and `photos.objects` under the rehearsal domain to the **ingress** IP, including for the iPhone Simulator. Only the native API uses its bundle’s hosts file for the private S3 worker endpoint. Firebase and Google OAuth use normal public DNS and the JDK trust anchors on the sender.

1. Choose a subdomain in the operator's Cloudflare zone. Use private/split DNS records and obtain a publicly trusted certificate valid for all four names, including the nested bucket name. Use DNS validation. Put the certificate and private key in the dedicated namespace as a Kubernetes TLS Secret named `device-tls`. The certificate must chain to a CA trusted by Android, iOS and the Mac JDK. Set `BENCH_CONTEXT` and a new `BENCH_STATE_DIR`. On a fresh cluster, create `howuliking-bench` and label it `purpose=howuliking-synthetic` before creating the TLS Secret. Follow the regular build/import steps with `BENCH_MODEL=true`.
2. Install the device profile. The chart requires a real model, one native sender and API enqueueing. Fixture load commands refuse this installation. The workstation launcher and the database remain isolated from tester and production data.

```sh
chart=config/benchmarks/workstation/chart
scripts/workstation-bench init
scripts/workstation-bench install -f "$chart/values-workstation.yaml" \
  --set-string nativeHost="$BENCH_MAC_IP",device.androidIP="$ANDROID_VPN_IP",device.domain="$DEVICE_DOMAIN",device.firebaseProject="$DEV_FIREBASE_PROJECT" \
  --set sender.enqueue=true
scripts/workstation-native prepare .data/native-device
# On the Mac with the private bundle and matching JARs, in separate terminals:
scripts/workstation-native run .data/native-device api-a backend/target/how-u-liking-*.jar
scripts/workstation-native run .data/native-device sender-a notification-service/target/notification-service-*.jar --credentials "$DEV_FIREBASE_ADC"
```

3. Build the signed Android dev variant for `com.howuliking.app.dev` with the matching `GOOGLE_SERVICES_ANDROID`, `APP_PROFILE=dev`, `EXPO_PUBLIC_API_URL=https://api.<domain>:18443` and `EXPO_PUBLIC_AUTH_URL=https://auth.<domain>:18443`. For the simulator use a separate clean checkout with the same dev profile and origins, unset both Firebase client file variables, and install dependencies. From the mobile workspace run `pnpm exec expo prebuild --platform ios` and `pnpm exec expo run:ios --configuration Release --device "$SIMULATOR_UDID"`. Export the profile and origins for both commands and set `EXPO_NO_DOTENV=1` to isolate them from local development. Provision two synthetic accounts and read login codes privately in Mailpit. Keep the Firebase service credential only on the sender Mac. The Android Firebase configuration identifies the client project. [Signed Android checklist](android-push-release-check.md) · [Firebase Android setup](https://firebase.google.com/docs/cloud-messaging/android/get-started)
4. Use the simulator as host and Android as voter. Upload detail and thumbnail, invite the phone, observe foreground/background/cold behavior, tap, cast an explicit zero and verify the host sees one ballot. Repeat with permission denied, opt-out, token rotation, revoked access and sign-out. Record producer commit, provider acceptance, OS tray arrival and authorized destination separately. The simulator covers the second account and UI. For verified HTTPS App Links, qualify the link domain on standard port 443 with the signed build’s package and certificate fingerprint. Signed iPhone/APNs delivery is a later device gate.
5. Capture Android cold launch, time to interactive ballot, final PUT to publication, and tap-to-content separately. With synthetic content, run `adb -s "$ANDROID_SERIAL" shell dumpsys gfxinfo com.howuliking.app.dev reset` before repeating the same gestures, then collect `gfxinfo ... framestats` and `dumpsys meminfo com.howuliking.app.dev`. Record device model, OS, refresh rate, build, network, thermal state and charging alongside janky frames and peak memory. Profile a repeat with Android Studio System Trace or Perfetto if a slow screen needs attribution. Repeat timing without profiling. Close the dev sender when finished. [Android frame measurements](https://developer.android.com/topic/performance/rendering/inspect-gpu-rendering)

## Invite-only HTTPS origin

The benchmark ingress belongs to the synthetic cluster. For tester traffic, run the [Nginx origin template](../../config/workstation/beta-ingress.conf.template) in the separate persistent beta environment. Use the candidate Nginx image with its standard template entrypoint.

1. Mount the template as the only file in `/etc/nginx/templates`. Set `NGINX_ENTRYPOINT_LOCAL_RESOLVERS=1`. Set `BETA_API_HOST` and `BETA_AUTH_HOST` to distinct public names in the tester’s Cloudflare zone. Set `BETA_ADMIN_HOST` to a third name resolved only on the private network. Set `BETA_API_UPSTREAM`, `BETA_KRATOS_PUBLIC` and `BETA_KRATOS_ADMIN` to the private service names and ports. Bind Kratos admin and the upstream API to the private network.
2. Mount the certificate chain and key for the origin names at `/run/beta-tls/fullchain.pem` and `/run/beta-tls/private.key`. Mount only the exported public signing keys at `/run/beta-keys/public.jwks.json`. Mount these directories read-only. Configure the mobile API and identity URLs, Kratos public URL, JWT issuer and backend verification URLs consistently with the tester hostnames.
3. Configure the named tunnel with an API hostname rule and an identity hostname rule, each targeting the private HTTPS origin on port 8443. Set each origin's TLS server name to its respective hostname and verify the certificate against a trusted CA. End the tunnel rules with a 404 catch-all. Restrict network access to 8443 to the dedicated connector. Set `BETA_TUNNEL_ADDRESS` to the connector's exact private socket peer address. Nginx trusts `CF-Connecting-IP` only from that peer, then replaces forwarded client headers before proxying. Login, verification and settings share a 30-request-per-minute limit per client with a burst of 12, covering flow creation and code submission. Force `Cache-Control: private, no-store` on `/v1/` and `/r`, `/f`, and `/t` deep-link responses, plus unlisted-path denials. Identity responses, including JWKS, use `private, no-store`. Leave the root, legal pages, and public association files on their existing origin cache policy. Keep the Cloudflare cache bypass rule scoped to these two hostnames and confirm responses report `BYPASS` or `DYNAMIC`. Run `python3 scripts/test-workstation-edge.py` to exercise the Helm-rendered Nginx with loopback-only cacheable API, identity, and storage fixtures. The separate signed-storage HTTPS origin must preserve the signed host, path, query and headers.
4. Set `RATING_AUTH_ADMIN_URL` to the private admin HTTPS origin on port 9443. Point `RATING_JWT_JWKS` to its `/.well-known/jwks.json` and keep the public auth URL as the JWT issuer. Allow only the API's private address or isolated backend subnet through the firewall and `BETA_BACKEND_CIDR`. Keep 9443 outside the tunnel. Set `RATING_AUTH_ADMIN_TOKEN` to a dedicated random 64-character hex value. Provision `/run/beta-secrets/admin-authorization.conf` read-only, using a private file generated by the secret manager with the line `if ($http_authorization != "Bearer <token>") { return 403; }`. Replace the placeholder during provisioning. Keep the bearer and rendered file outside source control.
5. Before invitations, exercise admitted email-code sign-in, an authenticated API read, closed registration and the phone's signed storage upload through their real origins. Verify private listener isolation, a fresh-auth deletion of a disposable account and the absence of identifiers, credentials and URL queries from origin and tunnel logs. The Nginx access log records response status, elapsed time and upstream status. Use the backend request diagnostics and private metrics to investigate errors.

The API defaults to 20 friend requests, 10 friend links, 100 new invitation recipients across rounds, and 10 reports per account in a 24-hour window. A denied write returns HTTP 429, an action-specific error code and `Retry-After`. Replaying a committed invitation uses its original result. Tune the four `RATING_ACTION_BUDGET_*` limits and window with the workstation test results. The per-round limit of 100 active recipients also applies.

### Android over the named tunnel

Set `BETA_API_HOST` and `BETA_AUTH_HOST` to the two public DNS names configured on the named tunnel. Supply the internal keystore (alias `beta-dev`) and its password file through `ANDROID_KEYSTORE_HOW_U_LIKING_ENV` and `ANDROID_KEYSTORE_PASSWORD_FILE_HOW_U_LIKING_ENV`. Set `GOOGLE_SERVICES_ANDROID_DEV_HOW_U_LIKING_ENV` to the matching beta Firebase client file. Configure the API with `RATING_ANDROID_PACKAGE_ID=com.howuliking.app.dev`, the matching `RATING_ANDROID_CERT_SHA256` and `RATING_APP_SCHEME=howuliking-dev` for this rehearsal. On Fedora, set `MOBILE_ANDROID_JAVA_HOME` to the Android Studio JBR for Gradle and use the project’s Java 25 for API generation.

```sh
./scripts/dev api:generate
scripts/android-https-apk "https://$BETA_API_HOST" "https://$BETA_AUTH_HOST"
adb -s "$ANDROID_SERIAL" install -r .dev/mobile/android-dev-https.apk
adb -s "$ANDROID_SERIAL" shell pm verify-app-links --re-verify com.howuliking.app.dev
adb -s "$ANDROID_SERIAL" shell pm get-app-links com.howuliking.app.dev
```

The association check should eventually show the API hostname as `verified`. Test from the device using ordinary DNS with no Metro or ADB reverse. On the API hostname, expect the support page and matching Android association to return 200, anonymous `/v1/me` to return Spring’s 401, and `/actuator/health/readiness` to return 404. On the auth hostname, check the public JWKS against the origin’s exported public keys and expect 404 for admin and registration. Then sign in with an admitted account, complete profile setup, reopen the app and confirm the saved profile. For invitation readiness, also complete the two-account photo and ballot flow on the signed distribution candidate with the intended storage and moderation services. [Acceptance cases](../adr/todo/0008-beta-user-testing-and-release-evidence.md#a-session-a-tester-can-run)

## Start the stack and verify recovery

Build the rehearsal from this checkout. The chart creates its own labeled namespace through the launcher. Services use ClusterIP addresses. The default policy admits namespace pods. Native placement also permits the Mac’s private address to reach the specific dependency ports it needs. The forward binds private HTTPS to loopback. Use loopback for the forwarded smoke and fault drill. For capacity runs, point the Linux runner directly at the ingress Service IP. Trust only the generated CA for those requests. Use the private runner host mappings described [below](#prepare-the-linux-runner) before starting the smoke.

```sh
export BENCH_CONTEXT=your-disposable-k3s-context
scripts/workstation-bench init
BENCH_MODEL=true scripts/workstation-bench build
scripts/workstation-bench archive
sudo k3s ctr images import .data/workstation-bench/candidate-images.tar
scripts/workstation-bench lint
```

Fresh installations use a dedicated `kratos` PostgreSQL database and login on the core primary. The app and sender share `howuliking` behind PgDog. Optional Umami uses its own PostgreSQL. A release with an existing Kratos SQLite claim must keep `--set identityStore=sqlite` for in-place upgrades. Use a fresh disposable cluster and state directory to qualify the PostgreSQL configuration. Keep a matching database and identity backup for any live cutover.

### Native MacBook Java first

1. Give the MacBook a stable RFC 1918 IPv4 address. Use a private routed VPN to the workstation. Route the cluster Service CIDR from the Mac through Linux and preserve the Mac’s source address. Linux pods must be able to reach that Mac address. Limit that route at the workstation firewall to this rehearsal. On the Mac allow the Linux pod/node sources to reach TCP 18080 and 18082 (APIs) and 18081 and 18083 (sender metrics). PgDog, Redis and the synthetic moderator use unencrypted application protocols inside the private tunnel. The managed Hetzner bucket is outside this synthetic test.
2. Install from the workstation. Apply the [5950X workstation values](application-chart.md#workstation-sizing) from the first installation and supply the actual Mac address. The native release keeps the Spring Deployments at zero, runs Flyway in a Job on the direct primary, and configures Nginx and Prometheus for native processes. `install` waits for migration completion. The benchmark runner and signing key stay on Linux.

```sh
export BENCH_MAC_IP=192.168.50.20  # replace with the MacBook VPN address
ws=config/benchmarks/workstation/chart/values-workstation.yaml
native_settings="nativeHost=$BENCH_MAC_IP,moderation=fixture,monitoring.enabled=true,tracing.enabled=true"
scripts/workstation-bench install -f "$ws" --set "$native_settings"
scripts/workstation-native prepare .data/native-baseline
```

3. Copy only the generated private `.data/native-baseline` directory to the Mac over SSH. It contains the per-service runtime credentials, the public CA truststore and `hosts.txt`. Map the four benchmark DNS names on the Mac using the two Service addresses in the bundle. For the signed-device domain, use the client DNS and per-JVM mapping described above. If enabling the optional Umami export for native processes, supply a private JDBC address resolvable and reachable from the Mac. The Linux runner resolves the same signed names to the **ingress** Service IP. Verify routes, TLS, and that unauthorized clients cannot reach the private listeners. Refresh the bundle and host mappings after changing services, secrets, moderation, tracing or push settings.
4. On the Mac use the same checkout and Java 25. Start one process per terminal. The launcher binds the private address and selects the fixture sender. Each JVM writes its own local structured log. Metrics and enabled traces go to Linux. Cluster Alloy tails its pod volumes, so retain the Mac logs with the split-host run.

```sh
backend/mvnw -B -ntp -f pom.xml -DskipTests package
scripts/workstation-native run .data/native-baseline api-a backend/target/how-u-liking-*.jar
# Separate terminal
scripts/workstation-native run .data/native-baseline sender-a notification-service/target/notification-service-*.jar
```

5. Verify the named A readiness route through Nginx, one healthy API and one sender scrape, and one signed photo upload and authorized read. Run the capacity ladder below. For the second native API, start `api-b` with the same API JAR on port 18082. Verify its direct private readiness, then repeat `scripts/workstation-bench install -f "$ws" --set "$native_settings" --set api.b=1`. Verify both named readiness routes and scrapes before repeating identical traffic. Native Nginx uses the configured addresses. The operator adds ready processes and removes them before shutdown. For sender scaling, keep the API count fixed, enable `sender.enqueue=true`, refresh the bundle and restart the APIs, then start `sender-b` and set `sender.replicas=2` for its scrape target. Stop native processes before switching placement so old workers cannot keep claiming jobs.

### Interpret the whole-system run

| Signal | Exercise and interpretation |
| --- | --- |
| Identity, routing and logs | Sign in, send, receive and vote through Nginx. Match request IDs and time windows in redacted application logs, metrics and traces. Inspect private sender links, per-instance scrapes and alert delivery. Keep URLs with query strings, tokens, photos, account IDs and private payloads out of exports. |
| Circuit and timeout behavior | During the fixture run stall storage and moderation, take Redis down, delay the provider and interrupt the primary separately. The subscription cache backs off for 15 seconds and falls back to PostgreSQL. Record recovery after the next eligible request. For the other dependencies inspect their implemented timeouts, retry/lease behavior, queue drain and readiness. Moderation failure must hold publication. Verify normal votes continue during stalled external calls and that long transactions are absent on the primary. |
| DB and workers | Capture pg_stat_statements deltas, transaction duration, lock waits, WAL and disk rate, replication lag, Hikari wait, PgDog checkouts, CPU and heap in the same interval as backlog age. Compare one and two APIs with sender count fixed, then one and two fixture senders at fixed API load. |
| End-user versus service timing | Compare the observed Android timeline with Nginx/API latency, photo queue wait, inference, sender local batch time and separate provider wait. Use the Linux runner for repeatable offered load. Run device probes at a fixed rate and identify whether the simulator or runner competes for CPU. |

### Find the capacity of each placement

Use the Linux runner and keep its private DNS entries, telemetry and network path fixed. For sustained traffic, map the runner’s benchmark names to the ingress ClusterIP on Linux so the load avoids the Kubernetes API server. The loopback port-forward is sufficient for the short smoke and is required by the pod fault script. Warm up each topology and restore an equivalent migrated dataset between comparisons. A fresh run ID creates new ballots but leaves the previous seed on disk.

```sh
scripts/workstation-bench smoke
scripts/workstation-bench measure --load-percent=25 --seconds=300 > .data/workstation-bench/a-25.json
```

Repeat five-minute steps at 50%, 75% and 100%, and continue in increments of 25% while the previous step passes. Use a distinct evidence filename per placement, replica count and load. Narrow the gap around the first miss and confirm the highest passing rate for 30 minutes. At 100%, the workload is 80 fresh ballots/s, 160 Activity reads/s and 2,000 staggered viewers polling every 15 seconds. The pass targets are ballot p95 ≤ 500 ms, Activity p95 ≤ 300 ms, unexpected failures < 0.1%, zero dropped iterations and exact ballot reconciliation. Report the last passing and first failing rate, or the highest tested rate if every step passed. A saturated runner gives a lower bound. Compare one and two APIs at the same offered load first. Record achieved throughput, both JVMs, PgDog waits, DB CPU/I/O/locks, storage latency, moderation backlog and sender queue age. Keep the sender count and shared pool fixed.

Derive a capacity range from the highest **sustained passing mixed run**. For each operation divide its completed operations/s by its measured operations per active user per second at peak. Include signed uploads, moderation completions and eligible notification deliveries using their own units. Take the smallest supported user count across the simultaneous mix. For example, polling once per 15 seconds turns 100 completed polls/s into 1,500 simultaneously polling viewers under that assumption. It does not establish total active accounts. State the traffic mix, recipients per round, eligible installations, image sizes and an explicit planning reserve. Report one/two-instance efficiency at the same SLO, e.g. two-instance passing throughput divided by twice the one-instance result. Publish the first failing step, observed bottleneck, queue growth, trial spread and remaining hardware headroom. Re-run on the intended Hetzner size before setting a beta admission limit.

The capacity generator drives ballots, Activity and closed-result reads. Add `--uploads-per-minute=12` to drive a fixed concurrent photo stream with rotating owners, signed detail and thumbnail PUTs, and status polling. Every successful publication is followed by authorized reads of both variants. Each HTTP 200 response must match the bytes uploaded for that variant. A mismatch counts as an invalid response and fails the run. The JSON includes publication p95 and failures by stage. Photo stream bytes include both approved reads. Hold the chosen upload rate and image pair constant for replica and model comparisons. Compare real CPU inference with the fast fixture at the same upload rate, and repeat the eight-stall recovery test on the two-pod topology. The 30-minute mixed release gate also requires telemetry and stalled uploads. [Release gate](../adr/in-progress/0001-workstation-beta-and-performance-testing.md#public-beta-release-gate)

### Repeat with application pods on Linux

With native processes stopped, install the chart with the single-pod defaults. The same seed, rates and metrics now measure the all-Linux placement.

```sh
ws=config/benchmarks/workstation/chart/values-workstation.yaml
bench_settings=nativeHost=,moderation=fixture,monitoring.enabled=true,tracing.enabled=true
scripts/workstation-bench install -f "$ws" --set "$bench_settings" --set api.a=1,api.b=0
# In a separate workstation terminal using the same BENCH_CONTEXT
scripts/workstation-bench forward
# Run smoke using the forward. For measure, resolve the names to the ingress Service IP.
scripts/workstation-bench smoke
scripts/workstation-bench measure > .data/workstation-bench/one-api.json
```

`smoke` checks the wiring in 30 seconds. `measure` seeds fresh identities and runs the 30-minute ballot, Activity and closed-result workload. It exits nonzero on a missed target. Record that outcome and inspect saturation even if the single pod misses the release target. Use the optional upload stream for mixed traffic and the fault fixture for controlled stalls. For the replica comparison, keep the same images, limits per pod, upstream pool, moderation, telemetry, offered load and warm-up. Start from an equivalent database snapshot or clean, migrated volumes for each measured topology. Preserve the first result outside the test volumes.

```sh
# Same context, images and bench_settings as the single-pod run
scripts/workstation-bench install -f "$ws" --set "$bench_settings" --set api.a=1,api.b=1
# Reopen the private port-forward if the cluster or ingress was recreated.
scripts/workstation-bench smoke
scripts/workstation-bench measure > .data/workstation-bench/two-api.json
# After collecting steady-state results, enable the delay fixture for the separate drill.
scripts/workstation-bench install -f "$ws" --set "$bench_settings" --set api.b=1,moderation=fault
scripts/workstation-bench faults
```

The default storage class must support a single Linux node with ReadWriteOnce volumes. Import the candidate archive on every node used for this workload. Build produces content-tagged image references in the private state directory. Keep those references with the run record. Compare the image IDs and chart version before collecting timings. Set the per-pod Kubernetes requests and limits with `api.resources` and `sender.resources`. The fault profile uses a one-second API termination grace period to interrupt a lease holder. Other profiles allow thirty seconds for a normal rollout. When upgrading a running rehearsal from the earlier JDBC session-isolation implementation, replace both APIs and recycle PgDog before starting the workload. This discards previously pooled sessions with a changed isolation level. Reopen the port-forward when an upgrade replaces the ingress pod. The fault runner creates a fresh audience, pauses standby replay, interrupts the primary and removes one API holding photo leases. It restores the test resources on exit. Switch to `--set moderation=model` for the real-model comparison. Set `sender.enqueue=true` and `sender.replicas=2` for the two-sender fixture. The node resource metrics service provides `kubectl top pods`. GlitchTip and synthetic Umami have independent release procedures. Exercise each API pod through private ingress using signed synthetic identities. Use a controllable moderator and staged-object read proxy for the fault run, with four photo workers per API and a fresh synthetic audience.

1. Prove an explicit PgDog read reaches the standby. Obtain a valid results ETag and visible Activity on both APIs. Pause WAL replay, block the viewer through the API, confirm the standby still lacks the block, then require both APIs to deny the conditional read and omit the private Activity.
2. Stop only the benchmark primary and require HTTP 503 from both readiness probes while both liveness probes still return HTTP 200. Restore it. From the return of the start command, time each instance through readiness, an authorized read and a fresh ballot. Fail if either takes over 60 seconds. Replay each ballot on the peer and reconcile the stored count. The JSON records outage detection and the start-command duration separately.
3. Stall eight staged JPEG reads, then eight moderation calls. In each case observe the occupied workers, zero checked-out connections on both Hikari pools, no idle database transaction, and a successful fresh vote and Activity read. Kill one API while it holds upload claims. Replay the same Sends on its peer, release the stall and allow the real two-minute leases to expire. Require eight completed jobs, one round, invitation and Activity item per Send, stable receipts, and readable approved photos before restoring the first API.

Collect the build revision, limits, timings and results before disposing of the namespace. Repeat with real CPU moderation and the same offered load.

## Exercise the push sender

Enable API enqueueing, Redis and a local-profile fixture worker in the synthetic namespace. Compare zero provider delay with 750 ms per batch. Scrape each native sender or pod independently and confirm both appear in Grafana when testing two senders.

The push-enabled fixture enables the private Redis scrape. Check **Redis health and capacity** for one healthy exporter and Redis server. Record server CPU, peak RSS, command rate, expirations and evictions over the same window as sender cache read/fill P96, calls, failures and account lookup outcomes. On the disposable stack, stop Redis with a pending event. Verify that the exporter stays reachable, the Redis health warning fires after two minutes, and poll-driven claims drain while the sender stays ready. Restart Redis, allow a 30-second scrape and alert evaluation, then confirm recovery of the subscriber and cache fills. [Redis and sender signals](../adr/done/0005-push-notification-service.md#operating-the-sender)

Register a distinct synthetic token per installation through the device API. Use `local-fixture-<uuid>` for success, `local-fixture-unregistered-<uuid>` for confirmed unregistration, `local-fixture-reject-<uuid>` for permanent rejection, and `local-fixture-retry-once-<uuid>` for a transient failure followed by acceptance. In a mixed batch, verify the first group drains, only the unregistered phones lose their binding, and only transient failures become due again. Compare full-batch `local_us` and `provider_us` with equal workload, warm-up and worker count. Record cold batches separately. [Sender P96 and resource gates](../adr/in-progress/0001-workstation-beta-and-performance-testing.md#push-sender-qualification)

To reproduce a crash between acceptance and acknowledgement, start a single delayed fixture worker with `LOGGING_LEVEL_APP_HOWULIKING_NOTIFICATIONS_FIXTURE=TRACE` and send one all-success batch. This local logger records each synthetic dispatch ID and outcome as the fixture returns. Keep it off for timing runs. During the delay, hold a row lock on one of its already-claimed deliveries in a separate primary transaction. Wait until PostgreSQL reports the worker’s acknowledgement delete waiting for that lock. Record the blocked acknowledgement’s database session ID. Kill the sender and terminate that specific blocked database session on the disposable primary before releasing the lock. A statement already received by PostgreSQL can otherwise finish after its client exits. Confirm all claimed rows remain, start a replacement and let the two-minute lease expire. Verify the same logical dispatches are attempted again and the queue drains. The integration test exercises the same boundary by interrupting acknowledgement and expiring the lease on its disposable database.

### Linux sender measurements, 29 November 2026

**All 24 trials passed the 500 ms local P96 target.** Three independent trials per condition measured 25,409 warm full batches. The sender histograms and redacted batch logs agreed on 25,400 batches within 500 ms. Both durable queues drained after every trial. Each trial started with a fresh disposable primary, one API, PgDog and one or two local fixture senders. The signed API registered two installations for each of 100 synthetic voters. Three concurrent clients invited those voters to distinct rounds, submitted one first ballot per round and read Activity. A separate 64-batch warm-up preceded each timed burst.

The three values in each cell follow trial order. Local P96 uses nearest rank on full batches of 25. Provider P96 is measured separately. The last column includes API submission, queue drain and any retry backoff.

| Provider / cache | Senders | Full batches | Partial batches | Local P96, ms | Provider P96 range, ms | Burst to drain, s |
| --- | --- | --- | --- | --- | --- | --- |
| Immediate | One | 1,056 / 1,056 / 1,056 | 0 / 0 / 0 | 258.215 / 187.875 / 201.324 | 0.009–0.010 | 39.5–66.2 |
| Immediate | Two | 1,056 / 1,056 / 1,056 | 0 / 0 / 0 | 211.999 / 201.902 / 203.878 | 0.011–0.013 | 30.3–33.2 |
| 750 ms, mixed | One | 1,069 / 1,068 / 1,069 | 39 / 42 / 40 | 150.156 / 153.660 / 149.103 | 750.092–750.093 | 910.2–917.3 |
| 750 ms, mixed | Two | 1,065 / 1,065 / 1,065 | 101 / 98 / 105 | 162.355 / 168.671 / 155.326 | 750.095–750.096 | 497.2–499.8 |
| Eviction pressure | One | 1,056 / 1,056 / 1,056 | 0 / 0 / 0 | 206.009 / 202.685 / 204.735 | 0.008–0.009 | 41.9–42.9 |
| Eviction pressure | Two | 1,056 / 1,056 / 1,056 | 0 / 0 / 0 | 198.058 / 186.325 / 210.155 | 0.011–0.012 | 27.5–34.3 |
| Redis unavailable | One | 1,056 / 1,056 / 1,056 | 0 / 0 / 0 | 197.201 / 203.431 / 205.594 | 0.010–0.011 | 40.7–44.1 |
| Redis unavailable | Two | 1,056 / 1,056 / 1,056 | 0 / 0 / 0 | 199.703 / 195.624 / 196.492 | 0.012 | 28.6–31.8 |

Each immediate or degraded-cache trial claimed 26,400 invitations across 132 rounds, accepted 26,136 and skipped 264 because the recipients had already voted. Each delayed trial used 130 rounds, with 186 success, eight retry-once, four reject and two unregistered fixture tokens at the start. Every delayed trial accepted 24,960, retried 1,040, rejected 520, skipped 260 and retired exactly two bindings. The other 198 bindings survived. Exhausted attempts were zero.

| Provider / cache | Senders | Pooled local p50 / p95 / p99, ms | Accepted/s | Peak RSS per worker / Redis, MiB | Worker + Redis CPU s per 1,000 claimed | PostgreSQL calls / execution s | Oldest due delivery observed, s |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Immediate | One | 6.96 / 202.30 / 262.85 | 394.7–662.2 | 253–264 / 23 | 0.137–0.195 | 11,389–11,837 / 24.4–50.5 | 19.7–42.0 |
| Immediate | Two | 6.48 / 202.64 / 216.10 | 787.5–861.7 | 240–260 / 23 | 0.191–0.225 | 11,701–11,815 / 45.4–49.7 | 16.4–19.2 |
| 750 ms, mixed | One | 5.53 / 138.65 / 191.95 | 27.2–27.4 | 261–272 / 23 | 0.827–0.835 | 27,156–27,393 / 20.9–21.7 | 713.8–718.2 |
| 750 ms, mixed | Two | 7.47 / 154.43 / 198.04 | 49.9–50.2 | 252–270 / 23 | 0.964–0.977 | 26,259–26,395 / 24.3–27.0 | 333.9–346.3 |
| Eviction pressure | One | 4.65 / 202.23 / 212.15 | 608.9–623.9 | 248–266 / 26 | 0.166–0.177 | 11,595–11,647 / 27.9–28.4 | 22.4–22.8 |
| Eviction pressure | Two | 5.11 / 200.59 / 213.87 | 762.4–950.1 | 246–271 / 26 | 0.222–0.247 | 11,832–12,041 / 39.0–51.8 | 13.8–19.6 |
| Redis unavailable | One | 5.25 / 198.27 / 211.28 | 592.1–641.5 | 248–265 / stopped | 0.120–0.129 | 11,146–11,176 / 26.3–28.7 | 21.6–23.9 |
| Redis unavailable | Two | 4.75 / 195.08 / 210.61 | 822.7–915.1 | 243–262 / stopped | 0.168–0.186 | 11,374–11,448 / 40.5–45.2 | 15.3–17.4 |

Across the timed bursts, client p95 was 31.6–48.6 ms for adding 100 invites, 9.8–21.5 ms for the first ballot and 8.5–12.5 ms for Activity. Matched API-only controls with enqueueing disabled recorded 37.0–48.0, 15.4–18.7 and 8.3–11.7 ms respectively. Resources and queue age were sampled every two seconds. PostgreSQL totals include the API, workers and sampler. Mean per-trial sender Hikari acquisition time was 0.001–0.017 ms, with zero checkout timeouts or worker failures. In 14 separately sampled trials, every PgDog poll found zero clients waiting and its checkout-timeout counters stayed at zero. Every delayed-trial sample had zero idle-in-transaction sessions older than 500 ms.

The eviction fixture primed all 100 recipient keys, temporarily reduced the synthetic Redis memory limit to 4 MiB and applied approximately 1 MiB/s of 32 KiB cache writes under `allkeys-lru`. All six timed eviction runs began with zero of the 100 recipient keys still cached. Two eviction setup attempts ended before the timed burst. Priming was retried from fresh state, using smaller write batches in the last repetition. The timed pressure rate remained the same. The unavailable fixture stopped its private Redis container after warm-up. Read/fill P96 values below are upper bounds from the pooled authenticated histograms. Server evictions are counted from the end of priming through the post-drain read. Database lookups during Redis backoff are counted separately from failed Redis calls.

| Provider / cache | Senders | Redis reads / fills per trial | Read / fill P96 bounds, ms | Cache misses / unavailable lookups per trial | Server evictions after priming |
| --- | --- | --- | --- | --- | --- |
| Immediate | One | 134 / 0 | ≤ 5 / — | 0 / 0 | — |
| Immediate | Two | 263–271 / 0 | ≤ 5 / — | 0 / 0 | — |
| 750 ms, mixed | One | 132–133 / 1–2 | ≤ 1 / ≤ 5 | 0–1 / 0 | — |
| 750 ms, mixed | Two | 160–191 / 1 | ≤ 5 / ≤ 5 | 1 / 0 | — |
| Eviction pressure | One | 134–135 / 73–88 | ≤ 1 / ≤ 5 | 304–361 / 0 | 1,851–1,940 |
| Eviction pressure | Two | 266–268 / 75–97 | ≤ 5 / ≤ 5 | 377–452 / 0 | 1,366–1,613 |
| Redis unavailable | One | 1 / 2–3 | ≤ 1000 / ≤ 1000 | 0 / 10,941–12,094 | — |
| Redis unavailable | Two | 1–2 / 2–5 | ≤ 1000 / ≤ 1000 | 0 / 19,178–21,586 | — |

A separate signed trial held pending work with Redis offline. It changed a category preference, revoked a session, transferred one installation to another account, blocked a sender, added a late registration, rotated a token on its current binding, voted and unsubscribed. Controlled fixture timestamps also expired an invitation and a first-ballot event. The provider received **exactly the 10 expected dispatch IDs** after 12 primary fallback lookups. Redis restarted empty and refilled its cache. A new invitation reached exactly the three intended installations on the recovered account, including the transferred one. Both queues emptied with zero duplicate attempts. Earlier packaged-worker drills recovered all six deliveries during a separate Redis outage and replayed the same 25 logical dispatch IDs after a crash between provider acceptance and acknowledgement. [Earlier packaged drills](../adr/done/workstation-and-privacy-evidence.md#mac-development-evidence-23-november-2026) · [Queue and cache integration tests](../../notification-service/src/test/java/app/howuliking/notifications/PushQueueTest.java)

The isolated Linux Compose network used PostgreSQL 17, PgDog 0.1.65 and the local provider. The runner checkout was `379a34f`. The API image was `owner-observe-v49` (`cc0d3b456257`) and the sender image was `subscriptions-v1` (`dbe24b7a10b0`). Memory limits were 640 MiB for the API, 384 MiB per sender, 96 MiB for Redis, 128 MiB for PgDog and 768 MiB for PostgreSQL. API, per-sender and shared PgDog pools were 8, 3 and 8. Each JVM used two active processors. The sender recovery poll ran every 100 ms for these queue bursts. Its default is 15 seconds. The run used authenticated per-sender scrapes and local logs with trace export disabled. Redacted per-batch timings, resource and metric deltas, controls and exact image digests are retained in `.data/workstation-bench/sender-2026-11-29-vvr2rj/`.

Use the fixed one-API fixture results for sender sizing. The [combined two-API run](#combined-sender-and-photo-workload-29-november-2026) records photo and ballot traffic during sender backlog. Verify the deployment polling interval, linked API/worker traces, per-replica dashboard and staffed alert on the target installation. Device and store qualification remain separate release activities. [Qualification matrix](../adr/in-progress/0001-workstation-beta-and-performance-testing.md#push-sender-qualification)

### Combined sender and photo workload, 29 November 2026

Two API pods behind Nginx and PgDog served a signed mixed workload for **120 seconds at 25% of the ADR target**. Each pod had one photo worker using the real CPU moderator in observe-only mode. The same primary, streaming standby and eight-connection PgDog primary pool served both pods and one local fixture sender. The sender used a 100 ms recovery poll and zero simulated provider delay. External delivery was disabled. Eight warm-up rounds and their 1,600 dispatch candidates were excluded.

| Workload over 120 seconds | Offered | Completed | Client P95 |
| --- | ---: | ---: | ---: |
| Fresh signed ballots | 2,400 | 2,400 verified | 9.2 ms |
| Signed Activity reads | 4,800 | 4,800 | 4.5 ms |
| Closed results, 500 staggered viewers | 4,000 | 4,000 | 5.3 ms |
| Photo rounds with signed detail and thumbnail uploads | 24 | 24 published and media verified | 1,038.7 ms |

All four streams had zero failures, invalid responses or dropped iterations. Photo publication P95 from the final PUT was 1,008 ms. During the same window, a second cohort submitted 132 signed invitations to 100 recipients apiece, then submitted 132 first ballots and read Activity 132 times. Every request returned HTTP 200. The 100 recipients had two synthetic installations each. The sender claimed **26,400 deliveries in 1,056 full batches**, accepted 26,136 and skipped 264 after eligibility checks. There were zero retries, rejections, exhausted deliveries or unregistrations. Full-batch local P96 was 110.311 ms. The separate provider fixture P96 was 0.010 ms.

The first and last completed sender batches were **29.798 seconds apart**. In that interval the primary recorded **596 fresh ballots and six published photo rounds** from the independent mixed workload. Across 60 samples about two seconds apart, the queues peaked at 9,232 intents and 22,600 deliveries. The oldest sampled intent was 9.378 seconds old and the oldest due delivery was 16.174 seconds old. Both queues drained. No sample showed a lock waiter or a long idle transaction. The 15-second metric scrapes recorded zero waiting Hikari and PgDog clients.

The release was restored to its original one-API, one-sender configuration with enqueueing disabled. Verification found zero registered fixture installations and both queues empty. Redacted timing and reconciliation files are under `.data/adr-0001-20261129-paired/combo-1795979846/`. The separate 30-minute full-load results are in the [Linux capacity measurements](../adr/in-progress/0001-workstation-beta-and-performance-testing.md#linux-workstation-measurements-29-november-2026).

## Prepare the Linux runner

Run the seed and traffic generator on Linux for both native MacBook and all-K3s measurements. Record Mac CPU, JVM heap, network RTT and throughput as well as the Linux metrics for the split placement.

In the Linux runner’s private hosts file, map `api.bench.test a.bench.test b.bench.test auth.bench.test objects.bench.test photos.objects.bench.test` to the IP from `kubectl --context "$BENCH_CONTEXT" -n howuliking-bench get service ingress -o jsonpath='{.spec.clusterIP}'`. Use 127.0.0.1 with the forward for a short smoke. The fault drill always uses the loopback forward. Set `BENCH_API=https://api.bench.test:18443`, `BENCH_ISSUER=https://auth.bench.test:18443/`, `BENCH_SIGNING_JWKS=$PWD/.data/workstation-bench/keys/signing.jwks.json` and `NODE_EXTRA_CA_CERTS=$PWD/.data/workstation-bench/ca.crt`. Generate seed SQL with `node scripts/beta-capacity.mjs seed "$bench_run"` and load it into the disposable primary with the application search path. Run `node scripts/beta-capacity.mjs run "$bench_run"` from the workstation runner and save its JSON. [Workload runner](../../scripts/beta-capacity.mjs) · [Fixture SQL](../../scripts/fixtures/beta-capacity.sql)

For a 30-second wiring check, append `--smoke` after `"$bench_run"` on both the seed and runner commands. Use a new run ID for every measurement. The full seed prepares 144,000 eligible voter/round pairs, with each successive 100 ballots converging on one round, and 2,000 viewers who have already voted on closed rounds. The three independent streams measure fresh votes, visible notifications and conditional closed-result reads including response transfer. Before timing, the runner authenticates as the fixture host and checks the expected audience and zero recorded votes on every open round. After timing it reconciles each round’s recorded count with successful submissions. Each closed viewer must receive an ETag on its initial read and a 304 on unchanged conditional reads. Each stream records statuses, invalid responses, transport failures, drops, bytes and p50/p95/p99 in milliseconds. The exit status checks the traffic and latency targets in [ADR 0001](../adr/in-progress/0001-workstation-beta-and-performance-testing.md#public-beta-release-gate).

Run the mixed workload with the eight delayed uploads and telemetry described below. Seed approved photo objects for the upload and device scenarios. During a separate fault window, pause standby replay after an authorized viewer receives an ETag. Block that viewer through the API. Confirm the standby still lacks the block and both instances deny the old conditional request and omit private rows from Activity. Then interrupt and restore the disposable primary. Timestamp loss and return of readiness at both instances, and the first successful fresh vote and authorized read after restoration. Enforce the 60-second recovery gate separately from steady-state latency and error measurements. Check stored ballot counts against successful fresh votes and verify each upload publishes once.

Give each new ballot a fresh voter and round pair. Exact replays return the recorded receipt and skip the new-ballot work. Use enough upload owners to stay below the app limit of ten new reservations per account per minute in capacity runs. Verify the `429` and `Retry-After` behavior separately. The default photo pair uses the checked-in karaoke artwork at 1200 × 800 with its EXIF and Photoshop segments removed, and the 128 × 128 karaoke thumbnail. Use `--thumbnail-file=/path/to/prepared-thumbnail.jpg` to substitute a valid synthetic JPEG thumbnail. Record the runner revision, file sizes and any override's SHA-256, and keep the same files and audience sizes across comparisons. The older runner used the 128 × 128 fixture for both PUTs by default. Use a fresh matched baseline when comparing publication and photo-stream timings. Check the resulting round, invitations and Activity separately when qualifying the full publication flow. [Detail artwork](../../apps/mobile/store/artwork/review-karaoke.jpg) · [Default thumbnail](../../scripts/fixtures/review-karaoke-square.jpg)

## Run the workloads

| Run | Traffic | What it measures |
| --- | --- | --- |
| API control | Feed and Activity reads, authenticated thumbnails, result polling, and fresh votes across rounds. | API, database, and media-read capacity without background upload work. |
| A · Real moderation | Same API traffic plus round uploads with the current OpenModerate CPU image. | End-to-end capacity including model inference on the workstation. |
| B · No model inference | Repeat A with the private fast fixture described below. | Capacity of the same app, PgDog, PostgreSQL, and storage path with inference removed. |
| Fault isolation | Eight in-flight uploads with storage delayed first and moderation delayed in a separate pass. Keep voting and Activity traffic running. | Connection and lock behavior while workers wait on external calls. |
| Vote contention | Submit fresh votes to one round, then distribute the same write rate across multiple rounds. | Round-lock wait and summary refresh cost. |

For run B, configure `RATING_MODERATION_URL` to a private benchmark-only fixture and set `RATING_MODERATION_API_KEY` to its test key. The fixture must accept an authenticated multipart `POST /v1/moderate` with the `file` part, consume the request body, and return HTTP `200` with `{"is_safe":true}`. Verify it receives both JPEG variants and that the normal publish and cleanup paths run. This preserves moderation HTTP overhead and removes inference. The existing blank-URL bypass is available only in the `local` profile for on-machine smoke tests. Keep the fixture address and key out of beta configuration. [Moderation client contract](../../backend/src/main/java/app/howuliking/media/OpenModerateClient.java)

1. Start from the same seeded snapshot or an equivalent fresh seed for each run. Warm the JVM, database, and model when present. Hold traffic at a steady rate long enough to see queue growth or recovery. Offer eight concurrent round uploads. With four workers on one pod, up to four jobs run at once and the rest queue. The two-pod drill can stall all eight simultaneously. Then step up the offered request and upload rates. Use a constant arrival rate for capacity runs and record dropped iterations and runner CPU use so load-generator saturation is visible.
2. Compare the real model and fixture at the same API replica count, dataset, rates, PgDog settings and `RATING_PHOTO_WORKERS` (default four per instance). Compare four and eight Hikari connections per app instance using `RATING_DB_POOL_SIZE`. Keep the PgDog upstream budget fixed during that comparison and record it. Then vary one setting per run, such as one versus two app instances or worker concurrency. Model GPU mode and Hetzner-sized resource limits are separate runs.
3. During fault isolation, confirm that workers reach the delayed call. Verify that those workers hold zero checked-out database connections or open transactions during the delay and that vote and Activity requests still complete. Correlate Hikari, PostgreSQL, and worker timing to identify connections owned by upload work. Allow delayed work to recover and verify that each accepted Send produces at most one round and that the queue drains. In a separate smoke test, make moderation return an error and confirm the round stays unpublished until it can be screened successfully. [Upload worker](../../backend/src/main/java/app/howuliking/media/MediaUploadJob.java)

4. During a separate recovery run, interrupt one API instance after it claims a photo job and direct the retry to its peer. Let the lease expire, then reconcile the published round, invitations and Activity against the original Send. Repeat a ballot submission through the other instance and verify the original receipt and one counted ballot. Capture the transaction or lease state before and after recovery.

## Measure and profile

| Area | Record |
| --- | --- |
| Linux load generator | Offered and achieved throughput, p50/p95/p99 by operation, dropped iterations, and status counts. Count `429` separately from timeouts and `5xx`. |
| Uploads | Reservation latency, signed PUT latency and bytes, time from final PUT to publication, total Send-to-publication time, nonterminal jobs and age, completed jobs per second, retries, and failures. A `202` records a reservation. Count publication when the job returns `SUCCEEDED`. |
| Spring and PgDog | Per-instance CPU and heap, GC pauses, Hikari active and pending connections, checkout latency and timeouts, PgDog waiters, and checked-out upstream connections. Scrape Spring's private Prometheus endpoint with its configured bearer token. Keep the request, trace and mobile attempt IDs for representative slow and failed operations. |
| PostgreSQL | Connections, transaction ages, lock waits and blockers, query time and calls, WAL replay lag, and disk latency. Enable `pg_stat_statements` on the benchmark server and compare per-run counter deltas. Inspect slow plans against the disposable seed data. [PostgreSQL monitoring](https://www.postgresql.org/docs/17/monitoring-stats.html) · [Query statistics](https://www.postgresql.org/docs/17/pgstatstatements.html) |
| Storage and workstation | Storage request latency, errors, and throughput. Record host CPU, memory, disk, and NIC use and per-container stats. Record GPU use and memory only for the GPU variant. |

Capture JFR on the workstation during a repeatable steady-load window and export the recordings to the run directory. For attach-based profiling, use the Java 25 **JDK** as the runtime image for the benchmark container, with the same app jar, JVM flags, and container limits. The shipped runtime Dockerfile uses a JRE. Set `BENCH_APP_POD` to the target API pod. For native Java, use the Mac JDK and attach to the process with `jcmd`. Use the Java process ID if an init wrapper takes PID `1`. Repeat for the second instance with a distinct output file.

```sh
kubectl --context "$BENCH_CONTEXT" -n howuliking-bench exec "$BENCH_APP_POD" -- jcmd 1 JFR.start \
  name=benchmark settings=profile duration=120s filename=/tmp/benchmark.jfr
# After the recording ends, copy the result out of the container.
kubectl --context "$BENCH_CONTEXT" -n howuliking-bench cp "${BENCH_APP_POD}:/tmp/benchmark.jfr" ./app-a.jfr
```

Use `jfr summary app-a.jfr` or JDK Mission Control on Linux. Compare JVM CPU, allocations, pauses, and blocking with the load, storage, and database metrics for that window. Keep profiled runs labeled so headline throughput comes from runs with the same diagnostics enabled. [JFR configuration](https://docs.oracle.com/en/java/javase/25/jfapi/flight-recorder-configurations.html) · [jcmd](https://docs.oracle.com/en/java/javase/25/docs/specs/man/jcmd.html)

## Compare PostgreSQL settings

Start with durable commits and disk-backed volumes. Size the planner’s cache estimate against the **database container** budget. Hold connection pools and worker counts fixed across trials. Enable `pg_stat_statements` (including the extension in the benchmark database) and `track_io_timing` for diagnostic runs. Collect aggregate counters by query ID and omit bind values.

Test WAL compression off versus LZ4 with five-minute checkpoints. Separately compare five- and fifteen-minute checkpoints at the same compression setting and WAL size. Run across multiple checkpoint cycles from equivalent seeds. Compare WAL bytes per successful vote, timed/requested checkpoints, disk writes, CPU, p95/p99 and crash recovery time. With concurrent votes and stalled uploads, capture transaction age, lock waits and pool checkout delays from both API instances. Use the fault and recovery gates above.

## Kubernetes rollout and scaling experiments

1. Establish the baseline on one K3s API pod using the same image, fresh equivalent seed, PgDog upstream budget, moderation mode, telemetry and offered load. Run one API topology at a time. Verify signed access, upload publication, per-pod scraping and primary-backed readiness through the benchmark ingress before collecting timings.
2. Repeat with two ready pods. Two is the maximum for this rehearsal. Start with API-only traffic, then repeat with uploads. Record per-pod CPU and memory, total Hikari capacity, active photo workers, PgDog checkout waits, PostgreSQL lock waits, publication backlog and the load generator’s dropped iterations. A growing DB lock wait or moderation queue identifies where to investigate before adding pods.
3. Roll a compatible API image under traffic one Deployment at a time. Use `kubectl --context "$BENCH_CONTEXT" -n howuliking-bench set image deploy/api-a api="$CANDIDATE_IMAGE"`, wait for its rollout and verify its named readiness before updating B. Reverse the sequence using the previous image for rollback. Reconcile the selected image in Helm afterwards. Each singleton Deployment uses Recreate, so its old pod terminates before the replacement starts during an upgrade. Separately delete a pod holding a photo lease and retry a ballot through its peer. Verify traffic reaches ready pods, each replay returns the original ballot receipt and each accepted upload publishes once. Interrupt the primary and check that readiness removes affected pods from routing while their restart counts stay stable. Use the [ADR 0004 latency, correctness and recovery gates](../adr/in-progress/0001-workstation-beta-and-performance-testing.md#public-beta-release-gate).
4. Keep replica counts fixed throughout each measurement. Compare the highest repeatable passing throughput and per-operation latency at identical offered load. If a second API leaves throughput flat while PgDog, PostgreSQL, storage or moderation queues grow, report that dependency as the next investigation. Profile before considering more replicas.

### Umami on the workstation

Build the patched collector with `podman build -t localhost/howuliking-umami:3.5.0-r1 config/images/umami`. Import that image and `localhost/howuliking-postgres:17-r2` into the cluster under those exact tags. Use fresh synthetic volumes. The patched primary uses PostgreSQL 17. Restore a compatible logical dump when moving from a different major version. After Umami starts, use the [exporter setup](umami.md#synthetic-exporter) with its private database and exclusively owned synthetic website. Create `synthetic-umami-export` in `howuliking-bench` from a private env file containing the JDBC URL with timeouts, website UUID and role password under the three `RATING_PRODUCT_EXPORT_*` keys in the chart. Enable `analytics.enabled=true,analytics.export=true` on the next chart upgrade. The synthetic Spring profile restricts export to the synthetic website. Restrict the Umami namespace to the operator and exporter using its namespace policies.

During ADR 0001 Phase 2, use the disposable K3s context and its default storage class. From the repository root, install the pinned community chart in a dedicated namespace and forward the UI to a loopback port. [Workstation values](../../config/benchmarks/workstation/umami-values.yaml) · [HelmForge chart](https://helmforge.dev/docs/charts/umami/)

```sh
helm install umami oci://ghcr.io/helmforgedev/helm/umami \
  --version 2.4.7 --namespace umami-bench --create-namespace \
  --values config/benchmarks/workstation/umami-values.yaml --wait
umami_deployment=$(kubectl -n umami-bench get deployment -l app.kubernetes.io/instance=umami -o name)
kubectl -n umami-bench port-forward "$umami_deployment" 3300:3000
```

Use the [benchmarking ADR](../adr/in-progress/0001-workstation-beta-and-performance-testing.md#umami-helm-qualification) for the checks and evidence.

## Record the capacity limit

Write down the revision, image versions, workload mix, dataset size, resource limits, moderation mode, pool sizes, worker count, measured rates and durations. Set latency and error targets before comparing runs. Report the highest sustained rate that meets those targets and keeps the publication queue stable, followed by the first rate that misses them. If every tested rate passes, report the highest measured rate as a lower bound. Note the first saturated resource or repeated wait and the evidence that identifies it.

If the real-moderation queue grows while run B stays stable, compare the model's throughput and CPU use with publication throughput. If both queues grow, inspect worker limits, storage latency, and publication transactions. If votes slow only when they converge on one round, check the round lock and summary refresh before increasing pool sizes. Repeat the representative workload after moving to Hetzner to check capacity under its actual limits.

After each independent run, export the workload JSON, configuration and limits (with secrets removed), counter deltas and JFR recordings outside the namespace. Verify the evidence is readable, then remove only the disposable namespace and its volumes. Recreate, migrate and reseed before the next comparison. Keep the same volumes when restarting services within a fault test.
