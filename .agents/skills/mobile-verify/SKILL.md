---
name: mobile-verify
description: Verify how u liking? mobile source changes on the workstation, including Expo route and provider refactors, and diagnose stale generated clients or dependencies during tests.
---

Use the Linux workstation unless another target is specified. For pure logic, run `pnpm --filter @howuliking/mobile test:node`. For a route or provider change, exercise the affected path through its rendered Jest test and run `pnpm typecheck`. For example, the [demo-session test](../../../apps/mobile/test/demo-session.ui.test.js) mounts both providers. Use the workstation Android emulator when a change depends on native behavior. Run dedicated accessibility checks only when requested.

If type-checking reports a missing package, compare the checkout's install with its lockfile and restore it with `pnpm install --frozen-lockfile`. For missing generated models or methods, run `./scripts/dev api:generate client` against this checkout's OpenAPI schema. When verifying in a separate checkout, include the edited and new source files and identify the checkout used in the result.

Run `./scripts/dev mobile:verify` for the full mobile suite. Report which layers ran, especially when only a focused test passed. [Verification commands and fixtures](../../../README.md#verify)
