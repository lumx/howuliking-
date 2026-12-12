---
name: api-contract-change
description: Change or verify OpenAPI compatibility across Spring and the generated TypeScript mobile client.
---

Edit [OpenAPI](../../../backend/openapi/openapi.yaml) first. Trace the operation ID through Spring and the [mobile adapter](../../../apps/mobile/src/api.ts). Regenerate with `./scripts/dev api:generate` or `./scripts/dev api:generate client` in a separate mobile checkout. Keep generated output ignored.

- Test shipped and unsupported enum/query values. Reuse returned cursors with the original sort and filters.
- For shared round payloads, update [wire examples](../../../scripts/fixtures/round-api.json) and exercise both sides.

```sh
# Mobile checkout
pnpm --filter @howuliking/mobile test:ui --runTestsByPath test/round-api.ui.test.ts
# Workstation with the same changes
./scripts/dev backend:verify -pl backend -am -Dtest=RoundBallotApiTest
```

Run `./scripts/dev check` on the workstation for shared changes. [Contract conventions](../../../docs/development.md#api-contract-and-code-generation)
