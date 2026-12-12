# Optional split-host rehearsal

Use this comparison only if requested. The owner transfers any private bundle. Routine development and qualification run on Linux.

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

3. Build the signed Android dev variant for `com.howuliking.app.dev` with the matching `GOOGLE_SERVICES_ANDROID`, `APP_PROFILE=dev`, `EXPO_PUBLIC_API_URL=https://api.<domain>:18443` and `EXPO_PUBLIC_AUTH_URL=https://auth.<domain>:18443`. For the simulator use a separate clean checkout with the same dev profile and origins, unset both Firebase client file variables, and install dependencies. From the mobile workspace run `pnpm exec expo prebuild --platform ios` and `pnpm exec expo run:ios --configuration Release --device "$SIMULATOR_UDID"`. Export the profile and origins for both commands and set `EXPO_NO_DOTENV=1` to isolate them from local development. Provision two synthetic accounts and read login codes privately in Mailpit. Keep the Firebase service credential only on the sender Mac. The Android Firebase configuration identifies the client project. [Signed Android checklist](../runbooks/android-push-release-check.md) · [Firebase Android setup](https://firebase.google.com/docs/cloud-messaging/android/get-started)
4. Use the simulator as host and Android as voter. Upload detail and thumbnail, invite the phone, observe foreground/background/cold behavior, tap, cast an explicit zero and verify the host sees one ballot. Repeat with permission denied, opt-out, token rotation, revoked access and sign-out. Record producer commit, provider acceptance, OS tray arrival and authorized destination separately. The simulator covers the second account and UI. For verified HTTPS App Links, qualify the link domain on standard port 443 with the signed build’s package and certificate fingerprint. Signed iPhone/APNs delivery is a later device gate.
5. Capture Android cold launch, time to interactive ballot, final PUT to publication, and tap-to-content separately. With synthetic content, run `adb -s "$ANDROID_SERIAL" shell dumpsys gfxinfo com.howuliking.app.dev reset` before repeating the same gestures, then collect `gfxinfo ... framestats` and `dumpsys meminfo com.howuliking.app.dev`. Record device model, OS, refresh rate, build, network, thermal state and charging alongside janky frames and peak memory. Profile a repeat with Android Studio System Trace or Perfetto if a slow screen needs attribution. Repeat timing without profiling. Close the dev sender when finished. [Android frame measurements](https://developer.android.com/topic/performance/rendering/inspect-gpu-rendering)

<a id="native-macbook-java-first"></a>

### Optional native MacBook Java comparison

1. Give the MacBook a stable RFC 1918 IPv4 address. Use a private routed VPN to the workstation. Route the cluster Service CIDR from the Mac through Linux and preserve the Mac’s source address. Linux pods must be able to reach that Mac address. Limit that route at the workstation firewall to this rehearsal. On the Mac allow the Linux pod/node sources to reach TCP 18080 and 18082 (APIs) and 18081 and 18083 (sender metrics). PgDog, Redis and the synthetic moderator use unencrypted application protocols inside the private tunnel. The managed Hetzner bucket is outside this synthetic test.
2. Install from the workstation. Apply the [5950X workstation values](../runbooks/application-chart.md#workstation-sizing) from the first installation and supply the actual Mac address. The native release keeps the Spring Deployments at zero, runs Flyway in a Job on the direct primary, and configures Nginx and Prometheus for native processes. `install` waits for migration completion. The benchmark runner and signing key stay on Linux.

```sh
export BENCH_MAC_IP=192.168.50.20  # replace with the MacBook VPN address
ws=config/benchmarks/workstation/chart/values-workstation.yaml
native_settings="nativeHost=$BENCH_MAC_IP,moderation=fixture,monitoring.enabled=true,tracing.enabled=true"
scripts/workstation-bench install -f "$ws" --set "$native_settings"
scripts/workstation-native prepare .data/native-baseline
```

3. The owner provides the generated private `.data/native-baseline` directory on the Mac. It contains the per-service runtime credentials, the public CA truststore and `hosts.txt`. Map the four benchmark DNS names on the Mac using the two Service addresses in the bundle. For the signed-device domain, use the client DNS and per-JVM mapping described above. If enabling the optional Umami export for native processes, supply a private JDBC address resolvable and reachable from the Mac. The Linux runner resolves the same signed names to the **ingress** Service IP. Verify routes, TLS, and that unauthorized clients cannot reach the private listeners. Refresh the bundle and host mappings after changing services, secrets, moderation, tracing or push settings.
4. On the Mac use the same checkout and Java 25. Start one process per terminal. The launcher binds the private address and selects the fixture sender. Each JVM writes its own local structured log. Metrics and enabled traces go to Linux. Cluster Alloy tails its pod volumes, so retain the Mac logs with the split-host run.

```sh
backend/mvnw -B -ntp -f pom.xml -DskipTests package
scripts/workstation-native run .data/native-baseline api-a backend/target/how-u-liking-*.jar
# Separate terminal
scripts/workstation-native run .data/native-baseline sender-a notification-service/target/notification-service-*.jar
```

5. Verify the named A readiness route through Nginx, one healthy API and one sender scrape, and one signed photo upload and authorized read. Run the capacity ladder below. For the second native API, start `api-b` with the same API JAR on port 18082. Verify its direct private readiness, then repeat `scripts/workstation-bench install -f "$ws" --set "$native_settings" --set api.b=1`. Verify both named readiness routes and scrapes before repeating identical traffic. Native Nginx uses the configured addresses. The operator adds ready processes and removes them before shutdown. For sender scaling, keep the API count fixed, enable `sender.enqueue=true`, refresh the bundle and restart the APIs, then start `sender-b` and set `sender.replicas=2` for its scrape target. Stop native processes before switching placement so old workers cannot keep claiming jobs.
