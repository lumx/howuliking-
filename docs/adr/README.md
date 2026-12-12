# Architecture decision records

**1 December 2026 · 1 in progress · 4 queued · 8 done.** Use the [backend operations index](../runbooks/README.md) to choose a deployment path and inspect live state. [Private beta follow-ups](../../TODO.md#private-beta-follow-ups) is the source for current rollout gates; qualification evidence remains in its owning records.

## In progress

| Order | Decision | Evidence and remaining work |
| --- | --- | --- |
| 1 | [0001 · Workstation capacity](in-progress/0001-workstation-beta-and-performance-testing.md#linux-workstation-measurements-29-november-2026) | Both Linux placements passed the full target. Two APIs sustained 80 votes/s and 160 Activity reads/s for 30 minutes with eight uploads stalled, then published all eight once. All 24 sender trials and the combined photo workload passed. Saturation testing is separate from the release gate. |

## Queued

| Order | Decision | What unlocks it |
| --- | --- | --- |
| 2, in parallel | [0008 · Participant study](todo/0008-beta-user-testing-and-release-evidence.md) | A Host/Voter pair can run the prepared first-use, send-and-vote and accessibility session. Record time and assistance. |
| 3, before store review | [0003 · Privacy and telemetry](todo/0003-privacy-and-gdpr.md) | Verify the public site after rollout, qualify crash reporting and withdrawal on signed candidates, and have the privacy owner complete disclosures. |
| 4, before publishing | [0014 · Store promotion](todo/0014-promote-the-running-workstation.md) | The namespace fix passed six checks. Supply the Play signing association and qualify the invite-only store artifact. Apple needs a signed TestFlight build and iPhone. |
| 5, before collecting live measurements | [0006 · Product measurement](todo/0006-beta-product-analytics.md) | Synthetic restart, expiry and archive restore passed. Approve the notice and qualify the separate live installation before enabling collection. |

See [private beta follow-ups](../../TODO.md#private-beta-follow-ups) for current access, recovery, moderation, analytics and release gates.

## Done

| Decision | Delivered scope | Follow-up owner |
| --- | --- | --- |
| [0015 · Private beta moderation](done/0015-private-beta-moderation.md) | The workstation records OpenModerate, SingGuard 8B, CPU OCR and text-rule evidence as JSONB. Validated uploads publish while observations are pending. | Staffed human review is deferred. See [private beta follow-ups](../../TODO.md#private-beta-follow-ups). |
| [0013 · Workstation acceptance](done/0013-workstation-acceptance-and-store-review.md) | Operator confirmed beta email and the full mobile flow on the workstation. | [Follow-up](../../TODO.md#private-beta-follow-ups) |
| [0002 · Private photo storage](done/0002-private-beta-photo-storage.md) | Workstation SeaweedFS, signed uploads and authorized reads accepted for private beta. | [Follow-up](../../TODO.md#private-beta-follow-ups) |
| [0009 · Mobile redesign](done/0009-mobile-redesign-and-photo-framing.md) | Full mobile flow tested on the Mac and against the workstation, as confirmed by the operator. | [Follow-up](../../TODO.md#private-beta-follow-ups) |
| [0004 · Closed-round privacy and audience limits](done/0004-closed-round-privacy-and-beta-capacity.md) | Private-view expiry, primary authorization, 100-recipient cap and paged lists. | [0001 · Load qualification](in-progress/0001-workstation-beta-and-performance-testing.md) |
| [0005 · Push notification service](done/0005-push-notification-service.md) | Durable fan-out, per-device claims, subscription checks and restore procedure. | Activity remains available independently of push opt-in. See the [backend operations index](../runbooks/README.md#firebase-alerts-and-moderation) for site mode and sender checks, and [0008 · Device qualification](todo/0008-beta-user-testing-and-release-evidence.md#device-checks-that-need-a-facilitator). |
| [0007 · PostgreSQL relationships and deletion](done/0007-relational-integrity-and-deletion.md) | V37 constraints, erasure indexes and verified fresh and populated upgrades. | [Database verification](../archive/workstation-beta-review.md#database-review-on-24-november) |
| [0012 · Mac preparation for the invited release](done/0012-workstation-invited-release.md) | DNS, mobile profile, signed Android rehearsal build and versioned release bundle. | [0013 · Site and store acceptance](done/0013-workstation-acceptance-and-store-review.md) |

Completed portions of mixed records are filed by subject in [workstation and privacy evidence](done/workstation-and-privacy-evidence.md), [mobile rehearsal evidence](done/mobile-rehearsal-evidence.md) and [workstation release evidence](done/workstation-release-evidence.md). The [former R2 filename](done/0002-private-r2-beta-photo-storage.md) records a superseded choice under the same ADR number.

When a check passes, record the build or revision, environment and observed outcome in its owning record. Move the decision to **done** once its scope is delivered and any separate release gate has a named owner here. Keep the original number when moving a record.

[Product release checklist](../../TODO.md) · [Configuration and implementation reference](../configuration.md) · [Editable topology](../diagrams/architecture.drawio) · [Deployment profiles](../runbooks/application-chart.md)
