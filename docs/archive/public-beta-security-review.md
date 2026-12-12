# Public beta code and security review

The 21 November application review started from a clean checkout at `e0092ea`. This register follows the [first architecture review](../../ARCHITECTURE_REVIEW.md). The [beta checklist](../../TODO.md) tracks the wider release. Three independent GPT-6.2 Astra reviewers used extra-high reasoning for backend privacy, native privacy and release infrastructure. The coordinating review covered cross-stack behavior and integration checks. Hosted controls and device-only checks remain open until verified on their respective targets.

## Linux release candidates · 1 December 2026

The workstation builds require Alpine’s corrected OpenSSL libraries in the Kratos, OpenBao and nginx runtime layers. Trivy 0.76.2 scanned the Linux/amd64 images with the 1 December 19:01 UTC database. It reported zero Critical findings across the three. The table identifies the platform manifests exported after the disposable runtime checks. These are local release candidates.

| Image | Linux/amd64 manifest SHA-256 | High package findings |
| --- | --- | ---: |
| kratos | `a1d0bde820b92c429414dd0f4db9467497e50c3abae20c81ff32cb24d0829649` | 3 |
| openbao | `5e9850be69214e5284c21ac65952833f16eab41ff7549eecd2db08ce9d7ec2b7` | 0 |
| nginx | `0ab713ac185cdeb6392561ac4335b232c12f18d7acaff2763f7d3bd0b514c3a5` | 0 |

The three residual Kratos matches were CVE-2026-41567 and CVE-2026-42306 in the Docker module and CVE-2026-116587 in go-jose v3. A symbol check on the qualified executable found no Docker daemon symbols and no v3 JWK unmarshaller. The v4 unmarshaller was present. Keep the upstream module findings tracked on rebuilds. The scanner also reported missing advisory details for CVE-2026-140044 in its database.

The packaged identity images passed synthetic Kratos email-code sign-in, API session continuity and OpenBao Raft snapshot recovery. The ingress passed nginx configuration validation. The exporter checks the archived Linux manifest or configuration against the scanned immutable identity and writes checksum-verified Helm overrides. [Qualification runner](../../scripts/identity-candidates) · [Workstation image transfer](../../scripts/workstation-images)

The rebuilt API, migration runner and notification worker each had zero High or Critical findings across detected Ubuntu, JAR and Go packages. The current source tree and frozen pnpm lockfile, including development dependencies, also had zero High or Critical findings and zero secret detections. The private Helm render selected all 20 distinct image references from the application, monitoring and identity bundles.

