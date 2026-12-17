# how u liking?

Friends privately rate a shared experience. A host posts a photo, asks up to ten questions and invites friends to give each answer zero to five stars. For homemade pizza, try **Flavor**, **Crust** and **Would order again**.

Rate things and experiences. In the 18+ invited beta, a host can also ask invited friends to score their own appearance in a solo photo. Keep those requests in private rounds. Prohibit rating anyone else’s appearance, comparisons between people, humiliation and photos shared without permission. [Beta status](TODO.md#private-beta-follow-ups) · [iPhone qualification](TODO.md#deferred-iphone-checks)

## Navigation

| Destination | What belongs here |
| --- | --- |
| Home → To vote | Invitations, initially open. Include missed closed rounds on request. |
| Home → My rounds | Hosted rounds, initially all visible rounds. Continue a draft, check results or manage a round. |
| New round | The center action starts photo capture or selection. |
| Bell | Notifications for invitations, friend requests and updates. Activity works with push turned off. |
| Profile | Edit profile, friends, groups, templates, notifications, settings and **Your activity** for private voting history. |

## Functional requirements

### Join and return

An admitted tester signs in by email code. Offer resend and email correction. First use requires a display name and unique username. Email stays private. A profile picture is optional.

Return to the original invitation after sign-in and profile setup. A link identifies a destination. Require current access before showing a private title, photo, scores or recipients. Show a neutral install page when the app is missing and explain how to reopen the link. Explain wrong-account, expired and removed states without disclosing content.

### Friends and groups

Search accepted friends and incoming or outgoing requests separately.
Under **Add friends**, find partial username or display-name matches or share a friend link. Keep sharing available during search. Let senders cancel and recipients accept, decline or block. Unblocking permits a new request.

Groups are private named lists of accepted friends. A send captures the selected people. Renaming, editing or deleting a group affects future sends.

### Create and share

1. Ask for camera permission at first use. Require a photo, nonblank title and 1–10 ordered questions. Keep framing, text and emoji editable locally until send. Preserve drafts across navigation, relaunch and failed uploads.
2. Choose a timer of 1 minute to 14 days, defaulting to 1 hour from publication, or a future closing date and time.
3. Select friends or groups. Preview the unique count and remaining space for up to 100 active recipients. If nobody qualifies, offer to add friends and resume the draft.
4. Show preparation, upload and publication progress. Reconcile a lost reply before retrying. Confirm the send once in the app and Activity.
5. Publication fixes the photo, title and questions. While open, a host can add recipients, share a link with existing recipients, send one reminder to eligible nonvoters or end voting early.

### Vote and close

Show the title, photo, host and questions. Start each answer blank. Require an explicit integer from 0 to 5. Show all selections and **The host can see your name and scores.** Confirm once and lock the ballot. Keep answers through connection errors and reopen the saved receipt after an uncertain submission.

After close, hosts and voters can reopen their results. Other invitees see **Voting ended**. Hiding a round only changes the host’s list. Deleting it takes the round and photo offline after confirmation.

### Counting and visibility

- Count unique invited accounts across groups and repeat sends. Declining removes the invitation and frees a slot while preserving the historical invitation count. One account contributes at most one ballot. Apply deletion and moderation changes even after close.
- Weight all questions and ballots equally, including zero. Round once for display. Show **No ratings yet** before the first ballot.
- Hosts see participation, named ballots and averages. Voters see their own submission and see averages only while at least three ballots count. Someone who has yet to vote sees the prompt and status.
- Refresh on focus, resume and reconnect. Clear private views on denial, background or loss of focus. Even offline, hide them within 30 seconds from the start of the last successful access check. [Visibility rules](docs/adr/done/0004-closed-round-privacy-and-beta-capacity.md#visibility-of-private-round-content)

### Sorting and hiding on Home

Each list keeps its own search, filters and sort. Cards show a thumbnail, title, status and permitted results.

| Sort | My rounds |
| --- | --- |
| Date | Newest first by default. Group by local opening month and year and support jumping to a month. |
| Completion | Sort by exact fraction descending. Group by floored percentage in ten-point bands, with 100% separate. Put zero-recipient rounds last and show the response count. |
| Average | Sort and group by the displayed one-decimal average in half-star bands, with 5.0 separate. Put unrated rounds after 0.0. |

Break ties newest first. Offer **Hide** by swipe and menu. **Include hidden** starts off. When enabled, mark hidden cards and offer **Unhide**.

### Templates

**My templates** contains question sets you create or save on this phone or online. Search by title or question, preview the questions and import them in order. A fresh round starts with **Overall**. Choosing a template replaces that untouched question immediately. Confirm before replacing custom questions. You can edit, reorder or remove questions before sending.

Support on-device, private online, link and public editions. Customizing a borrowed template or changing previously listed questions creates an independent edition. Metadata corrections can stay in place.

Discover defaults to **Most used** unless the account chose another sort. Search by title or exact @username with up to three tags. Show ranks, use counts including zero, questions and ratings. Support saving, customizing, favourites, rating and reporting. Unpublishing removes discovery and link access while preserving saved copies and published rounds. [Attribution, ranking and statistics](docs/runbooks/template-directory.md)

### Settings, safety and notifications

- Keep friendships, groups, photos and invitations through username or verified email changes. Offer help for lost inbox access. Require fresh authentication for [data download and account deletion](docs/runbooks/gdpr-requests.md).
- Blocking revokes shared private access and prevents new requests and invitations. Offer reports for rounds, accounts and public templates. The [invited beta owner](docs/adr/done/0015-private-beta-moderation.md) reviews reports and model findings and can dismiss, remove or suspend.
- Offer **Friend activity**, **Round invites** including reminders, and **Round updates** including send, first ballot, all votes and close. A sole ballot triggers the all-votes update. Keep private details off the lock screen. Recheck access when opening a notification.
- Save [haptics](docs/design/README.md#haptic-feedback) per device. Keep push, diagnostics, crash reporting and product measurement choices independent.

## Non-functional requirements

| Measure | Target |
| --- | --- |
| Returning host | Choose or take a photo and send within 60 seconds. |
| Signed-in invitee | Complete three questions within 30 seconds. |
| Ballot readiness | Usable within three seconds for at least 75% of authorized opens on a representative mid-range phone over simulated 4G. |
| Accessibility | Label questions, scores and selected states. Support keyboard navigation, larger text, sufficient contrast, non-color cues and alternatives to gestures. |
| Reliability and privacy | Concurrent retries count once. Preserve drafts and ratings. Strip photo location metadata and protect every image with the round’s current access rules. |

## End-to-end acceptance check

1. Install from a friend link, reopen it, sign in and accept. With push off, verify the round invitation appears in Activity. Check signed-out, invited and outsider access.
2. Resume a photo draft, reorder saved questions and send to overlapping groups with five unique recipients. Edit a group and verify the prior audience stays fixed.
3. Submit `0,5,5`, `5,4,5` and `5,4,5`. Lose one response and retry. Expect **3 of 5** in **60–69%** and **4.2** in **4.0–4.4**. Check voter privacy before and after the third ballot.
4. Hide, restore and close. Verify late voting fails. Block a friend and check earlier links. Delete the host account and check old sessions and access.
5. Copy a public template from another account. Unpublish it and verify the link closes while copies and prior rounds retain their questions.

Use [synthetic accounts](docs/development.md#review-the-local-app) before [participant sessions](docs/adr/todo/0008-beta-user-testing-and-release-evidence.md#a-session-a-tester-can-run). Keep accounts and voting free. Offer **Start your own round** after voting. With [explicit consent](docs/adr/todo/0006-beta-product-analytics.md), measure invitation conversion and repeat hosting within 30 days.
