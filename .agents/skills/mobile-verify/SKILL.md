---
name: mobile-verify
description: Test React Native UI, Expo routes, providers and mobile logic with Jest, Node, TypeScript and visual comparisons.
---

Run from the changed checkout. Pick the smallest relevant check. Replace sample test paths with the affected files.

```sh
# One logic file, or the whole Node suite
pnpm --filter @howuliking/mobile exec node --experimental-strip-types --test test/round-access.test.mjs
pnpm --filter @howuliking/mobile test:node

# Rendered UI and providers
pnpm --filter @howuliking/mobile test:ui --runTestsByPath test/responsive-layout.ui.test.js test/demo-session.ui.test.js
pnpm typecheck

# Full suite including client generation, icons and lint
./scripts/dev mobile:verify
```

- For UI changes reuse [shared controls](../../../apps/mobile/src/components/ui.tsx) and [theme](../../../apps/mobile/src/theme.ts). Compare populated screens and adjacent routes against the [gallery](../../../docs/design/screen-gallery.html) in both appearances. Follow [native review](../../../docs/development.md#review-the-local-app) for device checks.
- For missing generated types run `./scripts/dev api:generate client`. For missing packages check the lockfile and run `pnpm install --frozen-lockfile`.
- After dependency overrides run the frozen install, `pnpm audit`, `pnpm audit --prod` and the affected consumer. For Jest instrumentation or matching changes add `--coverage` and verify a row for the exercised source.

Report which checks ran and any missing native coverage.
