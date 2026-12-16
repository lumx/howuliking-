# Architecture diagrams

Start with the view that answers your question. The [architecture review](../../ARCHITECTURE_REVIEW.md#persistent-workstation-for-invited-and-public-releases) walks through one signed photo upload across these views. The deployment view shows prerequisites. The capacity view records requests on 10 December 2026. For the current release, sender mode, target namespace and recovery procedure, start with the [operator flows](../runbooks/README.md).

| Question | Preview | Edit this source |
| --- | --- | --- |
| How do mobile clients connect by default, and how do the app, API, notification service and Redis interact? | [Request paths](cloud.png) | [draw.io workbook](architecture.drawio), page **Invited beta · request paths** |
| Who deploys each service, and what must be ready before the API starts? | [Helm deployment](beta-deployment.svg) | [Graphviz DOT](beta-deployment.dot) |
| How do both clusters share CPU, RAM and the host GPU? | [Workstation capacity](beta-capacity.svg) | [Graphviz DOT](beta-capacity.dot) |
| How are undeployed backend changes tested with `MOBILE_BACKEND=local`? | [Linux development](local.png) · [Archived Mac comparison](workstation.png) · [Workstation pods](kubernetes.png) | [draw.io workbook](architecture.drawio), pages 1–3 |

In the Helm deployment view, the Secret synchronization step can stage the Redis TLS credential independently while the legacy Redis Secret remains available. [Workstation Redis](../configuration.md#workstation-redis)

## Cloudflare origins

```mermaid
flowchart LR
    Cloudflare[Cloudflare Tunnel] --> Primary[Primary Fedora connector]
    Cloudflare --> Replica[Replica Fedora connector]
    Primary -->|Verified HTTPS| Kubernetes[Kubernetes ingress]
    Replica -->|Verified HTTPS| Kubernetes
    Primary -->|Verified HTTPS| Umami[Umami dashboard proxy]
    Replica -->|Verified HTTPS| Umami
```

The tunnel validates Cloudflare Access assertions for the owner routes before forwarding. [Workstation tunnel replica](../runbooks/README.md#workstation-tunnel-replica)

## Store beta photo publication

```mermaid
flowchart TD
    Phone -->|Signed PUT| Staging[Private storage]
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
