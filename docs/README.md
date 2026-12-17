# Documentation

Start with [setup and GitHub Actions](../README.md). Develop against the Linux workstation. Android testing works on any supported host and the iOS Simulator runs on Mac. The owner handles code transfer and workstation operations.

[Screen gallery](design/screen-gallery.html) · [Screen preview](design/screen-gallery.png) · [Architecture diagrams](diagrams/README.md) · [Development dashboards](development.md#local-observability)

## Build and debug

| I want to… | Read |
| --- | --- |
| Understand a feature | [Product brief](../PRODUCT_BRIEF.md) · [Mobile design](design/README.md) · [Open work](../TODO.md) |
| Run a client or troubleshoot sign-in | [Client setup](../README.md#connect-a-local-client) · [Signed smoke](development.md#signed-local-smoke) · [Token checks](../TOKEN_HANDLING_PLAN.md) |
| Investigate a request | [Logs, graphs and traces](development.md#local-observability) · [Configuration](configuration.md) |
| Change a service | [Architecture](../ARCHITECTURE_REVIEW.md) · [Diagrams](diagrams/README.md) · [API generation](development.md#api-contract-and-code-generation) · [Media](media.md) |
| Check a change | [Local verification](../README.md#verify) · [CI workflow](../.github/workflows/checks.yml) |

## Operate the workstation

| Task | Guide |
| --- | --- |
| Check the running beta | [Cluster and Grafana checks](runbooks/README.md#existing-persistent-k3d-beta) · [Six dashboards](runbooks/workstation-observability.md#cloudflare-access) |
| Investigate latency or failures | [API, Nginx and database latency](runbooks/workstation-observability.md#follow-a-slow-request) · [Loki and Tempo](runbooks/workstation-observability.md#find-an-event-in-loki) |
| Recover after a runtime restart | [OpenBao diagnosis](runbooks/workstation-observability.md#openbao-and-credential-health) · [Unseal and verify refresh](runbooks/production-secrets.md#restart-recovery) |
| Maintain local collectors | [Infrastructure](runbooks/workstation-observability.md#infrastructure-on-the-existing-beta) · [Umami signals](runbooks/umami.md#existing-beta-k3d-node) |

Use the [operator index](runbooks/README.md) for the existing site, deployment, monitoring, recovery and disposable rehearsals. [Release procedures](runbooks/releases.md) and [Android release records](releases/README.md) cover signed builds. [Benchmarks](runbooks/workstation-benchmarks.md) apply only to isolated synthetic tests.

## Decisions and history

- [Decision records](adr/README.md) separate pending work from accepted decisions.
- [Research](research) summarizes mobile design, analytics and moderation studies and links to the original datasets.
- [Archive](archive) contains dated [performance results](archive/workstation-performance.md), [device sessions](archive/device-sessions.md), [architecture reviews](https://github.com/lumx/howuliking-/blob/3d6a930a3177f7632196e9161021f1110ad711e8/docs/archive/architecture-reviews.md) and earlier beta reviews. Use the current guides for commands and release settings.
