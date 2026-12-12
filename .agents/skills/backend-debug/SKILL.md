---
name: backend-debug
description: Diagnose a how u liking? Spring API symptom by correlating one local HTTP response with its request log and checking the relevant PostgreSQL state.
---

Use the [workstation’s disposable Local stack](../../../AGENTS.md#environments) unless the user explicitly requests another backend. Use [workstation diagnostics](../../../AGENTS.md#workstation-diagnostics) for requests from any device. Run the project commands below directly in the workstation checkout. From another host, use existing access to development diagnostics and follow the [SSH rule](../../../AGENTS.md#environments). The helper uses `docker --context default compose` for `--project`. Verify the project and engine before probing. For Podman or a host process, use the matching service logs or an existing Loki connection. Start with the failing operation, account role and expected status. [API contract](../../../backend/openapi/openapi.yaml) · [Local observability](../../../docs/development.md#local-observability)

For graphs, compare request rate, errors and latency in Grafana over the same time window. Check Prometheus target freshness and follow a sampled trace in Tempo when available. Restrict probes and queries to the disposable development stack.

For a local GET, the helper resolves the selected project's published ports, calls [api-curl](../api-curl/SKILL.md) once, and looks up the returned Spring request ID even when the status differs from the expectation.

```sh
./scripts/dev backend:debug probe --project "$COMPOSE_PROJECT_NAME" --anonymous /v1/me --expect 401
```

For authenticated requests, use the same command with `--login "$TEST_EMAIL"` or `--session-stdin` and private stdin. For a write or a selected response field, use api-curl directly with `--diagnostics` and its private output option. Check an uncertain write's existing result before any retry. To inspect an earlier request, run `./scripts/dev backend:debug logs "$REQUEST_ID" --project "$COMPOSE_PROJECT_NAME"`.

The file lookup scans the latest 1 MiB of the selected API replica's structured log, the same source Alloy tails. For multi-replica or recently rotated logs, use `./scripts/dev backend:debug logs "$REQUEST_ID" --loki-port "$LOKI_PORT"` against an existing loopback Loki forward. Compose keeps Loki internal by default. The script selects the Spring job and exact request over 15 minutes and prints up to 12 completion or exception summaries. An empty result can mean a source, ingestion, retention or logging gap. Admission rejections can skip completion logging. [Request diagnostics](../../../backend/src/main/java/app/howuliking/RequestDiagnostics.java) · [Alloy pipeline](../../../config/observability/config.alloy)

Query the primary when persisted state distinguishes competing explanations. Use `./scripts/dev backend:debug db --project "$COMPOSE_PROJECT_NAME" --upload "$UPLOAD_ID"` for upload status and retries, or `--migration` for suspected schema drift. The migration check compares the successful version set against the SQL files in this checkout and lists pending, database-only and failed versions. A successful command means the comparison ran. Use its reported state to diagnose drift. Both queries run in a read-only transaction against the default howuliking schema. For other cases, follow the endpoint's repository query to its owning table and select only the state or count needed, using a scoped synthetic key and a short statement timeout. An authorization failure before the handler usually needs a session check first.

Report the expected and observed HTTP result, the matching log event, any relevant database observation, and what they establish. If multiple causes still fit, name the smallest check that separates them.
