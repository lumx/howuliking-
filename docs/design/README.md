# Mobile UI design reference

Use the gallery to compare populated screens and interactions. Open it directly in a browser and select the same scene twice in **Mixed** appearance to compare light and dark. [Interactive gallery](screen-gallery.html) · [Photo framing study](photo-framing.html) · [Icon inventory](icon-taxonomy.md) · [Device evidence and route audit](../adr/done/mobile-rehearsal-evidence.md#mobile-route-and-recovery-audit)

## Banners and alignment

- Start with `Screen` or `ScrollScreen` for the 16 dp gutter and safe area. Use `ScreenHeader` for Back, toolbar actions and the destination banner. In searchable lists, keep that header and `SearchField` in the same scrollable list header. Align the banner, field and full-width actions to the screen gutter. [Screen and search components](../../apps/mobile/src/components/ui.tsx)
- Center Back and trailing actions vertically in the toolbar. Use the shared wordmark on Home and sign-in, with a separate padded question-mark tile on both backgrounds.
- Keep the heading leading and the destination artwork trailing. Let the title wrap and drop decorative art when it runs out of room. Use the main banner on main destinations and the quieter tint on detail screens. [Banners](../../apps/mobile/src/components/gallery-art.tsx)
- Apply `listRowInsets` once. Let the label and detail wrap in a flexible column and center trailing controls and thumbnails against that column. Reserve a consistent 48 dp target for icon-only actions. [Theme](../../apps/mobile/src/theme.ts) · [Rows](../../apps/mobile/src/components/action-row.tsx)
- Use numbered gold, silver, and bronze medals beside the measured use counts on ranked templates. Announce the rank and count with the template preview action. [Medal artwork](icon-taxonomy.md#editing-and-delivery)

## Horizontal dividers

**The group owns the line.** Rows and controls provide their padding and touch target. Use a horizontal rule at a change in content or task, such as from search controls to hosted rounds, between result groups, or between account settings sections. Keep an unruled heading for a subsection within the same task.

| When | Use |
| --- | --- |
| Adjacent plain rows in one group | Use `RowGroup` for a short set of actions, choices or scores. Use `ItemSeparatorComponent={Divider}` for a plain virtualized list or section. Draw one rule between actual peers. A group with one row has no row divider. |
| A section ends or the role of the content changes | Use `SectionHeading` with `divided` at a list boundary, `FormSection` in a long editor, or `Divider` when the screen already has a heading or layout. Put the line above the next section. |
| A distinct group of actions follows the content | Use one `ActionFooter` above the group. Keep inline actions such as **Use template** with the card they act on. |
| Adjacent boxed cards or rows with their own surface | Use a shared gap between cards. Keep the card outline and skip the additional row divider. |

Use the theme’s line colour at 1 dp so the rule remains visible on high-density screens. Keep a divider out of the accessibility order. In a review, count the lines in a singleton, a group with optional rows, and a multi-section list. Verify the last row, the first row under a heading, and the transition to the footer. [Shared divider, groups and footer](../../apps/mobile/src/components/ui.tsx) · [Layout tests](../../apps/mobile/test/responsive-layout.ui.test.js)

### Form and filter review

| Area | Boundaries to check |
| --- | --- |
| Home filters | Check Voting filters and Round filters. Separate status, sort, the date choices, and visibility. Keep Year and its optional Month choices together. Check the Reset and Apply footer with the filter sheet scrolled. |
| Templates | In Discover and Favourites, check sort, minimum rating, tags, and the Done footer. In new, edit, and customize, check name, questions, save location, description and tags, and save. Check the standalone tag picker, the listing rating form, and template selection. |
| Rounds and photos | Check photo and title, voting deadline, questions, preview, audience selection, and Send. In the deadline dialog, compare timer fields and shortcuts with the date shortcuts and manual picker. In photo and avatar editors, check the text prompt, layer choices, and apply actions. In voting and ballot review, check the break after the round context and before submission. |
| People | Check friend lookup results and the share-link footer, the group name and member selector, and saved groups and friends in both recipient pickers. Check populated, empty, and filtered lists. |
| Sign-in and profile | Check the email and code forms, sign-up, profile setup and editing, and terms consent. Keep related fields together and separate the main actions. |
| Account preferences | Check phone and account notification settings, haptic controls, blocked-account search, diagnostic sharing, and analytics. Follow current-email verification, both change-email code steps, and the deletion confirmation. |
| Reports and confirmations | Check reason choices, optional details, and submit for account, round, photo, and template reports. Check decision dialogs and simple option menus for a single clear action group. |

## Shared button, icon, and step layouts

- Use `Button` for actions and `ButtonRow` for related buttons. Let the row stack at narrow widths. Use `IconLabel` when an icon belongs to wrapped copy, and `OptionsButton` for an item menu. Use `ActionRow` for navigation and `ChoiceRow` for selection. [Shared components](../../apps/mobile/src/components/ui.tsx) · [Icon and text](../../apps/mobile/src/components/icon-label.tsx)
- Use `StepList` for a sequence with completed and upcoming steps, as in email changes and round delivery. For a short save, show progress on the action. [Step list](../../apps/mobile/src/components/step-list.tsx)

### Independent toggle rows

Use one `ToggleRow` per setting. The label and thumb share one touch target and one accessible switch state. Preserve each row’s saved value, busy state and error independently. Confirm an uncertain write before enabling another attempt. [Notification settings](../../apps/mobile/app/notifications.tsx) · [Save ordering tests](../../apps/mobile/test/notification-preferences.ui.test.js)

## Control colours

Pair a screen’s accent with its banner. Primary actions and active selections use that tint, with gold on Home and blue on unaccented screens. Keep secondary actions neutral. Checked indicators, selected chips and switch positions identify the state alongside colour. Disabled selected controls keep their position or indicator in neutral colours. Reserve the danger palette for destructive actions. [Theme and banner palette](../../apps/mobile/src/theme.ts)

## Error feedback across mobile

| Situation | Component |
| --- | --- |
| A field needs correction | `FieldError` beside the field. Keep valid values and return focus to the correction. |
| A section, action or later page needs recovery | Inline `Notice` beside that part of the screen. Keep a page retry in the footer. |
| A brief acknowledgement or failure | Passive `Notice` can float and let touches pass through. |
| Initial data is unavailable | `ErrorState` with Retry or a way back. Show empty-state copy after a successful read. |
| A decision must interrupt the flow | `Dialog` with the consequence and a clear way to cancel. |

Keep drafts, ratings and confirmed settings available during recoverable failures. Read back the saved result after an uncertain write. Clear private content when access ends. [Shared feedback](../../apps/mobile/src/components/feedback.tsx)

### Filters and actions on new screens

- Put a visible action label on the preview that opens the control. Include it in the accessible name of the preview and place the control before long supporting content, as in **Rate template** and **Your rating**. [Discover](screen-gallery.html#discover)
- Keep the filter title and completion action visible when choices need to scroll. Use the same numeric precision in the results, the filter, and any in-place result updates. Apply the filter before pagination and keep the selected values in the search summary.
- When a device save enables a server action, show which step succeeded. Keep the saved work and put a retry beside the pending action. Read back an uncertain write before retrying it. Use the same filtered result set for every continuation page.
- If an action makes an item eligible for a sorted list, make it available on the next read. Check a rating just below a displayed cutoff, a failed save acknowledgement, and a first rating before any background refresh.

### Review error recovery

Try a rejected code, a failed earlier page and an uncertain send in sequence. Check focus, the location of Retry and preservation of the original attempt. [Verify code](screen-gallery.html#verifyCode) · [Notifications](screen-gallery.html#bell) · [Interrupted send](screen-gallery.html#pendingSend)

## Vertical layout in the round flow

- **Home.** Keep To vote and My rounds separate. Keep the brand, bell, and segment controls above the scrolling feed, and restore each segment's position when returning to it. Keep search and filters together on both feeds. Offer Open, Closed, and All with Open as the default for invitations and All as the default for hosted rounds. Show the applied selections below search. Keep submitted ballots in Profile → Your activity. In My rounds, place voting time left immediately after the participation count and center each thumbnail within its row. [Home](screen-gallery.html#home)
- **Create and send.** Keep Change photo directly below the framing previews as a secondary action. Keep the focused title visible when the keyboard reduces the editor viewport. Show the unique audience in Send to. Let the footer scroll when keyboard or viewport size would hide the picker. Prepare detail and thumbnail JPEGs from the accepted framing, captions and drawings on the phone. [Composer](screen-gallery.html#draft) · [Photo editor](../../apps/mobile/src/components/round-photo-editor.tsx)
- **Voting deadline.** Timer shortcuts add 5 or 15 minutes or 1 or 3 hours to the duration. Under Date and time, show shortcuts for 15 minutes, 1 hour, 1 day and 7 days from now above the editable picker. [Composer](screen-gallery.html#draft)
- **Vote and results.** Keep each rating under its question and distinguish zero from unanswered. Lead results with participation and the overall average when allowed. Use score colour on the overall numeral. [Ballot and result](screen-gallery.html#result)
- **Templates and people.** Use the same section heading style across My templates, Discover and Favourites. Give regular template rows 32 dp trailing thumbnails and use the shared heading and section type sizes for the first two highlight cards. Keep 48 dp action targets and let the cards grow for longer text. Use space for group cards and hairlines between plain friend or member rows. [Templates](screen-gallery.html#templates) · [People](screen-gallery.html#groups)

### Haptic feedback

Keep each pattern switch and its Try button independently tappable. Give intensity choices room to stack, and preserve the saved choices visibly when the main switch is off. [Native settings](../../apps/mobile/app/settings/haptics.tsx) · [Device rehearsal](../runbooks/android-push-release-check.md#haptic-feedback-on-a-phone)

## Checking the layout

Review populated screens and their immediate transitions in both appearances. Check the narrow layout at 320 dp with a wrapped title and an open keyboard. Check alignment, line ownership and access to primary actions after scrolling. Exercise native Back and permission sheets on the workstation Android emulator unless the user specifies another target. Run dedicated accessibility checks such as 160% text, touch-target measurement, TalkBack or VoiceOver only when requested. Update the gallery with intentional design changes. [Native review procedure](../runbooks/android-push-release-check.md#device-rehearsal)

### Checking edge states across the app

Check empty, singleton, multi-section, loading, filtered, failed and recovered lists. Open and dismiss a dialog, repeat a long form with the keyboard open, and verify a linked destination after sign-in. [Screen journeys](screen-gallery.html) · [Route map and open gaps](../adr/done/mobile-rehearsal-evidence.md#mobile-route-and-recovery-audit)

### Verify feedback on a release candidate

Inject an initial read failure, a later-page failure and a lost acknowledgement in a disposable environment. Verify that Retry remains reachable, the original action is recoverable and a screen reader announces each update once. Record the device, build and result in the release evidence. [Candidate checklist](../../TODO.md#private-beta-follow-ups)
