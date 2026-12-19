# Architecture diagrams

Start with the view that answers your question. The [architecture review](../../ARCHITECTURE_REVIEW.md#persistent-workstation-for-invited-and-public-releases) walks through one signed photo upload across these views. The deployment view shows prerequisites. The capacity view records requests on 10 December 2026. For the current release, sender mode, target namespace and recovery procedure, start with the [operator flows](../runbooks/README.md).

| Question | Preview | Edit this source |
| --- | --- | --- |
| How do the app, API, notification service and Redis interact? | [Request paths](cloud.png) | [draw.io workbook](architecture.drawio), page **Invited beta · request paths** |
| Who deploys each service, and what must be ready before the API starts? | [Helm deployment](beta-deployment.svg) | [Graphviz DOT](beta-deployment.dot) |
| How do both clusters share CPU, RAM and the host GPU? | [Workstation capacity](beta-capacity.svg) | [Graphviz DOT](beta-capacity.dot) |
| How do local development and synthetic qualification differ? | [Linux development](local.png) · [Archived Mac comparison](workstation.png) · [Workstation pods](kubernetes.png) | [draw.io workbook](architecture.drawio), pages 1–3 |

In the Helm deployment view, the Secret synchronization step can stage the Redis TLS credential independently while the legacy Redis Secret remains available. [Workstation Redis](../configuration.md#workstation-redis)

## Local rewrite

```mermaid
flowchart LR
    Mobile[Signed-in mobile screens] -->|Generated clients| Transport[Session-bound transport]
    Mobile -->|Moderation and export reads| Query[Route-local TanStack Query cache]
    Query -->|Generated clients| Transport
    Session[Mobile session] -->|Shared token refresh| Transport
    Mobile -->|Freeze recipients and publication key| Upload[Upload provider]
    Upload -->|Reserve or check delivery| Transport
    Upload -->|Save receipt before cleanup| Storage[(Encrypted device storage)]
    Transport -->|V2 edits and retained V1 operations| Primary[Spring API]
    Demo[Local offline demo screens] -->|Read and write| Store[(Device demo store)]
    Primary -->|Shared services| DB[(Primary PostgreSQL · V92)]
    DB -->|Individual reads and batch refreshes| Scoring[One round summary calculation]
    DB --> Workers[Privacy, notification and moderation workers]
    Client[Local test client] -->|App authentication| API[Local Spring API]
    API -->|Primary authorization and domain writes| PG[(Separate PostgreSQL database · howuliking_v2)]
    PG -->|Delivery intents| Sender[Fixture sender]
    PG -->|Review queue| Review[Moderation worker]
    PG -->|Export and erasure claims| Privacy[Privacy executors]
    API -.->|Optional wakeups| Redis[Isolated Redis]
    Redis -.-> Sender
    Redis -.-> Review
```

Both profiles expose the same 96 contract operations, including staff-only operations. Staff authorization remains separate. No traffic or database replication connects this [local experiment](../runbooks/workstation-benchmarks.md#isolated-rewrite) to the invited site.

## Cloudflare origins

```mermaid
flowchart LR
    App[Mobile app] -->|Normal app authentication| Cloudflare[Cloudflare Tunnel]
    Reviewer[Moderation and GDPR] -->|Dedicated hostname| Access[Cloudflare Access with MFA]
    Access --> Cloudflare
    Cloudflare --> Primary[Primary Fedora connector]
    Cloudflare --> Replica[Replica Fedora connector]
    Primary -->|Verified HTTPS| Kubernetes[Kubernetes ingress]
    Replica -->|Verified HTTPS| Kubernetes
    Kubernetes -->|App API and sign-in| AppRoutes[Spring and Kratos]
    Kubernetes -->|Signed Android downloads and staging uploads| Storage[Private SeaweedFS]
    Storage -.->|Optional internal callback on 8082| AppRoutes
    AppRoutes -->|Authorized photo reads| Storage
    Kubernetes -->|Reviewer host only| Admin[Spring assertion and reviewer checks]
    Primary -->|Verified HTTPS| Umami[Umami dashboard proxy]
    Replica -->|Verified HTTPS| Umami
    Primary -->|Owner SSH via bridge gateway| Fedora[Fedora SSH service]
    Replica -->|Owner SSH via bridge gateway| Fedora
```

The tunnel validates Access assertions for the reviewer hostname before forwarding. Spring independently checks the signed identity and reviewer account. The public API returns 404 for the dashboards and administrative routes. [Reviewer setup](../../apps/moderation/README.md#public-beta-reviewers) · [Workstation tunnel replica](../runbooks/README.md#workstation-tunnel-replica) · [Workstation SSH](../runbooks/README.md#workstation-ssh-through-cloudflare)

## Private credential health

```mermaid
flowchart LR
    ESO[External Secrets Operator] -->|TLS| Service[Ready Service]
    Service --> Member[OpenBao member]
    Member --> Raft[Retained encrypted storage]
    ESO -->|Refresh every five minutes| Secrets[Kubernetes Secrets]
    Secrets --> Apps[Application workloads]
    Probe[Private health probes] --> Service
    Probe -->|TLS via headless Service| Member
    Prometheus --> Probe
    Prometheus -->|Readiness metrics| ESO
    Grafana --> Prometheus
```

The headless Service includes unready pods. Only the normal Service is used for credential reads. [Health signals](../runbooks/workstation-observability.md#openbao-and-credential-health) · [Restart recovery](../runbooks/production-secrets.md#restart-recovery)

## Beta service logs

```mermaid
flowchart LR
    Compose[Umami Compose] -->|Logs and health| Timer[Fedora user timer]
    Timer -->|Fixed signals| Files[Private k3d storage directory]
    Files -->|Read only| Alloy
    Pods[Selected pod logs] --> Alloy
    Alloy --> Loki --> Grafana
    Alloy -->|Sampled spans| Tempo --> Grafana
    Host[Docker, hardware, pod and Helm state] --> Collector[Fedora resource timer]
    Collector -->|Atomic snapshot| Snapshot[Read-only file on k3d]
    Snapshot -->|Pod loopback| Prometheus --> Grafana
```

[Beta signal feed](../runbooks/umami.md#existing-beta-k3d-node) · [Request correlation](../runbooks/workstation-observability.md#find-an-event-in-loki)

## Consistent reads

```mermaid
flowchart LR
    API[Round, result and moderation reads] --> Pool[PgDog transaction pool]
    Archive[Privacy archive snapshot] --> Pool
    Pool -->|Read/write transaction with repeatable read| Primary[(Application primary)]
    Primary -->|Snapshot ends at commit or rollback| Pool
```

[Primary routing and beta assessment](../../ARCHITECTURE_REVIEW.md#public-beta-assessment--16-december-2026) · [Connection budget](../runbooks/workstation-postgres.md#connection-budget)

## Store beta photo publication

```mermaid
flowchart TD
    Phone -->|Signed PUT| Staging[Private storage]
    Staging -.->|Optional authenticated webhook| Listener[Private API port 8082]
    Listener -->|Claim or mark due| Queue[(PostgreSQL uploads)]
    Queue -->|Lease and recovery sweep| Upload
    Staging --> Upload[API upload worker]
    Upload -->|Each verified upload| Scan[ClamAV]
    FreshClam -->|Write definitions| DB[(Signatures)]
    DB -->|Read only| Scan
    Scan -->|Clean| Decode[Decode and derive round thumbnail]
    Decode -->|Round| Thumb[Scan generated thumbnail with ClamAV]
    Decode -->|Avatar| Checks[Private content checks]
    Thumb -->|Clean| Checks
    Scan -->|Detected or unavailable| Decision
    Thumb -->|Detected or unavailable| Decision
    Checks --> OpenModerate
    Checks --> SingGuard
    Checks --> OCR[PP-OCRv5 and round rules]
    OpenModerate --> Decision
    SingGuard --> Decision
    OCR --> Decision
    Decision -->|Flag| Reject[Fail upload and keep draft]
    Decision -->|Incomplete| Retry[Retry missing checks under lease]
    Retry --> Upload
    Decision -->|All pass| Approved[Private approved objects]
    Approved --> Commit[Recheck lease, access, wording and audience]
    Commit -->|Round| Publish[Round, invitations and Activity]
    Commit -->|Avatar| Save[Available for profile save]
```

## Store reviewer sign-in

```mermaid
flowchart LR
    Owner[Private provisioning] -->|Create synthetic group| Kratos
    App -->|Ordinary email code or reviewer password| Kratos
    Kratos -->|Session and signed claims| App
    App -->|Bearer token| API
    API -->|Validate group, suspension and revocation| Primary[(App primary)]
    Primary -->|Same group plus normal access checks| API
```

[Provision and retire a reviewer group](../runbooks/application-chart.md#store-reviewer-access). The app chooses an input field by address. Only the identity provider can issue the reviewer claim.

## Previous session revocation

```mermaid
sequenceDiagram
    participant App
    participant API
    participant Edge as Private ingress
    participant Kratos
    participant DB as Primary
    App->>API: POST /v1/me/session-revocations with fresh email-code session
    API->>API: Require a different session ID
    API->>Edge: GET one session with identity
    Edge->>Kratos: Authenticated private lookup
    Kratos-->>API: Session owner, expiry and active state via ingress
    API->>API: Check the owner matches the signed-in account
    API->>DB: Commit session denial and retire push bindings
    opt Provider session still active
        API->>Edge: DELETE verified session
        Edge->>Kratos: Disable session
        Kratos-->>API: Confirm via ingress
    end
    API-->>App: 204, clear pending sign-out
```

## Editing and exporting

Edit the named nodes and edges in the DOT files for changes to releases or allocations. Graphviz computes their layout. Open the uncompressed draw.io workbook in diagrams.net Desktop for routing changes. Its nodes and connections have stable IDs for XML-aware editing. Keep the workbook page order aligned with the export script.

With diagrams.net Desktop 27.0.2 or later and Graphviz `dot` on your PATH, regenerate the previews from the repository root. Set `DRAWIO_BIN` if the desktop executable is installed elsewhere.

```sh
./scripts/export-architecture
```

To preview a single allocation change, run `dot -Tsvg docs/diagrams/beta-capacity.dot -o docs/diagrams/beta-capacity.svg`. Check the rendered labels and arrows before committing the source and preview together.

## Updating the numbers

Use `helm list -A` and the **Allocated resources** section of `kubectl describe node` in each workstation context. Verify the two k3d CPU masks on Fedora because the Kubernetes nodes advertise the full host. Label observed usage separately from requests, limits and physical capacity. Use the [resource inventory](../runbooks/workstation-resource-budget.md) for workload requests and disk placement and the [tuning record](../runbooks/workstation-production-tuning.md) for effective service flags.
