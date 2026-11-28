# Architecture decision records

**28 November 2026 · 0 in progress · 5 queued · 8 done.** The workstation moderation architecture is deployed. The site operator owns the remaining reviewer sign-off before external photo sharing.

## In progress

There are no active architecture decisions.

## Queued

| When | Decision | Work to resume |
| --- | --- | --- |
| After Helm setup and initial tuning | [0001 · Capacity and recovery](todo/0001-workstation-beta-and-performance-testing.md) | Compare placements, then run the sustained two-pod workload and fault checks. |
| Before publishing | [0003 · Privacy and telemetry](todo/0003-privacy-and-gdpr.md) | Verify signed-candidate reporting and withdrawal, confirm the privacy decisions and complete disclosures. |
| Before publishing | [0014 · Store promotion](todo/0014-promote-the-running-workstation.md) | Qualify the invite-only store artifact. Resolve the admission namespace before opening public registration later. |
| Before publishing | [0006 · Product measurement](todo/0006-beta-product-analytics.md) | Review the notice and qualify live isolation, expiry, erasure and restore before enabling collection. |
| When a supervised pair is available | [0008 · Participant study](todo/0008-beta-user-testing-and-release-evidence.md) | Observe first use, send-and-vote and accessibility without coaching. |

## Done

| Decision | Delivered scope | Follow-up owner |
| --- | --- | --- |
| [0015 · Private beta moderation](done/0015-private-beta-moderation.md) | The workstation records OpenModerate, SingGuard 8B, CPU OCR and text-rule evidence as JSONB. Validated uploads publish while observations are pending. | The site operator privately assigns their own account and verifies the owner review interface. [Reviewer setup](../../apps/moderation/README.md) |
| [0013 · Workstation acceptance](done/0013-workstation-acceptance-and-store-review.md) | Operator confirmed beta email and the full mobile flow on the workstation. | [Follow-up](../../TODO.md#private-beta-follow-ups) |
| [0002 · Private photo storage](done/0002-private-beta-photo-storage.md) | Workstation SeaweedFS, signed uploads and authorized reads accepted for private beta. | [Follow-up](../../TODO.md#private-beta-follow-ups) |
| [0009 · Mobile redesign](done/0009-mobile-redesign-and-photo-framing.md) | Full mobile flow tested on the Mac and against the workstation, as confirmed by the operator. | [Follow-up](../../TODO.md#private-beta-follow-ups) |
| [0004 · Closed-round privacy and audience limits](done/0004-closed-round-privacy-and-beta-capacity.md) | Private-view expiry, primary authorization, 100-recipient cap and paged lists. | [0001 · Load qualification](todo/0001-workstation-beta-and-performance-testing.md) |
| [0005 · Push notification service](done/0005-push-notification-service.md) | Durable fan-out, per-device claims, subscription checks and restore procedure. | [0001 · Sender capacity](todo/0001-workstation-beta-and-performance-testing.md#push-sender-qualification) and [0008 · Device qualification](todo/0008-beta-user-testing-and-release-evidence.md#device-checks-that-need-a-facilitator). External delivery stays disabled in the first public beta. |
| [0007 · PostgreSQL relationships and deletion](done/0007-relational-integrity-and-deletion.md) | V37 constraints, erasure indexes and verified fresh and populated upgrades. | [Database verification](../workstation-beta-review.md#database-review-on-24-november) |
| [0012 · Mac preparation for the invited release](done/0012-workstation-invited-release.md) | DNS, mobile profile, signed Android rehearsal build and versioned release bundle. | [0013 · Site and store acceptance](done/0013-workstation-acceptance-and-store-review.md) |

Completed portions of mixed records are filed by subject in [workstation and privacy evidence](done/workstation-and-privacy-evidence.md), [mobile rehearsal evidence](done/mobile-rehearsal-evidence.md) and [workstation release evidence](done/workstation-release-evidence.md). The [former R2 filename](done/0002-private-r2-beta-photo-storage.md) records a superseded choice under the same ADR number.

When a check passes, record the build or revision, environment and observed outcome in its owning record. Move the decision to **done** once its scope is delivered and any separate release gate has a named owner here. Keep the original number when moving a record.

[Product release checklist](../../TODO.md) · [Configuration and implementation reference](../configuration.md) · [Editable topology](../diagrams/architecture.drawio) · [Deployment profiles](../runbooks/application-chart.md)
