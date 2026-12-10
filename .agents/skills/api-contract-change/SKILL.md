---
name: api-contract-change
description: Change or verify the shared how u liking? OpenAPI contract across Spring and the generated TypeScript mobile client, including compatibility with installed apps.
---

Start with the [OpenAPI schema](../../../backend/openapi/openapi.yaml). Follow the changed operation through the Spring implementation and its mobile caller. Edit the schema and handwritten consumers, then regenerate the mobile client and server bindings with `./scripts/dev api:generate`. The generator owns the ignored output directories. [Generation and compatibility conventions](../../../README.md#api-contract-and-code-generation)

For enum or query changes, exercise a shipped wire value and an unsupported value through Spring MVC. For pagination changes, verify that an existing client can pass the returned cursor with the original filters and sort. For a round payload shared by both suites, update the [wire fixture](../../../scripts/fixtures/round-api.json) and exercise the server response and the generated client's decoding. [Test fixtures](../../../README.md#test-fixtures)

Run `./scripts/dev check` on the Linux workstation unless the user specifies another target. Report the operation and compatibility case exercised.
