# 0004 — Closed-round privacy and public beta capacity

Decision recorded 22 November 2026.

**Done · privacy and audience implementation reviewed 28 November 2026.** The app expires private round content from the start of the authorization request. The server enforces the 100-recipient cap, and paged APIs serve the bounded lists below. Recorded checks cover cross-instance retries, stale replica denial and private content expiry on both mobile platforms. [Mobile access window](../../../apps/mobile/src/features/rounds/round-access.ts) · [Round service](../../../backend/src/main/java/app/howuliking/rounds/RoundService.java) · [API integration tests](../../../backend/src/test/java/app/howuliking/RoundBallotApiTest.java) · [Verification history](https://github.com/lumx/howuliking-/blob/3d6a930a3177f7632196e9161021f1110ad711e8/docs/adr/done/workstation-and-privacy-evidence.md#adr-0004)

On 30 November the physical Android voter retained their own ratings as the count rose from one ballot to three. Group averages appeared at three and disappeared from the foreground phone when the third voter was removed after closure. The primary then held two ballots, and the removed voter’s round, results and both photo requests returned 404. [Android device evidence](../../archive/device-sessions.md#fedora-continuation--30-november-2026)

The Linux sustained-load and primary-recovery checks passed. [Capacity evidence](../in-progress/0001-workstation-beta-and-performance-testing.md#linux-workstation-measurements-29-november-2026)

## Visibility of private round content

A focused, foreground round may display its photo, results and named ballots for up to **30 seconds from the start of the last successful authorization check**. A slow response consumes that window. A conditional results response renews it only after the server checks the current viewer on the primary. A detail response cannot renew cached averages. The app requests fresh results every 15 seconds on a closed round. A recipient who missed voting rechecks round detail at the same interval. Open rounds also use the deadline because a host can close voting early.

A denial clears the private screen and its full-size photo. A change from three counted ballots to two removes voter-visible averages and keeps the viewer’s own scores. Losing connectivity leaves a still-valid view available until expiry. Expiry hides the content and shows a retry action. Leaving the screen or backgrounding clears its private view. Focus, foreground and reconnect trigger a fresh read. Unsent local ratings survive a transient loss of connectivity.

The 15-second interval gives a typical closed viewer another chance to revalidate before expiry. The deadline still applies through a network outage. Conditional reads reuse the existing primary authorization path and keep unchanged response bodies off the wire.

## Audience and lists

A round supports **100 distinct active recipients**, including those who have voted. Publication and subsequent sends expand owned groups, deduplicate eligible friends, and exclude withdrawn recipients. Decline, block and account removal free a slot. Sending again cannot revive a withdrawn invitation. The host previews the number of new recipients and available slots before sending. The server makes the final decision under the round lock. An over-limit request returns HTTP 422 with `AUDIENCE_LIMIT` and commits no invitations, Activity or send receipt. An exact retry returns its original receipt. A queued photo publication uses the friends selected at Send, even if the host edits or deletes a selected group during transfer. Publication still checks whether each selected friend is eligible. An active recipient here is an invitation in the `INVITED` state. Suspending a recipient denies access and leaves the existing invitation in place. The participation denominator includes declined invitations and can exceed the active audience limit.

The cap bounds relationship locks and invitation writes in one transaction. Directory sizes are independent of round size, so search and pagination happen on the server before the mobile app receives rows.

| Screen or API | Page size | Search and loading |
| --- | ---: | --- |
| Friends, incoming and outgoing requests, blocked accounts | 20 per directory | Search visible display names and usernames. Friends and requests have independent cursors. |
| Groups, group member editing and the round recipient picker | 20 per directory | Search group names or accepted friends. Group summaries carry counts. The editor writes additions and removals so saving preserves members outside the loaded pages. |
| Templates and the new-round chooser | 20 | Search authorized starter and personal templates by name or question. A template opened from a link or the library is fetched by ID. |
| Notifications, To vote and Profile → Your activity | 50 | Search visible event wording, titles and host names. Apply authorization and view filters before taking the page. |
| My rounds | 100 | Title search combines with the existing sort, date and hidden filters. |
| Moderator reports | 100 | Continue the oldest-first unresolved queue using the timestamp and report ID. Each page requires a signed-in, allowlisted moderator. The invited single-owner profile accepts the designated owner’s email-code session. Other profiles require MFA. [Moderation decision](0015-private-beta-moderation.md#decision) |
| Named ballots | On demand | Hosts can expand ballots. The recipient limit bounds this response for new rounds. Existing larger rounds retain access to their full history. |

The mobile lists offer scroll loading and a labeled button. Cursors include an ID tie-breaker. Changing search or account starts a new window. Home and Activity poll the first page and visible pages. Re-entering a stale page rechecks it. A changed boundary discards invalid continuations. The older directory and moderation endpoints remain available to existing callers.

## Rollout

Deploy the compatible API before distributing the mobile build that uses the paged endpoints. Include the updated build in the public beta cohort. Older clients can still call their original endpoints and can keep a previously opened closed round on screen beyond the new deadline. The updated app enforces expiry on the device even when it cannot reach the API. Background push delivery is optional.

## Public beta release gate

The workstation capacity record owns the sustained workload, topology comparisons and recovery targets. [ADR 0001 release gate](../in-progress/0001-workstation-beta-and-performance-testing.md#public-beta-release-gate)