The SeaweedFS derivative retains the pinned 4.55 image and updates libcrypto3 and libssl3 to 3.5.10-r0. Its exact Linux/amd64 image had zero High or Critical findings. The local object write, read and volume restore passed. [Storage recipe](../../config/images/storage/Dockerfile) · [Local recovery evidence](../runbooks/production-secrets.md#disposable-matched-restore--1-december-2026)

The CPU OCR candidate preserved both model checksums and returned identical responses to four synthetic inputs. Its updated Debian zstd library and removal of build-only pip and ensurepip cleared all previously reported High findings with a listed fix. It retained 13 distinct Debian advisories, across 53 affected package entries. The OpenModerate image matched the pinned runtime and CPU model and had the same counts, with no fixes listed for its distribution. Both scans had zero Critical findings. The CUDA OCR variant has a separate qualification path. [OCR image recipe](../../config/images/ppocr/Dockerfile) · [OpenModerate image recipe](../../config/openmoderate/Dockerfile)

All three External Secrets controllers on the workstation reported the same upstream release index as the published v2.15.0 image. The packaged Helm settings now pin that index and the packager verifies the controller chart archive against its official SHA-256. The Linux/amd64 controller manifest `sha256:a5bd805b3679f624c87168f3d55245df5a2b44688b5c8c1d2fdbc3f321ab1924` had zero High or Critical results across its detected Debian and Go packages. [Controller settings](../../config/workstation/values-external-secrets.yaml)

The running workstation connector used `cloudflare/cloudflared@sha256:55c7e3e8d89d5e8d20b75a82f3602cbf98e06db406e73e282073cfdc5a9a3af6`. The same database reported zero Critical and three High Debian package matches, two in libssl3t64 (CVE-2026-107494 and CVE-2026-124709) and one in libzstd1 (CVE-2026-124851). The shipped Go executable had zero High or Critical matches. Its ELF has no dynamic section and loads none of these libraries at startup. The distribution lists libzstd1 `1.5.7+dfsg-1+deb13u1` as fixed. On 1 December the running connector reported 2026.11.2, matching the latest vendor release and the scanned digest. Track these three findings when a new upstream image is available. The connector had no published host ports. Its received configuration matched both repository hostname rules, verified each origin certificate and ended in a 404 fallback. The origin NetworkPolicy allowed the connector’s exact address on 8443 and the API pod selector on 9443. [Cloudflare release](https://github.com/cloudflare/cloudflared/releases/tag/2026.11.2) · [Tunnel configuration](../../config/workstation/tunnel.json). The workstation chart installs a systemd unit for host-native deployments.

## Invited workstation infrastructure review · 28 November 2026

Reviewed the persistent K3s beta, Helm release `app` revision 13 (chart 0.15.0, Flyway V49). The checks used live Kubernetes configuration, authorization decisions, PostgreSQL privilege queries, two ordinary HTTPS requests and a local scan of eight deployed Linux/amd64 images. This audit covers the deployed controls and identified packages. Cloudflare account-wide settings, full network enforcement, restore from off-host backups and code-path reachability for the CVEs require separate evidence.

### Findings to carry into the next release

| Priority | Finding | Follow-up |
| --- | --- | --- |
| High | The **Kratos** binary contains four High package findings. **OpenBao** contains two, both for the same advisory in different major versions of go-jose. | For OpenBao, qualify a vendor image with go-jose v4 ≥4.1.6 and review the remaining v3 dependency. For Kratos, track the vendor’s disposition for each bundled library. Re-scan the pinned replacements and rehearse sign-in and OpenBao recovery before rollout. |
| Medium | The notification service has private ingress and restricted SQL grants. Its pod has no egress policy, and its container lacks an explicit privilege-escalation prohibition. Across the 19 running application-namespace pods, three set that prohibition on every regular container. | Start with the subscriptions-only worker. Qualify restricted egress for DNS, PgDog, Redis and the configured trace collector, drop unnecessary capabilities and exercise reconciliation before rolling out the policy. |
| Recovery | PostgreSQL has one primary, zero streaming standbys and WAL archiving disabled. Operator credential inputs and recovery material also exist on this workstation. File permissions alone do not establish independent custody. | Verify an encrypted off-host backup and a matched restore. Keep independent OpenBao recovery material and record the achieved recovery point. |
| Beta access | The single-owner moderator allowlist was empty. The app denies live owner review until the owner is assigned. | Assign the owner privately before relying on manual review for tester reports. The invited beta uses the documented email-code policy. |

### Candidate worker and dependency triage · 29 November 2026

Chart 0.15.3 qualified the subscriptions-only worker on the disposable stack. At that check the installed beta ran revision 14. On 1 December revision 15 enabled Firebase delivery on chart 0.15.1. [Worker acceptance](../adr/done/0005-push-notification-service.md#subscriptions-only-worker-hardening)

The six High **package** findings from the November 28 scan remain in the pinned binaries. The following dispositions apply only to the Linux/amd64 executables from the image configuration IDs in the scan table below. Recheck them on each rebuild. The inspection used defined Go text symbols, embedded function and package names, the upstream affected paths and the stable release dependency manifests.

| Image and advisory | Evidence and disposition |
| --- | --- |
| Kratos · CVE-2026-41567 and CVE-2026-42306 | Both Go advisories identify the Docker daemon package. The Kratos binary includes Docker client code. The daemon package path had zero occurrences in the executable and zero defined text symbols among 58,924 inspected. Classify both as **affected code absent in this executable**. Docker 28.5.2 is still in the affected range for the legacy module. [Go advisory 5746](https://pkg.go.dev/vuln/GO-2026-5746) · [Go advisory 5617](https://pkg.go.dev/vuln/GO-2026-5617) |
| Kratos · CVE-2026-116587 | The v3 root package contributed only its initializer to the defined text symbols. Its JSON subpackage is linked. The v3 JWK unmarshal and RSA key parser names were absent, while the corresponding v4 functions were present. The project build already pins v4.1.6. The v3 finding has **no affected parser identified in this executable**. Upstream lists no patched v3 release. [Kratos build](../../config/images/kratos/Dockerfile) · [go-jose advisory](https://github.com/go-jose/go-jose/security/advisories/GHSA-mgcc-cww5-fp2q) |
| Kratos · CVE-2026-32286 | Both affected pgproto3/v2 functions, `DataRow.Decode` and `Frontend.Receive`, are linked. The latest v2 release, 2.3.3, is affected. Keep this finding open for removal or migration of the transitive dependency and a signed sign-in regression test. [Go advisory 4518](https://pkg.go.dev/vuln/GO-2026-4518) · [Kratos v26.2.0 dependencies](https://github.com/ory/kratos/blob/v26.2.0/go.mod) |
| OpenBao · CVE-2026-116587, two module versions | The latest stable vendor release checked was 2.7.3. Its pinned amd64 binary contains the JWK and RSA key parsers for **both** v3.0.5 and v4.1.4. The v4 fix is available in go-jose 4.1.6. No stable OpenBao replacement containing the fix was identified, and v3 has no published patch. Keep both findings open. Qualify the next vendor candidate by exact digest, repeat the binary check and rehearse unseal and isolated Raft snapshot restore before promotion. [OpenBao v2.7.3 dependencies](https://github.com/openbao/openbao/blob/v2.7.3/go.mod) · [go-jose advisory](https://github.com/go-jose/go-jose/security/advisories/GHSA-mgcc-cww5-fp2q) |

### Identity and secrets image candidates · 30 November 2026

All three findings with affected code present in the November 29 review cleared in the **disposable Linux/amd64 candidates**. The live site still uses its previous images. Trivy 0.76.2 scanned the exported images with the November 29 19:07 UTC advisory database. The image configuration IDs below matched the disposable node's container runtime.

| Candidate | Change | Exact image scan |
| --- | --- | --- |
| Kratos v26.2.0-r3 · `sha256:13c477b1d7b7a6bf6ae8ed8df089115004f8241945866eb50470b6164da0df45` | Ory Pop's PostgreSQL URL parser uses the existing pgx/v5 driver. The bundled Ory transaction and error handlers use its PostgreSQL errors. The binary no longer contains pgproto3/v2. | CVE-2026-32286 cleared. Zero Critical and three High package findings remain. The two Docker daemon findings and the v3 JOSE finding retain their earlier binary-level disposition. The daemon package path and the v3 JWK unmarshal function were absent in r3. [Build and dependency guard](../../config/images/kratos/Dockerfile) |
| OpenBao v2.7.3+hul.1 · `sha256:1c9a3e6b519b7d1cd735747bcb6e7e1a2cc424bf804b7d4484e6a5eec8618566` | The downstream build uses CAP v0.16.0. The remaining Okta SDK v2 caller uses v4 signing and compact serialization. Go build metadata records go-jose/v4 v4.1.6 and excludes v3. The image retains the release UI and vendor runtime base. | Both CVE-2026-116587 entries cleared. Zero High and zero Critical findings. A synthetic Okta assertion retained its key ID, RS256 signature, issuer, subject and audience, and verification rejected a different key. [Build and dependency guards](../../config/images/openbao/Dockerfile) · [CAP release](https://github.com/hashicorp/cap/releases/tag/v0.16.0) · [JOSE advisory](https://github.com/go-jose/go-jose/security/advisories/GHSA-mgcc-cww5-fp2q) |

The checkout owns the small Pop and Okta source patches until their upstream consumers migrate. Rebuild and rescan each target architecture when updating either dependency. The stock OpenBao image remains pinned in the production chart. A future rollout of the downstream image requires a digest available to the target runtime, an independently retrievable backup and the operator's maintenance window. [Disposable sign-in and restore evidence](../adr/done/0013-workstation-acceptance-and-store-review.md#identity-and-raft-compatibility--30-november-2026)

On the Linux workstation, run `./scripts/identity-candidates` to repeat both amd64 builds, scan the images, and check signed access and Raft restore on the disposable stack. Use `--build-scan-only` to stop after the scans. The runner prints warnings and errors and writes the two scan reports under `.data/identity-candidates/`. A targeted High finding or any Critical finding fails the run. Other High findings appear as warnings. [Build and rehearsal script](../../scripts/identity-candidates)

### Effective controls

- **Exposure.** The k3d API port was published only on host loopback. The tunnel connector published no host ports. The sole Service with an external IP was `tunnel-origin`, bound to the private bridge on 8443. No NodePort or LoadBalancer Service was present. Normal public requests had valid TLS certificates and returned 401 for the unauthenticated account endpoint and 200 for the public signing keys.
- **Workload and secret access.** The app and data namespaces had default-deny ingress policies. Application, Redis, database, model and telemetry access had workload-specific ingress rules. OpenModerate and PP-OCRv5 had deny-all egress. No running application-namespace pod used privileged mode, host networking or a hostPath volume in its pod spec. The k3d node container itself runs privileged, making host administration part of the trust boundary.
- **Credentials.** K3s reported Secret encryption enabled with matching server hashes. All eleven ExternalSecrets were Ready. ESO used TLS with a configured CA and a namespace-scoped service account. Effective RBAC allowed its controller to read and update Secrets in the beta namespace and denied those verbs in `kube-system` and `external-secrets`. The beta default, log-reader and store-reader accounts could not get Kubernetes Secrets. The private kubeconfig was mode 0600 and the three inspected operator directories were 0700.
- **Notification isolation.** PostgreSQL reported TLS enabled. Its subscription-worker role could update the dirty-revision column, could not read the device-token column, and could not delete notification intents. API enqueue was disabled. Revision 13 had already passed the disposable cache-fill and queue-preservation check, plus 27 live metric and endpoint checks. [Notification-service configuration](../runbooks/application-chart.md#production-site-inputs)

The focused regression pass exercised three owner-authorization cases against disposable PostgreSQL, including ordinary-user denial and stale moderation decisions. The two changed mobile report test files also passed. The staged release snapshot was checked for credential patterns. Downloaded dataset shards and private operator files stay outside Git.

### Deployed image scan

Trivy 0.76.2 used its 28 November 2026 13:03 UTC advisory database. The scan covered OS and recognized application packages at High and Critical severity. Each image came from the workstation container runtime. Config digest prefixes identify the local amd64 variant. A finding counts one package/advisory pair. The six findings correspond to four distinct CVEs.

| Workload | Image config SHA-256 prefix | Critical | High |
| --- | --- | ---: | ---: |
| Spring API | `a75d73fe871a78e6` | 0 | 0 |
| Notification service | `39529af394d40af0` | 0 | 0 |
| NGINX | `bee34c11e709afa8` | 0 | 0 |
| Kratos | `a41f89969a5577f2` | 0 | 4 |
| PgDog | `1916296ee378c75c` | 0 | 0 |
| Redis | `530aa5c42b6ce7a1` | 0 | 0 |
| OpenBao | `2c755623159d92d5` | 0 | 2 |
| PostgreSQL | `fb99442974a12680` | 0 | 0 |

| Workload | Advisory | Bundled dependency | Fixed version listed by scanner |
| --- | --- | --- | --- |
| Kratos and OpenBao | CVE-2026-116587 | go-jose/v3 3.0.5 | None listed |
| Kratos | CVE-2026-32286 | pgproto3/v2 2.3.3 | None listed |
| Kratos | CVE-2026-41567 and CVE-2026-42306 | docker/docker 28.3.3+incompatible | None listed |
| OpenBao | CVE-2026-116587 | go-jose/v4 4.1.4 | 4.1.6 |

The scanner recognized OS packages for PgDog. That result does not establish coverage of statically linked Rust dependencies. Model images, GPU runtime, monitoring stack, node OS, ESO and tunnel binaries were outside this scan. [Trivy container scanning](https://trivy.dev/docs/latest/guide/target/container_image/) · [Kubernetes restricted pod controls](https://kubernetes.io/docs/concepts/security/pod-security-standards/#restricted)

### Workstation monitoring images · 1 December 2026

Trivy 0.76.2 used the cached advisory database updated at 19:01 UTC on 1 December. The scan matched the Linux/amd64 image configuration ID of each of the nine monitoring workloads in `howuliking-beta`. Eight images came from node exports. The Loki export lacked a layer, so its scan used the published AMD64 manifest and verified the configuration ID against the running pod. The scanner counted one advisory occurrence per OS package or detected application package in each binary. The deployed images had **zero Critical and 13 High occurrences across seven CVEs**. The host node exporter, the node OS and Compose-only workloads require separate scans. [Workstation chart image pins](../../config/benchmarks/workstation/chart/values.yaml) · [Compose image pins](../../compose.observability.yaml)

| Running image | AMD64 config SHA-256 prefix | Critical | High |
| --- | --- | ---: | ---: |
| Alertmanager 0.35.0 | `0f7fe4e2351f9f07` | 0 | 2 |
| Alloy 1.22.0 | `cfc0490b734a80d8` | 0 | 0 |
| Blackbox exporter 0.29.1 | `e6f02b1a6c427e2a` | 0 | 1 |
| Grafana 13.0.13 | `74f8bb8a01db4c8e` | 0 | 6 |
| Loki 3.6.22 | `bbcdcea9402f8617` | 0 | 0 |
| PostgreSQL exporter 0.21.1 | `d75080f7313a9dec` | 0 | 0 |
| Prometheus 3.16.0 | `9bd9cbec4bd4f33b` | 0 | 2 |
| Redis exporter 1.96.0 | `4f583440fd3117f7` | 0 | 0 |
| Tempo 2.10.10 | `7b8eb5c4235854c6` | 0 | 2 |

| Workload | Finding and component fix |
| --- | --- |
| Prometheus, Alertmanager, Blackbox exporter and Tempo | CVE-2026-78661 in `golang.org/x/net` versions 0.60.0 or 0.61.0. The HTML parser fix is in 0.62.0. The occurrence counts for Prometheus and Alertmanager include `promtool` and `amtool` respectively. [Go advisory](https://pkg.go.dev/vuln/GO-2026-6860) |
| Tempo | CVE-2026-116587 in `github.com/go-jose/go-jose/v4` 4.1.4. The component fix is in 4.1.6. [JOSE advisory](https://github.com/go-jose/go-jose/security/advisories/GHSA-mgcc-cww5-fp2q) |
| Grafana | CVE-2026-124709 in `libssl3` and `libcrypto3` 3.5.9-r0. Alpine lists 3.5.9-r2 as fixed. The Grafana binary also carries OpenFGA 1.18.3 (CVE-2026-137181, fixed in 1.23.0), Prometheus 0.305.3 (CVE-2026-42151, scanner fix 0.311.3), and a Tempo pseudo-version matching CVE-2026-21728 and CVE-2026-28377. Trivy reported missing advisory metadata for CVE-2026-140044 during the Grafana scan. That advisory's classification remains open. [Alpine advisory](https://security.alpinelinux.org/vuln/CVE-2026-124709) · [OpenFGA advisory](https://github.com/openfga/openfga/security/advisories/GHSA-637h-v79h-mvqf) |

Four official candidates were scanned by published AMD64 manifest digest with the same database. All returned zero Critical findings.

| Candidate | AMD64 manifest SHA-256 prefix | High | Disposition |
| --- | --- | ---: | --- |
| Alertmanager 0.35.1 | `9c6c44a21180ab1a` | 2 | Both executables retain `x/net` 0.61.0. [Release](https://github.com/prometheus/alertmanager/releases/tag/v0.35.1) |
| Grafana 13.0.14 | `f53020c55c86ec22` | 6 | Retains the same six occurrences as 13.0.13. [Release](https://github.com/grafana/grafana/releases/tag/v13.0.14) |
| Grafana 13.3.2 | `1b8b4d34bde1e7c9` | 18 | Clears the Prometheus finding. The two Alpine findings and OpenFGA finding persist. Tempo findings appear in the bundled data source, and other bundled data sources add `x/net` and Go standard-library findings. [Release](https://github.com/grafana/grafana/releases/tag/v13.3.2) |
| Tempo 3.1.1 | `24ded48437b98234` | 2 | Retains `x/net` 0.60.0 and go-jose/v4 4.1.4. [Release](https://github.com/grafana/tempo/releases/tag/v3.1.1) |

The deployed Prometheus and Blackbox versions were the latest official stable releases at review time. [Prometheus release](https://github.com/prometheus/prometheus/releases/tag/v3.16.0) · [Blackbox exporter release](https://github.com/prometheus/blackbox_exporter/releases/tag/v0.29.1)

#### Grafana OpenSSL candidate

The downstream image starts from the pinned Grafana 13.0.13 index. Its Alpine package install requires `libcrypto3` and `libssl3` at 3.5.9-r2 or newer and restores upstream UID 472. The qualified AMD64 image installed 3.5.10-r0 for both. In Trivy, both CVE-2026-124709 occurrences cleared and four High Go matches remained, with zero Critical findings. The exact manifest is `sha256:9b2beef560bc020b88ac86d210bc997915bf04db2aa8873c7196ba2b6d620820`. [Build recipe](../../config/images/grafana/Dockerfile)

The Compose service builds the derivative. `scripts/workstation-images monitoring` builds the same recipe and writes the image's pinned reference in the checksummed AMD64 monitoring bundle. Helm's default Grafana reference points to the upstream registry for standalone chart users. The workstation installer imports the bundle and applies its `images.json` overlay. The invited chart rendered with the candidate manifest. Network-disabled Docker instances of that exact image passed `/api/health` and loaded four dashboards and four data sources from Compose and six dashboards and three data sources from the rendered chart. Those checks covered startup, the runtime UID and provisioning. The live deployment retained its prior image. [Compose service](../../compose.observability.yaml) · [Image bundle builder](../../scripts/workstation-images) · [Workstation observability checks](../runbooks/workstation-observability.md)

#### Shipped Go binaries

The review read defined functions and the accompanying function name table from the shipped Go binaries. Filesystem layer digests for Prometheus, Alertmanager, Blackbox and Tempo matched the prior runtime exports. The Grafana derivative added one package layer to those of the running image. This evidence applies to the scanned AMD64 binaries. Runtime invocation by configured inputs remains unverified for linked functions.

| Advisory | Binary evidence and disposition |
| --- | --- |
| CVE-2026-78661 | The Go advisory's HTML parser entry points and parser internals had zero names in `prometheus`, `promtool`, `alertmanager`, `amtool`, `blackbox_exporter` and `tempo`. Keep the dependency updates on the vendor watch list. [Go advisory](https://pkg.go.dev/vuln/GO-2026-6860) |
| CVE-2026-21728 and CVE-2026-28377 | Grafana carries Tempo client and protobuf code. The Tempo query frontend, application and S3 backend packages had zero function names in the Grafana binary. [Query limit advisory](https://grafana.com/security/security-advisories/cve-2026-21728/) · [S3 configuration advisory](https://grafana.com/security/security-advisories/cve-2026-28377/) |
| CVE-2026-42151 | Grafana carries Azure AD configuration parsing and validation. The Prometheus configuration API handler had zero function names in Grafana. [Prometheus advisory](https://github.com/prometheus/prometheus/security/advisories/GHSA-wg65-39gg-5wfj) |
| CVE-2026-137181 | Grafana links OpenFGA's local checker and `CachedCheckResolver.ResolveCheck`, a function changed by the upstream fix. The feature gate below disables their provider in this deployment. The package finding remains open for upgrade. [OpenFGA fix](https://github.com/openfga/openfga/commit/9b420733fc2ef7607e3287405ebaad144c90775e) |
| CVE-2026-116587 | The running Tempo image links go-jose/v4's `(*JSONWebKey).UnmarshalJSON`. The configured SPIFFE gate disables its provider. The Tempo candidate below clears the package finding. [JOSE advisory](https://github.com/go-jose/go-jose/security/advisories/GHSA-mgcc-cww5-fp2q) |

#### Provider configuration and Tempo candidate

In Grafana 13.0.13, the default-off `zanzana` toggle controls the embedded OpenFGA server and its client. The pinned source selects no-op implementations for both when the toggle is false. Read-only inspection of the live deployment found no feature-toggle override, imported environment or custom Grafana settings mount. Compose and Helm now explicitly set `GF_FEATURE_TOGGLES_zanzana=false`. The Grafana candidate logged that setting and passed the health and provisioning checks with both configurations. The vendored OpenFGA finding remains open until an official image includes a fixed release. Recheck the disposition before enabling Zanzana. [Grafana provider source](https://github.com/grafana/grafana/blob/v13.0.13/pkg/services/authz/zanzana.go) · [Feature configuration](https://grafana.com/docs/grafana/latest/setup-grafana/configure-grafana/feature-toggles/)

In Tempo 2.10.10, the vendored gRPC SPIFFE path takes a configured trust bundle map and passes its keys to go-jose. The gRPC TLS bundle and file-watcher builders discard that setting when `GRPC_EXPERIMENTAL_XDS_MTLS_SPIFFE` is false, its default. The live deployment uses local trace storage and plain OTLP/gRPC. Its deployment has no xDS bootstrap or feature overrides. Compose and Helm now explicitly set the SPIFFE toggle false. [Vendored gRPC toggle](https://github.com/grpc/grpc-go/blob/v1.83.2/internal/envconfig/xds.go) · [gRPC SPIFFE configuration](https://github.com/grpc/proposal/blob/master/A87-mtls-spiffe-support.md)

The Tempo AMD64 candidate replaces only the vendored go-jose module with 4.1.6 and rebuilds the binary from checksummed Tempo 2.10.10 release source using Go 1.26.10, the upstream binary's Go version. The pinned runtime retains UID/GID `10001:10001` and the `/tempo` entry point. Trivy confirmed that CVE-2026-116587 cleared and returned one High package match for the x/net HTML parser and zero Critical findings. The rebuilt binary contains the HTML package initializer and zero parser names. The exact manifest is `sha256:a8f289b4da0ab08347a917e517d95d6b358be16aa44f847dd9ec4faa581def27`. Network-disabled Docker instances of that image passed readiness, synthetic OTLP/gRPC trace ingestion and trace lookup using both the Compose and rendered invited Helm configuration. Compose builds the candidate locally, and the workstation monitoring bundle uses the exact digest overlay for the two derivatives. The live site still uses the upstream images. [Tempo build recipe](../../config/images/tempo/Dockerfile) · [JOSE patch release](https://github.com/go-jose/go-jose/releases/tag/v4.1.6)

## Application findings and fixes · 21 November 2026

| Priority | Finding | Change and evidence |
| --- | --- | --- |
| High | A host could lose an additional-invite receipt on restart and send a private round to newly added group members. | The app persists the account, round, send key and explicit friend selection before dispatch. A retry uses the first receipt even after closure. The local store tests cover restart, a changed group, duplicate preparation, account isolation and failed storage. PostgreSQL tests cover exact counts and one Activity item per new invite. |
| High | The API accepted correctly signed tokens without the claims required for sign-out and immediate revocation. | The decoder now requires a canonical session UUID and a parseable provider session end. Protected calls always check the session revocation table. Decoder tests cover incomplete claims, signed-token validation and key rotation. The signed Kratos smoke covers issuance, revocation and a separate live session. |
| High | A moderator operation could wait for another transaction, then proceed after the operator was suspended or deleted. | Listing reports, resolving them and verified deletion now recheck and lock the active moderator inside the transaction. The PostgreSQL tests cover suspended operators and ordinary moderation. |
| Medium | Account deletion left upload receipts, fingerprints and correlation IDs indefinitely. | A bounded primary-database sweep removes terminal receipts belonging to deleted accounts after staging cleanup. PostgreSQL tests cover old deletions, outstanding staged bytes and active-account receipts. |
| Medium | Interrupted avatar preparations survived in Documents, and device backups could carry private state and crash consent. | Avatar preparations now use cache. Startup removes abandoned files after checking every account’s pending rounds. iOS excludes Documents from backup. Android disables app backup. Crash consent stays on the installation. Previously opted-in users must opt in once after upgrading. Cleanup tests cover multiple accounts, concurrent preparation and unreadable metadata. |
| Medium | Normal API JSON bodies had no application byte limit. Some array payloads accepted by the deserializer produced internal errors. | The API enforces a 1 MiB limit on declared and streamed bodies before deserialization. Mobile diagnostics retain their 16 KiB limit. Round questions, audiences, group members and ballots reject null elements. The contract documents the limits. |
| Medium | Host polls loaded and serialized every named ballot while that list was hidden. | The host requests a summary by default and asks for named ballots when expanding the list. The public API keeps the full result for existing clients. Integration checks cover both representations, ETags, voter privacy and zero scores. |
| Medium | Sending to a group performed several database writes per recipient and repeatedly searched a list under transaction locks. | Set membership replaces repeated list scans. Recipient insertion returns newly added IDs and Activity and optional push enqueueing use set-based writes in the same transaction. Duplicate sends avoid redundant summary refreshes. Existing concurrency, push and replay tests pass. |
| Medium | A stalled photo worker could miss alerts with fewer than nine processing jobs. Missing trace context also broke correlation after nested spans. | A queue-age gauge covers both uploading and processing after their next eligible claim time. Storage 4xx failures count separately from expected missing files. Nested instrumentation restores the outer log context. Promtool evaluated a single overdue job, recurring dependency failures and ordinary missing objects. |
| Medium | Opening the recipient picker mounted every friend and could start one photo request per friend. | Both entry points fetch 20 friends or groups per page. The API searches the authorized directory before pagination. Selection survives page changes. Target-device memory and media request counts remain to be measured. |
| Medium | The JavaScript lockfile contained two packages with known availability issues. | Updated glob and minimatch, then regenerated the lockfile. Both the registry audit and advisory metadata identify the former versions. [glob advisory](https://github.com/advisories/GHSA-3g3m-2fjr-6pw4) · [minimatch advisory](https://github.com/advisories/GHSA-g3hv-75wg-m249) |
| High | The Android release dependency graph included Gson 2.8.6 (CVE-2022-25647) and Commons IO 1.4 (CVE-2021-29425) through Expo modules. | The Expo prebuild now constrains Gson to 2.11.0 and Commons IO to 2.20.0. A release APK built, and the resolved Gradle graph contained the corrected versions. |
| Medium | The crash ingress example forwarded client headers and could log identifying request information. | The ingress now forwards only required headers and suppresses raw request logs for the crash hostname. A local Nginx fixture delivered a compressed envelope, denied other methods and paths, and checked headers and logs. |
| Medium | The moderation container could listen without an API key and claim readiness before its model loaded. | Startup requires a key. The health check requires a loaded model. The local container checks exercised missing credentials and both readiness states. |
| High | The dashboard server, two metrics exporters and the development mail sink contained critical component advisories. | Upgraded all four images, pinned their multi-platform indexes and verified dashboard provisioning, live scrape series and local mail delivery. The container inventory records the remaining findings. |
| Medium | CI actions used movable tags and checkout retained repository credentials. The local auth proxy image had a critical advisory. | All four CI actions now use verified release commit hashes and checkout drops credentials. The workflow parsed locally. Caddy 2.11.9 is pinned by digest. A disposable proxy preserved no-store on success and missing resources. The updated image scanned at zero critical and two high on ARM64 and AMD64. |

## Review coverage

| Area | Evidence and scope |
| --- | --- |
| Identity and authorization | Traced JWT validation, current account and session checks, sign-out, fresh-code deletion, moderator MFA, public link landings, private rounds, templates and media access. Tests include absent or denied credentials, blocks, declines and deletion. |
| Transactions and background work | Traced lock ordering, publication and ballot replay, summary refresh, group expansion, durable Activity, preference-aware push, photo leases, object cleanup and deletion retries. PostgreSQL and S3Mock provide local integration coverage. The earlier two-process smoke and measured summary timings are recorded in the architecture review. |
| UI and storage | Traced sign-in return paths, host and voter views, zero scores, pending submissions, invitation recovery, media variants, account switches, private files, backup and crash consent. Existing native accessibility and distribution gates remain in the beta checklist. |
| Observability and supply chain | Reviewed structured logs and correlation, alert predicates, dependency manifests and Git history. Gitleaks found one historical match, the literal UserDefaults key for storing the crash consent preference. It contained no credential. The staged patch scan flagged the same key in the lines that remove the old preference. The frozen pnpm install and registry audit passed. Trivy reported zero known advisories in the JavaScript lockfile, 247 packaged Spring Boot libraries, 178 external Maven components in the Android release runtime graph and 198 CocoaPods entries. Native platform binaries, tools and image packages have separate coverage. These results describe the versions and advisory data available on the review date. |

## Local verification

- `pnpm install --frozen-lockfile` and `./scripts/dev check` passed. The latter regenerated both API clients, passed 59 backend and 23 mobile tests, and type-checked the app. PostgreSQL and S3Mock ran in disposable containers.
- `node scripts/test-local-auth.mjs` passed against local Kratos and Mailpit. It covered fresh email verification, signed bearer access, immediate session revocation, account deletion, protected media, retries and zero-star ballots.
- The iPhone Simulator Release app sent an additional invitation through a proxy that discarded the successful response. After a process restart and a group membership change, **Check delivery** returned the original count of one. PostgreSQL contained one send receipt and one new Activity item. The later group member received no invitation. The installed app's Documents directory reported the backup-exclusion flag.
- The Android emulator opened the host's results in dark appearance, expanded named ballots, selected a group and reopened the round from a cold deep link. The rebuilt local Release APK carried `allowBackup=false`. All three Expo profile configurations resolved locally.
- Promtool validated nine rules and evaluated the overdue-worker and dependency-response alert fixtures. Release workflow parsing and local Caddy, Nginx and moderation fixtures passed. Hosted CI execution, container runtime configuration and alert receipt require separate release evidence.

## Container image scan

Each row counts distinct high and critical package/advisory pairs for the image and platform inspected. The [image findings CSV](../public-beta-image-findings.csv) records each outstanding pair, image configuration digest, installed version and available upstream fix. The five rebuilt service rows use the locally assembled Compose images. The database row also includes a separate scan of its distribution-packaged gosu binary. The API row covers its JRE base. Application libraries were scanned separately. Verify the exact assembled artifacts on the release platform.

| Service | Scanned image | Platform | Critical | High |
| --- | --- | --- | ---: | ---: |
| API runtime base | `docker.io/library/eclipse-temurin:25-jre` | amd64 | 0 | 0 |
| Auth proxy | `docker.io/library/caddy:2.11.9-alpine` | amd64 | 0 | 2 |
| Identity service | `localhost/howuliking-kratos:v26.2.0-r1` | arm64 | 0 | 17 |
| Local email | `docker.io/axllent/mailpit:v1.34.0` | arm64 | 0 | 0 |
| Database | `localhost/howuliking-postgres:17-r1` | arm64 | 0 | 2 |
| Connection proxy | `ghcr.io/pgdogdev/pgdog:v0.1.65` | arm64 | 0 | 0 |
| Local object store | `localhost/howuliking-s3mock:5.2.3-r1` | arm64 | 0 | 5 |
| Moderation | `localhost/howuliking-openmoderate:1.1.6-r1` | arm64 | 0 | 56 |
| Prometheus | `docker.io/prom/prometheus:v3.12.0` | arm64 | 0 | 34 |
| Grafana | `docker.io/grafana/grafana:13.0.13` | arm64 | 0 | 3 |
| Alertmanager | `docker.io/prom/alertmanager:v0.33.0` | arm64 | 0 | 34 |
| PostgreSQL exporter | `ghcr.io/prometheus-community/postgres-exporter:v0.21.1` | arm64 | 0 | 0 |
| Node exporter | `docker.io/prom/node-exporter:v1.13.1` | arm64 | 0 | 0 |
| Alloy | `docker.io/grafana/alloy:v1.16.0` | arm64 | 0 | 60 |
| Loki | `docker.io/grafana/loki:3.6.11` | arm64 | 0 | 46 |
| Tempo | `docker.io/grafana/tempo:2.10.5` | arm64 | 0 | 48 |
| Crash ingestion | `localhost/howuliking-glitchtip:7.0.0-r1` | amd64 | 0 | 179 |

The former Grafana image had six critical and 110 high findings. Its replacement provisioned both project dashboards and four data sources in a disposable instance. The replacement exporters emitted the CPU, memory, filesystem, database connection and lock series the dashboards use. The replacement Mailpit image passed SMTP delivery, recipient search and message retrieval. The Compose files pin the upstream image indexes, which include ARM64 and AMD64. [Grafana patch release](https://github.com/grafana/grafana/releases/tag/v13.0.13) · [PostgreSQL exporter release](https://github.com/prometheus-community/postgres_exporter/releases/tag/v0.21.1)

### Critical image fixes

All 12 previously reported critical package/advisory pairs cleared across the five rebuilt images. The 17-row inventory now totals zero critical and 486 high pairs, down from 12 and 617 respectively. Trivy scanned the rebuilt filesystems and application packages with its 21 November 2026 advisory database. Use `trivy image --image-src docker --scanners vuln --severity HIGH,CRITICAL IMAGE` against each assembled image. The CSV identifies the exact image configurations and remaining high advisories. When upstream images include the fixes, verify them against the same tests and remove the corresponding local build recipes.

| Service | Remediation | Local verification |
| --- | --- | --- |
| Kratos | Rebuilt v26.2.0 with SQLite enabled, pgx v5.13.0 and Alpine 3.24. This addressed CVE-2026-33815, CVE-2026-33816 and both OpenSSL packages flagged for CVE-2026-31789. | Migrated the previous image’s SQLite schema and ran the signed Kratos, Mailpit and Spring flow through local ingress. Registration, verified address change, protected API access, session revocation and identity deletion passed. |
| PostgreSQL | Kept PostgreSQL 17 and its entrypoint. Replaced the bundled gosu affected by CVE-2025-68121 with Alpine's package built with Go 1.26.9. | A PostgreSQL 17 data volume retained a fixture row through the upgrade. The integration suite used the patched image for migrations and concurrent transactions. A separate binary scan identified one remaining high Go advisory in gosu. |
| S3Mock | Updated all three embedded Tomcat jars and the runtime classpath to 11.0.29. This resolved CVE-2026-65182, CVE-2026-65637, CVE-2026-65905 and CVE-2026-68525. | Read back an object written to a named volume by the previous image. Integration tests and the live API smoke exercised upload, publication retries, protected photo reads and deletion. |
| OpenModerate | Moved the CPU model runtime from Debian Bookworm to Trixie to resolve CVE-2025-7458 and CVE-2023-45853. Retained Python 3.12.16 and the pinned model. | The Compose health check required a loaded model. The API classified a fixture JPEG with a key and returned HTTP 401 without one. |
| GlitchTip | Replaced the affected certifi bundle with the hash-verified 2026.10.18 wheel for GHSA-6q48-6c7w-9gw2. | Initialised the database, loaded TLS roots with the installed bundle, and received HTTP 200 from the health endpoint through the Mac's AMD64 configuration. |

## Open findings and release checks

The app enforces a 30-second visibility deadline for private rounds and limits new rounds to 100 active recipients. The target-host release gates are tracked in [ADR 0001](../adr/in-progress/0001-workstation-beta-and-performance-testing.md#public-beta-release-gate).

- [ ] **Release artifact scan.** Scan the assembled release images on the target platform, record their immutable digests, and triage outstanding high advisories for runtime reachability and remediation or explicit acceptance. The CSV covers the image platforms listed above.
- [x] **Email-change UX.** The app uses the verification continuation from Kratos after a settings change. The signed local check covered the original code, an explicit resend, an incorrect code, expiry and the verified address. [Candidate review](workstation-beta-review.md)
- [ ] **Privacy · Continuously visible closed rounds.** Distribute a mobile build with the deadline to every beta tester. Repeat the local simulator and emulator checks on the distributed builds, including the photo viewer. Exercise offline expiry, resume, a block, moderator removal and a drop below three counted ballots.
- [ ] **Capacity · Large audiences and lists.** Measure competing sends and blocks across instances at the 100-recipient limit. Measure query duration, lock waits, mobile memory and media requests while paging through 100, 1,000 and 10,000 directory entries. Include overlapping groups and on-demand host ballots.
- [ ] **Capacity · Mixed load and failover.** Exercise eight stalled uploads plus concurrent fresh votes to the same round, Activity reads and telemetry on the beta-size host configuration. Record latency, pool occupancy, queue age, readiness during a primary outage and the effect of paused replica replay. Local fault checks through Nginx and PgDog covered a paused streaming standby, denial after a block, primary outage and fresh votes after recovery. Target-host mixed-load qualification remains open.
- [ ] **Abuse and operations.** The API now enforces independent PostgreSQL-backed account limits for friend requests, friend links, invitation recipients and reports. The HTTPS origin has a public route allowlist, a limit on auth flow creation and submission, redacted access logs and a network- and bearer-protected identity deletion listener. Local checks covered these controls. Verify real email issuance, tunnel and storage log redaction, alert delivery and recovery, and moderation staffing on the workstation. [Origin configuration](../runbooks/application-chart.md#invite-only-https-origin)
- [ ] **Release environment.** Verify provider and origin isolation, token revocation and key rotation, object-store signatures and the two-day staging lifecycle for late-arriving uploads, backup restore, crash symbolication with consent, signed builds, universal/app links, and delivery settings. Keep external push opt-in. Run the remaining device accessibility and slow-network flows from the beta checklist.

## Workstation candidate, 23 November 2026

Trivy 0.72.0 used its 23 November vulnerability database for the ARM64 runtime and private rehearsal images below. The high column counts distinct advisory IDs within each image. Image identifiers refer to the architecture-specific image configuration. The chart and Compose pin the registry indexes for the updated upstream monitoring images. Linux release artifacts require their own scan.

| Component | Image configuration SHA-256 | Critical | High |
| --- | --- | ---: | ---: |
| API | `8df08e14cf6de02b7e46777ac23bf584505ac4a91a3b39909d4126bb3cbe2c6d` | 0 | 0 |
| Database migrations | `0a62d0797838296c1c7585e0e0a5861abeaee5b8520d6b9ebd4c9cdcf8cb4364` | 0 | 0 |
| Notification sender | `9d4ece62c946735f9103b27abebdb81f39c5ae8d24a1036c873bf6e985eb14a7` | 0 | 0 |
| PostgreSQL (application and Umami) | `b592d103c94ea5d457445ca879820a4a8717ed5765933e3cd3529ee06d7542c7` | 0 | 0 |
| Public identity ingress | `df4a4be0b609e0d6610a1c87b4a72bf6d864f7af05e116ae51e6f02674c71e10` | 0 | 0 |
| Kratos | `8095a4380c57edf45c3aa8fa3ce25724cf80d1e2527ae1929276bd62df13e238` | 0 | 4 |
| Redis | `7f35615754f91379f91a22378555c4a2e23319540566288afaa678bc23a5635f` | 0 | 0 |
| Local S3Mock | `63703205dd6f70e12a689d863a603377197b70f00e16f32af3c37cd7aad82951` | 0 | 0 |
| OpenModerate | `6b2fc59f3730cf72161ed0c39db1e78a403dfbb72aca63d87be8a0e9bca2c606` | 0 | 13 |
| Umami | `b2b0fd398c91f87afb0dacfa1f6b908a69f8f2e4a7fb0b605822e0a03c097e24` | 0 | 0 |
| Workstation SeaweedFS | `92e8a2755d9ce667b8bd0f65d62a048901eb74f48bf650d7b15ac41ce2028f7d` | 0 | 0 |
| Workstation moderator fixture | `94d1eead076d458cb389b75241958b21d0339e256eee248358fe5af92225e159` | 0 | 0 |
| PgDog | `02447b3859b0540944bcc7f021346fb0073f3878c2ee6263aaacc2087ac2fab0` | 0 | 0 |
| Mailpit | `3bb30f1db844aaf47fc5659cb8303a67a01a8c90ea781326e1572441d8da23dc` | 0 | 0 |
| Redis exporter | `04ee0acc8f54d7ca8b319665e7e450aaafb3419316d5030b6b1274b34facdfe1` | 0 | 0 |
| PostgreSQL exporter | `b36f3c2efd15133858f5f07eefcb928e94c29f4f128cde4cf447007cfe89b3f1` | 0 | 0 |
| Prometheus | `7f85376d84dfaa45cefabdd37f9fc76ed8498301252223ff393f030e8e48a873` | 0 | 1 |
| Alertmanager | `d26f93e3febc141ad9a2c00b34cd024d73d6d6bddcf962f45fbe14b26fc6b342` | 0 | 1 |
| Alloy | `69252c90fc2fa8b65e47753e5751f647516a8b8b8a4160bd5f6c0f6c64f1a326` | 0 | 0 |
| Loki | `dc9e75bea2fec9c5105ba6e04be2a4bc69e6b19aa007b4111a3e2b891eed857a` | 0 | 0 |
| Tempo | `79518b84dc22d2cf463b45e49618290ba9110a916bd6be6f3692d5085505d788` | 0 | 2 |
| Grafana | `8263319ac18e728263b1fd9f010ba871647216faf2abd1c93fb2a25f96efffe5` | 0 | 3 |

The revised images cleared the critical findings in the previous Umami database and the initially selected synthetic storage and Node fixture. The synthetic fixture now uses Alpine's Node runtime and built-in modules. SeaweedFS uses the upstream 4.55 release. [SeaweedFS release](https://github.com/seaweedfs/seaweedfs/releases/tag/4.55)

- **Kratos** retains CVE-2026-41567, CVE-2026-42306, CVE-2026-116587 and CVE-2026-32286 in the compiled binary. Trivy listed no fixed module version for these occurrences. The scanned rehearsal used SQLite. Fresh workstation installations use a dedicated PostgreSQL database and give Kratos no container-engine socket. The service handles identity and signs tokens, so network isolation alone cannot resolve the signing-library finding.
- **OpenModerate** retains 13 distinct advisories across the Debian runtime. Trivy listed no fixed package version for the installed distribution. The private endpoint requires the model key, disables URL input and processes user images. Findings include CVE-2025-69720 and CVE-2026-54369, 76642, 78408, 78409, 78410, 9538, 16742, 107494, 119373, 119374, 119379 and 124709.
- **Private monitoring** retains CVE-2026-78661 in Prometheus, Alertmanager and Tempo, CVE-2026-116587 in Tempo, and CVE-2026-21728, CVE-2026-28377 and CVE-2026-42151 in Grafana. The scanner lists component-level fixes. The scanned published service images still contain the affected components. Grafana 13.1.10 retained three findings and 13.2.6 and 13.3.1 each contained seven, so the existing pinned Grafana image was retained. Restrict the dashboards, exporters and ingestion endpoints to the private monitoring network.

The second review rebuilt the three application images after the analytics migration, template-copy and account-budget changes. Trivy found the following results for these ARM64 image configurations on 23 November.

| Rebuilt image | Image configuration SHA-256 | Critical | High |
| --- | --- | ---: | ---: |
| api | `a35373c0cd58a37fb9fb158eef4cc6f15c13c7f371e8a17e1a2b9c9c0bd068d2` | 0 | 0 |
| migrate | `2d8ed40dc15fb8e821cdb15c6490b625de08922cfd6ede7e1306c79d3841685b` | 0 | 0 |
| notification-service | `2c63f01631cbaecccecfa39f3915574835ff2da9963d08b18f732b7ef3366cb8` | 0 | 0 |

The transaction review rebuilt these ARM64 images with migrations through V36. Trivy 0.72.0 scanned their operating-system and application packages with its 23 November vulnerability database.

| Image | Image configuration SHA-256 | Critical | High |
| --- | --- | ---: | ---: |
| API | `45fd07fa03f34a0512caa676edca24f6ff0e8f2e39a2575228bad7b9e899c852` | 0 | 0 |
| Migration runner | `cb9f077300bc6ef8e808564795a564dca460616558d32f739fd18330f1f85358` | 0 | 0 |
| Notification service | `2b3e3393696dbde28afea4017c1225c531baaabd84bdc72f60f1e6fe1fd53e66` | 0 | 0 |

Before inviting testers, rescan the exact Linux images, apply available upstream corrections and record the operator's decision for each residual exposure. The optional crash-ingestion image has its own outstanding review in the earlier inventory. Keep that integration disabled until its separate gate passes.

### V37 database review, 24 November 2026

The local ARM64 rebuild used the same cached 23 November Trivy vulnerability database. The release images for the target Linux workstation still require their own scan.

| Image | Image configuration SHA-256 | Critical | High |
| --- | --- | ---: | ---: |
| API | `3600a29dd8670bd6f30990799d0b2b5e69d7d419100febc8484bcee0a0bcb36b` | 0 | 0 |
| Migration runner | `20762ed1cb8de8eb3acbdb590a3d1e89ecc63a847d01387d7ec20b823184a591` | 0 | 0 |
| Notification service | `48cfba504a883a1e2ad5c697d3bb3bfe447cb45d846db0ced4b14e1e914b8f96` | 0 | 0 |
