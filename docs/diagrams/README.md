# Architecture diagrams

Start with the view that answers your question. The [architecture review](../../ARCHITECTURE_REVIEW.md#persistent-workstation-for-invited-and-public-releases) walks through one signed photo upload across these views. The deployment view shows prerequisites. The capacity view records requests on 10 December 2026. For the current release, sender mode, target namespace and recovery procedure, start with the [operator flows](../runbooks/README.md).

| Question | Preview | Edit this source |
| --- | --- | --- |
| How do the app, API, notification service and Redis interact? | [Request paths](cloud.png) | [draw.io workbook](architecture.drawio), page **Invited beta · request paths** |
| Who deploys each service, and what must be ready before the API starts? | [Helm deployment](beta-deployment.svg) | [Graphviz DOT](beta-deployment.dot) |
| How do both clusters share CPU, RAM and the host GPU? | [Workstation capacity](beta-capacity.svg) | [Graphviz DOT](beta-capacity.dot) |
| How do local development and synthetic qualification differ? | [Linux development](local.png) · [Archived Mac comparison](workstation.png) · [Workstation pods](kubernetes.png) | [draw.io workbook](architecture.drawio), pages 1–3 |

## Editing and exporting

Edit the named nodes and edges in the DOT files for changes to releases or allocations. Graphviz computes their layout. Open the uncompressed draw.io workbook in diagrams.net Desktop for routing changes. Its nodes and connections have stable IDs for XML-aware editing. Keep the workbook page order aligned with the export script.

With diagrams.net Desktop 27.0.2 or later and Graphviz `dot` on your PATH, regenerate the previews from the repository root. Set `DRAWIO_BIN` if the desktop executable is installed elsewhere.

```sh
./scripts/export-architecture
```

To preview a single allocation change, run `dot -Tsvg docs/diagrams/beta-capacity.dot -o docs/diagrams/beta-capacity.svg`. Check the rendered labels and arrows before committing the source and preview together.

## Updating the numbers

Use `helm list -A` and the **Allocated resources** section of `kubectl describe node` in each workstation context. Verify the two k3d CPU masks on Fedora because the Kubernetes nodes advertise the full host. Label observed usage separately from requests, limits and physical capacity. Use the [resource inventory](../runbooks/workstation-resource-budget.md) for workload requests and disk placement and the [tuning record](../runbooks/workstation-production-tuning.md) for effective service flags.
