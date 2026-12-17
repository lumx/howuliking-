---
name: api-contract-change
description: Change or verify OpenAPI compatibility across Spring and the generated TypeScript mobile client.
---

Edit [OpenAPI](../../../backend/openapi/openapi.yaml) first. Trace the operation ID through Spring and the [mobile adapter](../../../apps/mobile/src/api.ts). Regenerate with `./scripts/dev quiet api:generate` or append `client` in a separate mobile checkout. Keep generated output ignored.

Use [focused checks](../../../docs/development.md#fast-feedback) for the affected behavior. For shared round payloads update [wire examples](../../../scripts/fixtures/round-api.json) and run both checks.

```sh
./scripts/dev fast contract
./scripts/dev fast backend RoundBallotApiTest
```

Check shipped and unsupported values. Reuse cursors with identical sort and filters. Finish with `./scripts/dev quiet check` on the matching workstation revision. [Generation rules](../../../docs/development.md#api-contract-and-code-generation) · [Cleanup](../../../docs/development.md#test-environments-and-cleanup)
