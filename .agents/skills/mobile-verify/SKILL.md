---
name: mobile-verify
description: Test React Native UI, Expo routes, providers and mobile logic with Jest, Node, TypeScript and visual comparisons.
---

Run the affected file first from the checkout root. [Fast checks](../../../docs/development.md#fast-feedback) return one result or bounded errors. Choose the closest match.

```sh
./scripts/dev fast node test/round-access.test.mjs
./scripts/dev fast ui test/responsive-layout.ui.test.js
./scripts/dev fast layout
./scripts/dev fast ios
./scripts/dev fast android
./scripts/dev fast types
./scripts/dev fast lint
./scripts/dev quiet mobile:verify
```

Omit the Node path for all logic tests. The platform presets use mocks. Report native coverage separately. Reuse [controls](../../../apps/mobile/src/design-system/ui.ts) and [tokens](../../../apps/mobile/src/design-system/tokens/index.ts). Check populated screens and adjacent routes in both appearances against the [gallery](../../../docs/design/screen-gallery.html). Follow [native review](../../../docs/development.md#review-the-local-app) and [screenshot comparisons](../../../docs/design/native-visual-checks.md). [Clean up](../../../docs/development.md#test-environments-and-cleanup) captures, diffs and coverage. Keep baselines and requested evidence.

Missing types use `./scripts/dev quiet api:generate client`. For missing packages use `pnpm install --frozen-lockfile`. After overrides also run both `pnpm audit` and `pnpm audit --prod` and test the consumer. For Jest instrumentation or matching changes check the exercised source with `--coverage`.
