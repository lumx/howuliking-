---
name: dev-cleanup
description: Offer a choice of Linux workstation disk audits and cleanup tasks, maintain Git object stores, clean cached Fedora RPMs and development packages, and review old howuliking Docker or Podman builds. Cleanup requires an explicit request.
---

# Development storage

For teardown within a test run, follow [test environments and cleanup](../../../docs/development.md#test-environments-and-cleanup). Keep workstation maintenance separate from that teardown.

## Ask what to clean

When invoked without specific targets, ask in chat “What would you like to do?” and wait for a selection. Offer a compact menu with audit only, prune uv, verify npm, prune shared pnpm, maintain Git, clear all cached Fedora RPM downloads (including recent ones), review Docker images, review Podman images, or cancel. Accept multiple names in one reply. Use a selection UI when available and support free text for multiple choices. Never preselect cleanup. Ask which checkout if Git was selected without a path. A specific request already counts as a selection.

Run only selected actions. Audit and image review are read-only. Cancel or an empty selection makes no changes. Clarify conflicting or ambiguous choices. Use the checks below before cleanup, report skipped items and stop on unexpected paths or errors.

Measure the target filesystem with `df -hT / "$HOME" "$PWD"` before and after. Use bounded `du -xhd1` on relevant project, cache and tool directories. For container audits, check local Docker and rootless Podman separately with `docker --host=unix:///var/run/docker.sock system df` and `podman --remote=false system df`. Shared layers, hard links and Btrfs snapshots make totals non-additive. Report unavailable engines and distinguish estimated reclaimable space from the measured change.

Only remove items when the owner explicitly requests cleanup covering those items. Respect the checkout's maintenance rules. Skip busy tools and builds. Leave persistent beta, Kubernetes, volumes, containers, backups, datasets, model weights, source trees, installed environments and system packages alone.

The audit scans direct checkouts under `~/Git`. For another parent, run `bash .agents/skills/dev-cleanup/scripts/storage.sh PARENT` from the repository root. Rank consumers and flag incomplete measurements. Schedule only on request.

For the read-only audit run `bash .agents/skills/dev-cleanup/scripts/cleanup.sh audit`. Before other actions read the selected section of [maintenance commands and safety checks](references/maintenance.md). Preview first and report blockers promptly. Keep mutations sequential.
