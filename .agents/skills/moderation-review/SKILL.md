---
name: moderation-review
description: Test the moderation desk, report decisions, publication rules and GDPR support queues with synthetic development cases.
---

Use the disposable workstation stack. Launch the [desktop desk](../../../apps/moderation/README.md#private-desktop-client) with `python3 apps/moderation/review.py --local` only after confirming loopback. Omitting `--local` selects beta authentication.

| Change | Check |
| --- | --- |
| Desktop desk | `./scripts/dev moderation:verify` |
| Owner decisions | `./scripts/dev backend:verify -pl backend -am -Dtest=OwnerModerationTest` |
| Rules or publication | `./scripts/dev backend:verify -pl backend -am -Dtest=ModerationRulesTest,PublicationModerationEnforcementTest,ModerationRuleCacheTest` |
| Support or export | `./scripts/dev backend:verify -pl backend -am -Dtest=GdprSupportCasesTest,DataExportFlowTest` |

Follow the relevant report, model flag or support case. Verify denial for unauthorized reviewers. A rejected edit leaves the case open for correction. Reopen after retry and verify one recorded decision. Exercise draft rules and concurrent edits. For exports distinguish receipt, archive generation, ready email and signed-in download.
