# Public beta code and security review

[Full record at 3d6a930](https://github.com/lumx/howuliking-/blob/3d6a930a3177f7632196e9161021f1110ad711e8/docs/archive/public-beta-security-review.md) includes the detailed checks and supporting evidence. Use the [operator guides](../runbooks/README.md) for current procedures.

## Linux release candidates · 1 December 2026

The 1 December Linux/amd64 candidate scan reported no critical findings in the Kratos, OpenBao or Nginx runtime images. High findings remained. The [full image table](https://github.com/lumx/howuliking-/blob/3d6a930a3177f7632196e9161021f1110ad711e8/docs/archive/public-beta-security-review.md#linux-release-candidates--1-december-2026) identifies the manifests, exceptions and database time. Reassess the exact candidate before release.

## Candidate worker and dependency triage · 29 November 2026

Chart 0.15.3 qualified the subscriptions-only worker on a disposable stack. The installed site still used revision 14 at the time.

## Identity and secrets image candidates · 30 November 2026

The three findings with affected code present in the 29 November review cleared on the disposable Linux candidates. This result covered those candidate images only.

## Container image scan

The [original findings](https://github.com/lumx/howuliking-/blob/3d6a930a3177f7632196e9161021f1110ad711e8/docs/public-beta-image-findings.csv) belong to the November inventory. The later [workstation release checks](../adr/done/workstation-release-evidence.md#private-beta-security-closeout-on-7-december-2026) recorded the V59 rollout and local restore.
