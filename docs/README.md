# Documentation

Start with [setup and GitHub Actions](../README.md). Develop against the Linux workstation. Android testing works on any supported host and the iOS Simulator runs on Mac. The owner handles code transfer and workstation operations.

## Build and debug

| I want to… | Read |
| --- | --- |
| Understand a feature | [Product brief](../PRODUCT_BRIEF.md) · [Mobile design](design/README.md) · [Open work](../TODO.md) |
| Run a client or troubleshoot sign-in | [Client setup](../README.md#connect-a-local-client) · [Signed smoke](development.md#signed-local-smoke) · [Token checks](../TOKEN_HANDLING_PLAN.md) |
| Investigate a request | [Logs, graphs and traces](development.md#local-observability) · [Configuration](configuration.md) |
| Change a service | [Architecture](../ARCHITECTURE_REVIEW.md) · [Diagrams](diagrams/README.md) · [API generation](development.md#api-contract-and-code-generation) · [Media](media.md) |
| Check a change | [Local verification](../README.md#verify) · [CI workflow](../.github/workflows/checks.yml) |

## Operate the workstation

Use the [operator index](runbooks/README.md) for the existing site, deployment, monitoring, recovery and disposable rehearsals. [Release procedures](runbooks/releases.md) and [Android release records](releases) cover signed builds. [Benchmarks](runbooks/workstation-benchmarks.md) apply only to isolated synthetic tests.

## Decisions and history

- [Decision records](adr/README.md) separate pending work from accepted decisions.
- [Research](research) contains mobile design, analytics and moderation studies with their datasets.
- [Archive](archive) contains dated [performance results](archive/workstation-performance.md), [device sessions](archive/device-sessions.md), [architecture reviews](archive/architecture-reviews.md) and earlier beta reviews. Use the current guides for commands and release settings.
