# Workstation maintenance

## Commands

In chat, use `bash .agents/skills/dev-cleanup/scripts/cleanup.sh TARGET` from the repository root with `audit`, `uv`, `npm`, `pnpm`, `fedora` or `git "$repo"`. Cleanup commands preview by default. Append `--apply` only for selected actions after checking tool activity, offline needs and Git settings. For images use the review helper below.

From the repository root, `bash .agents/skills/dev-cleanup/scripts/cleanup.sh` opens the menu. It previews chosen cleanup commands and requires a typed yes before applying them. The menu cannot check busy tools, recovery requirements or offline needs.

The pnpm command targets the workstation's shared v11 store via cached Corepack pnpm 12.4.1 from home. A checkout can override the default store. Verify the target first and skip if the manager or store has changed. Check `uv cache dir` and `npm config get cache` from the intended working directory. Cache cleanup can require later downloads. Gradle, SDKs and container images remain separate reviews.

## Git

Packed history is normal. Use loose object size, pack count, prune-packable counts and garbage as diagnostic clues. Investigate garbage before maintenance. For a trusted, idle repository with enough scratch space, check shared worktrees, alternates, local maintenance settings, hooks and expiry overrides first. Skip uncertain stores and unusually short retention. With explicit Git maintenance authorization use `git -C "$repo" maintenance run --auto --no-detach --task=gc` once per common directory. A no-op is expected below Git's thresholds. Recheck counts and report the result.

Preserve branches, stashes and normal reflog recovery windows. Avoid forced pruning, manual object deletion, expiry changes, resets and worktree cleaning. Leave LFS objects and package-manager Git clones to their owning tools. Report ignored build outputs separately from Git storage.

## Fedora packages

Separate cached downloads from installed packages. Check for active transactions, staged offline upgrades and offline dependencies. Skip cleanup if unsure. For explicitly authorized system RPM cache cleanup use `pkexec dnf clean packages` on this workstation. It clears all cached package downloads, including recent ones. If the request limits age or versions, report candidates only. Preserve metadata, installed RPMs and kernels. Never infer authorization for autoremove or a full cache purge.

## Versioned builds

Run `python3 .agents/skills/dev-cleanup/scripts/images.py docker` and `python3 .agents/skills/dev-cleanup/scripts/images.py podman` from the repository root. Use `--keep N` to override five and repeat `--pin repository:tag` for known pins. Each engine and repository is independent. The helper sorts by image creation time, keeps cutoff ties and filters container references including stopped containers, multiple tags and common protected names.

REVIEW rows are candidates only. Check tags and digests against project configuration, release records, current deployments and rollback requirements. Skip uncertain references. Treat workstation.local images as release assets unless confirmed disposable. The helper cannot see external consumers. Rerun immediately before removal and verify each approved tag still resolves to its reported full ID. Remove one exact tag at a time with the same local engine options and `image rm --no-prune REPOSITORY:TAG`. Stop on drift or conflicts. Never force, prune all images or prune volumes. Rerun the report afterward.

## Package and build caches

For independently installed SDKs or toolchains, use manager inventory and version ordering per package, platform and channel. Keep the newest five plus active, default, pinned, offline-required and project-referenced versions. Check lockfiles, wrappers and other checkouts before manager-native removal. Skip if usage is unclear.

Shared dependency stores have their own reachability rules. Check actual cache paths and local command help. For authorized unused-cache cleanup prefer `uv cache prune`, `pnpm store prune` or `npm cache verify` as applicable. Explain potential downloads on subsequent builds. Leave Gradle's internal version directories to its managed cleanup. For explicitly requested Docker build-cache cleanup, inspect builder usage and target only unused old records on the local default builder with an age filter, for example `docker --host=unix:///var/run/docker.sock builder prune --filter until=720h`. Do not equate cache records with package versions.
