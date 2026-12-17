---
name: backend-debug
description: Diagnose Spring API failures, slow requests, stuck photo uploads or migration drift using workstation logs, traces and read-only database checks.
---

Confirm the operation, time, expected status and running project on Docker’s default context. Use the request ID first, or `./scripts/dev errors` for a bounded snapshot. Keep the stack running as found. Before probing, confirm [test isolation](../../../docs/development.md#test-environments-and-cleanup).

```sh
./scripts/dev backend:debug logs "$REQUEST_ID" --project "$COMPOSE_PROJECT_NAME"
./scripts/dev backend:debug probe --project "$COMPOSE_PROJECT_NAME" --anonymous /v1/me --expect 401
./scripts/dev backend:debug db --project "$COMPOSE_PROJECT_NAME" --upload "$UPLOAD_ID"
./scripts/dev backend:debug db --project "$COMPOSE_PROJECT_NAME" --migration
```

- `probe` resolves project ports, sends one GET and looks up its request ID even on status mismatch. For authentication replace `--anonymous` with `--login "$TEST_EMAIL"` or `--session-stdin < "$PRIVATE_SESSION_FILE"`. For writes use [api-curl](../api-curl/SKILL.md) with `--diagnostics`.
- `logs` checks the latest 1 MiB from one API replica. For rotated logs or multiple replicas use `./scripts/dev backend:debug logs "$REQUEST_ID" --loki-port "$LOKI_PORT"` on an existing loopback connection. It returns up to 12 matches over 15 minutes. An empty window is inconclusive.
- `db` reads the primary. For migrations inspect `state` and version differences against the standard migration history. The separate `howuliking_v2` history is outside this probe. Exit zero means the comparison ran. For pre-handler denials check the session first.

For a fix run `./scripts/dev fast backend TestClass` with the affected selector. Use `./scripts/dev fast db` for a PostgreSQL smoke check and `./scripts/dev fast rewrite` for the isolated rewrite schema and API checks. For repeated Spring JDBC edits use `./scripts/dev fast loop AccountActionBudgetTest` or `./scripts/dev fast loop GdprSupportCasesTest`. Send `run` after edits, then `quit` and verify with `./scripts/dev fast db`. See [other supported pairs](../../../docs/development.md#repeated-java-edits). If a batch fails only with database reuse, rerun the same selectors with `FAST_FRESH_DB=1` and report both results.

For other hosts or engines use [existing workstation diagnostics](../../../docs/development.md#local-observability). Check Prometheus freshness, compare Grafana latency, traffic and errors over the same interval, then correlate Loki events and sampled Tempo traces. Report only redacted findings and remaining gaps.
