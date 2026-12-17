---
name: moderation-review
description: Test the moderation desk, report decisions, publication rules and GDPR support queues with synthetic development cases.
---

Run the relevant checks below directly. Only interactive review needs a running desk backend. Follow [test environments and cleanup](../../../docs/development.md#test-environments-and-cleanup) and use run-only cases for irreversible decisions. Remove temporary exports on exit. Launch the [desktop desk](../../../apps/moderation/README.md#private-desktop-client) with `python3 apps/moderation/review.py --local` only after confirming loopback. Omitting `--local` selects beta authentication.

| Change | Check |
| --- | --- |
| Desktop desk | `./scripts/dev fast desk` |
| Owner decisions | `./scripts/dev fast backend OwnerModerationTest` |
| Rules or publication | `./scripts/dev fast backend ModerationRulesTest PublicationModerationEnforcementTest ModerationRuleCacheTest` |
| Support or export | `./scripts/dev fast backend GdprSupportCasesTest DataExportFlowTest` |

Follow the relevant report, model flag or support case. Verify denial for unauthorized reviewers. A rejected edit leaves the case open for correction. Reopen after retry and verify one recorded decision. Exercise draft rules and concurrent edits. For exports distinguish receipt, archive generation, ready email and signed-in download.
