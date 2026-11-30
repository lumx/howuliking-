# Architecture decision records

**30 November 2026 · 1 in progress · 4 queued · 8 done.** Helm and private-beta moderation are complete. On 29 November a read-only check of release `app` in `howuliking-beta` returned revision 14, chart 0.15.1, and all 18 Deployments ready. The API and subscriptions-only notification service each run one replica. [Workstation deployment](../runbooks/application-chart.md#checking-the-existing-fedora-private-beta)

The full working-tree check passed with 126 backend, 20 notification-service and 106 mobile tests. The checkout chart also rendered against the installed settings. [Pre-distribution evidence and open security findings](done/workstation-and-privacy-evidence.md#pre-distribution-beta-verification--29-november-2026)

On 30 November the disposable Kratos candidate passed sign-in for new and existing accounts, and the patched OpenBao candidate restored a vendor snapshot with its original access policy. The three targeted High findings cleared in the candidate images. [Acceptance evidence](done/0013-workstation-acceptance-and-store-review.md#identity-and-raft-compatibility--30-november-2026)

On 30 November the Fedora Android rehearsal verified voter privacy as participation crossed three ballots in both directions. The same-signer Local update retained the phone session after correcting two headings at 160% text size. U1, U2 and U6 still need an unaided participant. [Handset ledger](../runbooks/extended-device-rehearsal.md#fedora-continuation--30-november-2026) · [Owner practice session](../runbooks/extended-device-rehearsal.md#using-the-prepared-fedora-practice-session)

## In progress

| Order | Decision | Evidence and remaining work |
| --- | --- | --- |
| 1 | [0001 · Workstation capacity](in-progress/0001-workstation-beta-and-performance-testing.md#linux-workstation-measurements-29-november-2026) | Both Linux placements passed the full target. Two APIs sustained 80 votes/s and 160 Activity reads/s for 30 minutes with eight uploads stalled, then published all eight once. All 24 sender trials and the combined photo workload passed. The sustained native Mac comparison remains. |

## Queued

| Order | Decision | What unlocks it |
| --- | --- | --- |
| 2, in parallel | [0008 · Participant study](todo/0008-beta-user-testing-and-release-evidence.md) | A Host/Voter pair can run the prepared first-use, send-and-vote and accessibility session. Record time and assistance. |
| 3, before store review | [0003 · Privacy and telemetry](todo/0003-privacy-and-gdpr.md) | Verify the public site after rollout, qualify crash reporting and withdrawal on signed candidates, and have the privacy owner complete disclosures. |
| 4, before publishing | [0014 · Store promotion](todo/0014-promote-the-running-workstation.md) | The namespace fix passed six checks. Supply the Play signing association and qualify the invite-only store artifact. Apple needs a signed TestFlight build and iPhone. |
| 5, before collecting live measurements | [0006 · Product measurement](todo/0006-beta-product-analytics.md) | Synthetic restart, expiry and archive restore passed. Approve the notice and qualify the separate live installation before enabling collection. |

**Before sharing photos externally**, the owner needs to sign in and record a moderation decision on the persistent site. **Before expanding the cohort**, retrieve and restore the complete off-host backup. The release checklist tracks both operator checks and the deferred Hetzner storage decision. [Private beta follow-ups](../../TODO.md#private-beta-follow-ups)

## Done

| Decision | Delivered scope | Follow-up owner |
| --- | --- | --- |
| [0015 · Private beta moderation](done/0015-private-beta-moderation.md) | The workstation records OpenModerate, SingGuard 8B, CPU OCR and text-rule evidence as JSONB. Validated uploads publish while observations are pending. | The synthetic owner removal and recipient denial passed. Personal owner access on the persistent site is a private operator sign-off. [Reviewer setup](../../apps/moderation/README.md) |
| [0013 · Workstation acceptance](done/0013-workstation-acceptance-and-store-review.md) | Operator confirmed beta email and the full mobile flow on the workstation. | [Follow-up](../../TODO.md#private-beta-follow-ups) |
| [0002 · Private photo storage](done/0002-private-beta-photo-storage.md) | Workstation SeaweedFS, signed uploads and authorized reads accepted for private beta. | [Follow-up](../../TODO.md#private-beta-follow-ups) |
| [0009 · Mobile redesign](done/0009-mobile-redesign-and-photo-framing.md) | Full mobile flow tested on the Mac and against the workstation, as confirmed by the operator. | [Follow-up](../../TODO.md#private-beta-follow-ups) |
| [0004 · Closed-round privacy and audience limits](done/0004-closed-round-privacy-and-beta-capacity.md) | Private-view expiry, primary authorization, 100-recipient cap and paged lists. | [0001 · Load qualification](in-progress/0001-workstation-beta-and-performance-testing.md) |
| [0005 · Push notification service](done/0005-push-notification-service.md) | Durable fan-out, per-device claims, subscription checks and restore procedure. | Linux sender capacity passed. Target-host alert delivery and the remaining signed-device cases are open. [Sender results](in-progress/0001-workstation-beta-and-performance-testing.md#push-sender-qualification) · [0008 · Device qualification](todo/0008-beta-user-testing-and-release-evidence.md#device-checks-that-need-a-facilitator). External delivery stays disabled in the first public beta. |
| [0007 · PostgreSQL relationships and deletion](done/0007-relational-integrity-and-deletion.md) | V37 constraints, erasure indexes and verified fresh and populated upgrades. | [Database verification](../workstation-beta-review.md#database-review-on-24-november) |
| [0012 · Mac preparation for the invited release](done/0012-workstation-invited-release.md) | DNS, mobile profile, signed Android rehearsal build and versioned release bundle. | [0013 · Site and store acceptance](done/0013-workstation-acceptance-and-store-review.md) |

Completed portions of mixed records are filed by subject in [workstation and privacy evidence](done/workstation-and-privacy-evidence.md), [mobile rehearsal evidence](done/mobile-rehearsal-evidence.md) and [workstation release evidence](done/workstation-release-evidence.md). The [former R2 filename](done/0002-private-r2-beta-photo-storage.md) records a superseded choice under the same ADR number.

When a check passes, record the build or revision, environment and observed outcome in its owning record. Move the decision to **done** once its scope is delivered and any separate release gate has a named owner here. Keep the original number when moving a record.

[Product release checklist](../../TODO.md) · [Configuration and implementation reference](../configuration.md) · [Editable topology](../diagrams/architecture.drawio) · [Deployment profiles](../runbooks/application-chart.md)
