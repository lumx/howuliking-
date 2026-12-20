---
name: mobile-verify
description: Test React Native UI, Expo routes, providers and mobile logic with Jest, Node, TypeScript and visual comparisons.
---

Run the affected file first from the checkout root. [Fast checks](../../../docs/development.md#fast-feedback) return one result or bounded errors. Choose the closest match.

On the Linux workstation follow the [shared lock and pressure checks](../../../AGENTS.md#workstation-resources). For a focused UI run use the complete command below. Substitute the affected path. Keep a stricter existing heap limit. The limit covers V8 old space only.

```sh
flock -w 120 -E 75 "$HOME/.howuliking-verification.lock" \
  timeout -k 30s 10m env NODE_OPTIONS="${NODE_OPTIONS:+$NODE_OPTIONS }--max-old-space-size=4096" \
  ./scripts/dev fast ui test/responsive-layout.ui.test.js
```

Use the same lock for the other heavy commands below. Batch related UI files in one invocation. Jest runs in band within each invocation. Avoid direct Jest launches, watch mode and parallel retries. On timeout or memory exhaustion, verify the previous process exited and investigate the failing test before retrying. Do not raise the heap to force a pass.

Available checks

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
