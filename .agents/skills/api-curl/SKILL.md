---
name: api-curl
description: Test how u liking? Spring HTTP endpoints directly with curl on a disposable workstation stack, using Kratos email-code sign-in, a supplied local session or an anonymous request.
---

Use an existing synthetic account on the [disposable workstation stack](../../../AGENTS.md#environments). Verify that loopback reaches that project before sending a request. The helper connects to loopback Spring (8080) and Kratos (4433). Set `LOCAL_AUTH_CHECK_API_PORT` and `LOCAL_AUTH_CHECK_AUTH_PORT` for another local rehearsal. Match the method, request schema and expected status to the [API contract](../../../backend/openapi/openapi.yaml). [Local stack and Mailpit](../../../README.md#run-locally)

From the repository root:

```sh
./scripts/dev api:call --anonymous /v1/me --expect 401
./scripts/dev api:call --login "$TEST_EMAIL" /v1/me --expect 200
./scripts/dev api:call --session-stdin /v1/me --expect 200 < "$PRIVATE_SESSION_FILE"
```

Use a profile-complete account for the 200 check. In login mode enter the local Mailpit code at the hidden prompt. The helper exchanges the opaque session at Kratos for an API JWT, uses it for one request and revokes the newly created session on exit. With an existing session, each invocation mints a fresh JWT and leaves session revocation to its owner. Supply existing sessions through private stdin. Keep codes, tokens and raw responses out of chat and logs.

For an intended write, add the method and payload, for example `--method PATCH --json request.json` on a route that supports PATCH. The helper prints the status and exits nonzero on mismatch. Use `--output PATH` for a new mode-0600 response file when checking fields. For automated end-to-end account lifecycle coverage use the [signed local smoke](../../../docs/development.md#signed-local-smoke).
