# Architecture decision records

The [configuration and decision reference](../configuration.md) connects these decisions to their implementation, deployment settings and verification. See the [editable topology](../diagrams/architecture.drawio) and [shared chart profiles](../runbooks/application-chart.md) for the workstation and Hetzner placements.

| Record | Status |
| --- | --- |
| [0001 — Workstation beta hosting and performance testing](0001-workstation-beta-and-performance-testing.md) | Accepted |
| [0002 — Private Hetzner Object Storage for beta photos](0002-private-beta-photo-storage.md) | Accepted |
| [0003 — Privacy, GDPR and beta telemetry](0003-privacy-and-gdpr.md) | Accepted with release checks pending |
| [0004 — Closed-round privacy and public beta capacity](0004-closed-round-privacy-and-beta-capacity.md) | Accepted and implemented · capacity qualification pending |
| [0005 — Push notification service and device fan-out](0005-push-notification-service.md) | Accepted · workstation qualification pending |
| [0006 — Beta product measurements and continuity into production](0006-beta-product-analytics.md) | Umami isolation and account continuity decided · collection and rollout proposed |
| [0007 — PostgreSQL relationships, deletion and timestamps](0007-relational-integrity-and-deletion.md) | Accepted and implemented in V37 |
| [0008 — Beta user testing and remaining release checks](0008-beta-user-testing-and-release-evidence.md) | Proposed · supervised user testing and release evidence |
| [0009 — Mobile redesign, photo framing and beta delivery](0009-mobile-redesign-and-photo-framing.md) | Design direction accepted · implementation checklist and candidate gates open |
| [0012 — Prepare the invite-only workstation release on the Mac](0012-workstation-invited-release.md) | Accepted · Cloudflare names reserved, workstation commissioning pending |
| [0013 — Commission the workstation and qualify the store release](0013-workstation-acceptance-and-store-review.md) | Accepted · local preparation verified, workstation and store gates open |
| [0014 — Promote the running workstation release](0014-promote-the-running-workstation.md) | Accepted · invite-only store promotion and subsequent runtime admission |
| [0015 — Moderation for the private beta](0015-private-beta-moderation.md) | Private CPU gate deployed · workstation rehearsal measured · external photo-sharing qualification pending |
