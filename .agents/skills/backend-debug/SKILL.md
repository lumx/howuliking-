---
name: backend-debug
description: Diagnose Spring API failures, slow requests, stuck photo uploads or migration drift using workstation logs, traces and read-only database checks.
---

Start with the operation, expected status, request ID and time. On the workstation, confirm the disposable project uses Docker’s `default` context. Choose the [helper](scripts/evidence) command that answers the question.

```sh
./scripts/dev backend:debug logs "$REQUEST_ID" --project "$COMPOSE_PROJECT_NAME"
./scripts/dev backend:debug probe --project "$COMPOSE_PROJECT_NAME" --anonymous /v1/me --expect 401
./scripts/dev backend:debug db --project "$COMPOSE_PROJECT_NAME" --upload "$UPLOAD_ID"
./scripts/dev backend:debug db --project "$COMPOSE_PROJECT_NAME" --migration
```

- `probe` resolves project ports, sends one GET and looks up its request ID even on status mismatch. For authentication replace `--anonymous` with `--login "$TEST_EMAIL"` or `--session-stdin < "$PRIVATE_SESSION_FILE"`. For writes use [api-curl](../api-curl/SKILL.md) with `--diagnostics`.
- `logs` checks the latest 1 MiB from one API replica. For rotated logs or multiple replicas use `./scripts/dev backend:debug logs "$REQUEST_ID" --loki-port "$LOKI_PORT"` on an existing loopback connection. It returns up to 12 matches over 15 minutes. An empty window is inconclusive.
- `db` reads the primary. For migrations inspect `state` and version differences. Exit zero means the comparison ran. For pre-handler denials check the session first.

For other hosts or engines use [existing workstation diagnostics](../../../docs/development.md#local-observability). Check Prometheus freshness, compare Grafana latency, traffic and errors over the same interval, then correlate Loki events and sampled Tempo traces. Report only redacted findings and remaining gaps.
