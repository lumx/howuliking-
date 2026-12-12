---
name: moderation-review
description: Test how u liking? moderation, rule editing and GDPR flows with synthetic fixtures in the development console, desktop desk and Spring API.
---

Use only synthetic cases in a disposable development environment. Use the [console guide](../../../apps/moderation/README.md) to identify the operator surface and its authentication. A mobile report, a model flag, and a GDPR support request enter different queues. Follow the relevant entry through a decision, then re-open the case to check its recorded outcome. For a rejected decision, verify that the case remains open, its authorized details are available for correction, and resubmitting records one decision. For exports, distinguish the request receipt, archive generation, ready email, and signed-in download. [GDPR operator guide](../../../docs/runbooks/gdpr-requests.md)

Use synthetic fixtures and follow the [workstation rules](../../../AGENTS.md#environments) for backend tests. For desktop desk changes, run `./scripts/dev moderation:verify`. For owner decisions, rules, or GDPR cases, select the corresponding backend suite. For example, use `./scripts/dev backend:verify -pl backend -am -Dtest=OwnerModerationTest` for owner decisions. Use `ModerationRulesTest` for rules and `GdprSupportCasesTest` for support cases. For changes to publication decisions, include `PublicationModerationEnforcementTest` and `ModerationRuleCacheTest`. Exercise draft evaluation and concurrent edits using the synthetic fixtures.
