# 0009 — Mobile redesign and photo framing

Accepted for private beta on 28 November 2026. The operator verified the host and voter flows on the Mac and against the workstation. [Mobile evidence](mobile-rehearsal-evidence.md) · [Full record at 3d6a930](https://github.com/lumx/howuliking-/blob/3d6a930a3177f7632196e9161021f1110ad711e8/docs/adr/done/0009-mobile-redesign-and-photo-framing.md)

## Screen and interaction contract

Use one Expo route per task on Android and iOS. Home separates incoming invitations and hosted rounds. The bell opens Notifications. Profile keeps a person's submitted votes in **Your activity**. Keep zero visibly distinct from an unanswered question.

Use the [populated gallery](../../design/screen-gallery.html) for visual comparison and the [design guide](../../design/README.md) for shared controls, spacing and feedback. Confirm gestures and permissions on the native target.

## Error presentation and recovery

Keep entered data on recoverable failures. Show an error at the affected field, section or page. On lost access remove the private view immediately. Preserve the intended destination through sign-in and reauthorize it against the current account.

### Beta message copy

| Situation | Recovery |
| --- | --- |
| Rejected code | Return focus to the code field. Keep resend subject to cooldown. |
| Photo unavailable | Offer **Retry photo** while access is valid. |
| Delivery uncertain | Offer **Check delivery**. Reconcile the original job before sending again. |
| Ballot reply lost | Look up the original receipt and show the saved scores. |
| Later page failed | Keep loaded rows visible and retry the failed page. |

[Original message matrix](https://github.com/lumx/howuliking-/blob/3d6a930a3177f7632196e9161021f1110ad711e8/docs/adr/done/0009-mobile-redesign-and-photo-framing.md#beta-message-copy) · [Current feedback rules](../../design/README.md#error-feedback-across-mobile)

## Photo framing, upload and cache policy

Keep editable framing, crop and overlays in the account's private draft. Render the detail JPEG on the phone and send its thumbnail crop with the reservation. The backend generates the thumbnail. Preserve the older two-file path for installed clients. Use authenticated, private reads and clear temporary media when leaving the view. [Sizes and lifecycle](../../media.md) · [Framing study](../../design/photo-framing.html)

## Implementation checklist

Exercise the bell, ballot, saved vote, framed photo send, people, links, avatars, templates, settings and consent. Compare populated, empty and failed states in both appearances. Verify interrupted sends, lost replies, account changes and existing drafts across upgrades. The [D01–D10 scenarios](https://github.com/lumx/howuliking-/blob/3d6a930a3177f7632196e9161021f1110ad711e8/docs/adr/done/0009-mobile-redesign-and-photo-framing.md#implementation-checklist) record the original cutover.

## Candidate verification and release decision

Use the [participant protocol](../todo/0008-beta-user-testing-and-release-evidence.md#a-session-a-tester-can-run) to measure a returning host's send within 60 seconds and a signed-in voter's submission within 30 seconds. Distinguish assisted sessions from unaided attempts. Recheck signed installs, recovery and delivery on the [release devices](../../runbooks/android-push-release-check.md#device-rehearsal).
