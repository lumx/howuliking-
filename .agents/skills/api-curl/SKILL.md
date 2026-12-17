---
name: api-curl
description: Send one anonymous or Kratos-authenticated request to a disposable Spring endpoint and check its HTTP response.
---

Confirm loopback reaches an existing isolated workstation development project. Follow [test environments and cleanup](../../../docs/development.md#test-environments-and-cleanup) before starting services or writing fixtures. Remove scratch payloads and responses on exit. Preserve user inputs and requested outputs. The [helper](scripts/api-curl) defaults to API 8080 and Kratos 4433. Override with `LOCAL_AUTH_CHECK_API_PORT` and `LOCAL_AUTH_CHECK_AUTH_PORT`. Send one requested call. On mismatch use the request ID before retrying.

```sh
./scripts/dev api:call --anonymous --diagnostics /v1/me --expect 401
./scripts/dev api:call --login "$TEST_EMAIL" /v1/me --expect 200
./scripts/dev api:call --session-stdin /v1/me --expect 200 < "$PRIVATE_SESSION_FILE"
```

Use a completed synthetic profile for 200. Interactive login requires an existing `@howuliking.test` account and a hidden Mailpit code prompt in a terminal. The helper revokes that new session on exit. For automation, pass an existing opaque Kratos session privately via stdin. It remains active.

- Add `--diagnostics` for correlation IDs or `--output "$NEW_FILE"` for a new 0600 response file. Keep bodies and credentials private.
- For an intended [API write](../../../backend/openapi/openapi.yaml), supply the method and payload, e.g. `--method PATCH --json request.json`. Check the result before retrying an uncertain write.
