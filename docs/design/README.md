# Mobile UI design reference

Open the [interactive gallery](screen-gallery.html) locally. In **Mixed**, choose the same scene on the left and middle phones to compare appearances. Each phone has independent sample data. Use code `246810` for verification.

[![Gallery preview with Home, Notifications and a saved ballot](screen-gallery.png)](screen-gallery.html)

| Review | Start here |
| --- | --- |
| Vote and host | [Home](screen-gallery.html#home) · [Ballot](screen-gallery.html#ballot) · [Results](screen-gallery.html#result) |
| Create | [New round](screen-gallery.html#draft) · [Framing](photo-framing.html) · [Crop preview](photo-framing.png) · [Interrupted send](screen-gallery.html#pendingSend) |
| People and templates | [Profile](screen-gallery.html#profile) · [Groups](screen-gallery.html#groups) · [Discover](screen-gallery.html#discover) |
| Account | [Phone alerts](screen-gallery.html#preferences) · [Haptics](screen-gallery.html#haptics) · [Analytics](screen-gallery.html#analytics) · [Download](screen-gallery.html#download) · [Appeals](screen-gallery.html#moderation) |

These are browser mockups. Verify permissions, vibrations, email delivery and real uploads on the native target. [Icon inventory](icon-taxonomy.md) · [Device evidence](../adr/done/mobile-rehearsal-evidence.md#mobile-route-and-recovery-audit)

## Native components

Start a local development client with `EXPO_PUBLIC_COMPONENT_GALLERY=true ./scripts/dev mobile local` to open the [interactive component gallery](../../apps/mobile/dev/component-gallery.tsx). Switch the device appearance to compare light and dark. Try the search, code input and dialog. Under **Screen examples**, open a synthetic journey such as an invitation, ballot or offline retry. Select zero, clear the rating, then compare it with the locked rating. Follow the [native screenshot checks](native-visual-checks.md) to compare iOS and Android in both appearances. Restart Metro without the flag to return to the app. The gallery has no public route and runs only in local development builds.

- Import shared controls from [`@/design-system/ui`](../../apps/mobile/src/design-system/ui.ts) and theme values from [`@/design-system/tokens`](../../apps/mobile/src/design-system/tokens/index.ts). Use [`@/design-system/art`](../../apps/mobile/src/design-system/art.ts) for artwork and [`@/design-system/motion`](../../apps/mobile/src/design-system/motion/index.ts) for timing, easing and system motion preferences.
- Put a reusable control and its styles together in `primitives`, `forms`, `layout`, `overlays` or `feedback`. Import siblings directly inside the design system. Export the control from `ui.ts` and add its states to the gallery.
- Keep product-specific UI under [`src/features`](../../apps/mobile/src/features). For example, `StarPicker` draws a selection while [round ratings](../../apps/mobile/src/features/voting/round-ratings.tsx) decides which questions to display.
- Keep the Expo files for [New round](../../apps/mobile/src/features/rounds/composer/screen.tsx), [Round details](../../apps/mobile/src/features/rounds/detail/screen.tsx), [Friends](../../apps/mobile/src/features/friends/screen.tsx), [Groups](../../apps/mobile/src/features/groups/screen.tsx) and [Templates](../../apps/mobile/src/features/templates/library/screen.tsx) as route exports. Each feature owns its screen, data hooks, actions and styles. Keep storage and retry logic beside the features that own the data.
- The [dependency test](../../apps/mobile/test/design-system.test.mjs) runs with the mobile Node suite. It checks public imports, keeps shared controls independent of product data and prevents tokens from importing components.

## Banners and alignment

- Start with `Screen` or `ScrollScreen` for the 16 dp gutter and safe area. Use `ScreenHeader` for Back, toolbar actions and the destination banner. In searchable lists, keep that header and `SearchField` in the same scrollable list header. Align the banner, field and full-width actions to the screen gutter. [Screen and search components](../../apps/mobile/src/design-system/ui.ts)
- Center Back and trailing actions vertically in the toolbar. Use the shared wordmark on Home and sign-in, with a separate padded question-mark tile on both backgrounds.
- Keep the heading leading and the destination artwork trailing. Let the title wrap and drop decorative art when it runs out of room. Use the main banner on main destinations and the quieter tint on detail screens. [Banners](../../apps/mobile/src/design-system/icons/gallery-art.tsx)
- Apply `listRowInsets` once. Let the label and detail wrap in a flexible column and center trailing controls and thumbnails against that column. Reserve a consistent 48 dp target for icon-only actions. [Theme](../../apps/mobile/src/design-system/tokens/index.ts) · [Rows](../../apps/mobile/src/design-system/primitives/action-row.tsx)
- In My templates, use the same compact blue card for every result, including searches. Show the title, question count and storage or visibility. Keep tags and questions in the preview. If a search only matches a question, show the matching prompt on the card. Use Select to delete in the library toolbar. In the round picker, show New template instead and omit management menus.
- Reserve numbered medals for the first three Most used results with recorded rounds. Use blue cards for other sorts and zero counts. Match each card and thumbnail backing to its medal, with dark ink on the pale surfaces. Use the Templates blue for unranked highlights. Announce the rank and count with the template preview action. [Medal artwork](icon-taxonomy.md#editing-and-delivery)

## Horizontal dividers

**The group owns the line.** Rows and controls provide their padding and touch target. Use a horizontal rule at a change in content or task, such as from search controls to hosted rounds, between result groups, or between account settings sections. Keep an unruled heading for a subsection within the same task.

| When | Use |
| --- | --- |
| Adjacent plain rows in one group | Use `RowGroup` for a short set of actions, choices or scores. Use `ItemSeparatorComponent={Divider}` for a plain virtualized list or section. Draw one rule between actual peers. A group with one row has no row divider. |
| A section ends or the role of the content changes | Use `SectionHeading` with `divided` at a list boundary, `FormSection` in a long editor, or `Divider` when the screen already has a heading or layout. Put the line above the next section. |
| A distinct group of actions follows the content | Use one `ActionFooter` above the group. Keep inline actions such as **Use in a round** with the card they act on. |
| Adjacent boxed cards or rows with their own surface | Use a shared gap between cards. Keep the card outline and skip the additional row divider. |

Use the theme’s line colour at 1 dp so the rule remains visible on high-density screens. Keep a divider out of the accessibility order. In a review, count the lines in a singleton, a group with optional rows, and a multi-section list. Verify the last row, the first row under a heading, and the transition to the footer. [Shared divider, groups and footer](../../apps/mobile/src/design-system/ui.ts) · [Layout tests](../../apps/mobile/test/responsive-layout.ui.test.js)

### Form and filter review

| Area | Boundaries to check |
| --- | --- |
| Home filters | Check Voting filters and Round filters. Separate status, sort, the date choices, and visibility. Keep Year and its optional Month choices together. Check the Reset and Apply footer with the filter sheet scrolled. |
| Templates | In Discover and Favourites, check sort, minimum rating, tags, Reset and the Done footer. Reset keeps the query and saved default. Check the creator and heart above shared questions. In new, edit, and customize, check name, questions, save location, description and tags, and save. Check the standalone tag picker, the listing rating form, and template selection. |
| Rounds and photos | Check photo and title, questions, voting deadline, preview, audience selection, and Send. In the deadline dialog, compare timer fields and shortcuts with the date shortcuts and manual picker. In photo and avatar editors, check the text prompt, layer choices, and apply actions. In voting and ballot review, check the break after the round context and before submission. |
| People | Check friend lookup results and the share-link footer, the group name and member selector, and saved groups and friends in both recipient pickers. Check populated, empty, and filtered lists. |
| Sign-in and profile | Check the email and code forms, sign-up, profile setup and editing, and terms consent. Keep related fields together and separate the main actions. |
| Account preferences | Toggle phone alerts separately from account choices. Check haptics, blocks, diagnostics and analytics withdrawal. Test email verification, downloads, appeals and deletion. |
| Reports and confirmations | Check reason choices, optional details, and submit for account, round, photo, and template reports. Check decision dialogs and simple option menus for a single clear action group. |

## Shared button, icon, and step layouts

- Use `Button` for actions and `ButtonRow` for related buttons. Let the row stack at narrow widths. Use `IconLabel` when an icon belongs to wrapped copy, and `OptionsButton` for an item menu. Use `ActionRow` for navigation and `ChoiceRow` for selection. [Shared components](../../apps/mobile/src/design-system/ui.ts) · [Icon and text](../../apps/mobile/src/design-system/icons/icon-label.tsx)
- Give action buttons 12 dp corners and 12 dp horizontal padding at standard text size. Use [FilterChip](../../apps/mobile/src/design-system/primitives/filter-chip.tsx) for compact choices. Center the 38 dp control with 10 dp corners in its 48 dp target, with 10 dp on either side of the label and 8 dp between targets. Place “All months” and “Any rating” beside their headings so the values below wrap together.
- Use `StepList` for a sequence with completed and upcoming steps, as in email changes and round delivery. For a short save, show progress on the action. [Step list](../../apps/mobile/src/design-system/primitives/step-list.tsx)

### Independent toggle rows

Use one `ToggleRow` per setting. The label and thumb share one touch target and one accessible switch state. Preserve each row’s saved value, busy state and error independently. Confirm an uncertain write before enabling another attempt. [Notification settings](../../apps/mobile/app/notifications.tsx) · [Save ordering tests](../../apps/mobile/test/notification-preferences.ui.test.js)

## Control colours

Pair a screen’s accent with its banner. Primary actions and active selections use that tint, with gold on Home and blue on unaccented screens. Keep secondary actions neutral. Checked indicators, selected chips and switch positions identify the state alongside colour. Disabled selected controls keep their position or indicator in neutral colours. Reserve the danger palette for destructive actions. [Theme and banner palette](../../apps/mobile/src/design-system/tokens/index.ts)

## Error feedback across mobile

| Situation | Component |
| --- | --- |
| A field needs correction | `FieldError` beside the field. Keep valid values and return focus to the correction. |
| A section, action or later page needs recovery | Inline `Notice` beside that part of the screen. Keep a page retry in the footer. |
| A brief acknowledgement or failure | Passive `Notice` can float and let touches pass through. |
| Initial data is unavailable | `ErrorState` with Retry or a way back. Show empty-state copy after a successful read. |
| A decision must interrupt the flow | `Dialog` with the consequence and a clear way to cancel. |

Keep drafts, ratings and confirmed settings available during recoverable failures. Read back the saved result after an uncertain write. Clear private content when access ends. [Shared feedback](../../apps/mobile/src/design-system/feedback/feedback.tsx)

### Filters and actions on new screens

- Put a visible action label on the preview that opens the control. Include it in the accessible name of the preview and place the control before long supporting content, as in **View questions** and **Questions**. [Discover](screen-gallery.html#discover)
- Keep the filter title and outlined Done action visible when choices need to scroll. Line up minimum ratings in three equal columns where they fit. Use the same numeric precision in the results, the filter, and any in-place result updates. Apply the filter before pagination and keep the selected values in the search summary.
- When a device save enables a server action, show which step succeeded. Keep the saved work and put a retry beside the pending action. Read back an uncertain write before retrying it. Use the same filtered result set for every continuation page.
- If an action makes an item eligible for a sorted list, make it available on the next read. Check a rating just below a displayed cutoff, a failed save acknowledgement, and a first rating before any background refresh.

### Review error recovery

Try a rejected code, a failed earlier page and an uncertain send in sequence. Check focus, the location of Retry and preservation of the original attempt. [Verify code](screen-gallery.html#verifyCode) · [Notifications](screen-gallery.html#bell) · [Interrupted send](screen-gallery.html#pendingSend)

## Vertical layout in the round flow

- **Home.** Keep To vote and My rounds separate. Keep the brand, bell, and segment controls above the scrolling feed, and restore each segment's position when returning to it. Keep search and filters together on both feeds. Make the full featured invitation tappable. Give the title the full width and place Vote now beside the host and deadline when space allows. Stack the action below those details on narrow screens or with larger text. On other open rows show the closing time or question count. Offer Open, Closed, and All with Open as the default for invitations and All as the default for hosted rounds. Show the applied selections below search. Keep submitted ballots in Profile → Voting history. In My rounds, keep time left beside participation and show the one-decimal average or “No ratings yet” below it. [Home](screen-gallery.html#home)
- **Create and send.** Start fresh rounds with the editable question **Overall**. Let a template replace the untouched starter directly. Confirm before replacing custom questions. Keep Use template beside Questions and the closing time below the questions. Pin Choose friends above the safe area or keyboard, letting it scroll on short screens. Hide the tab bar while composing. Show the Home poster with Edit photo, switching to a thumbnail with Edit photo aligned to the trailing edge on narrow screens or while the keyboard is open. Let the photo and Edit photo open the same inline editor. Focus an empty title after the first photo selection. In the expanded editor, outline each crop image so dark and light photos remain distinct from the canvas. Place Change photo and Done editing below the previews. Group camera, library and replacement undo under Change photo. Tap either preview to enlarge it. Keep rotation and reset in More photo tools. Collapse the editor to the preview and Edit photo when someone focuses the title or a question, opens the deadline picker or chooses a template. Preserve edits and Undo when reopening. Open drawing and text in a dedicated view with the photo, active tools and a pinned Done button above the keyboard. Done commits tool edits. Cancel and Android Back discard the active tool session. Keep Undo off the image. Keep the focused caption or round title visible above the keyboard. Align question inputs with their labels. Put move and remove actions on the trailing handle. Give empty extra rows a direct remove button and confirm removal. Use the quieter New round banner for the preview title. Label the transition Review friends when friends are selected. Show the thumbnail and round title in Send to, return directly to the draft on Back from a new round and put the unique friend count on the final send button. Mark friends included through a selected group once the audience is verified. After a confirmed send, return to My rounds with a View round action. Keep the receipt available for recovered sends. Let the footer scroll when keyboard or viewport size would hide the picker. Render the detail JPEG on the phone and send the crop with the reservation. The [worker generates the thumbnail](../media.md#photo-uploads-and-storage). [Composer](screen-gallery.html#draft) · [Photo editor](../../apps/mobile/src/features/rounds/round-photo-editor.tsx)
- **Voting deadline.** Wrap the four shortcuts to pairs when needed. Timer adds time to the duration. Offer Keep 1 hour when the default is unchanged. Date and time sets a deadline from now. Keep confirmation visible above the iOS wheels. [Deadline controls](../../apps/mobile/src/features/rounds/round-deadline-field.tsx)
- **Vote and results.** Keep the stars under each question. Replace Unanswered beside the question with the selected score, including zero. For a single question show Submit rating below the picker and enable it only after selection. Use a wide photo for up to three questions when screen height and text size permit. Use a thumbnail for review and longer ballots. For multiple questions show progress above Review ratings and apply the primary fill when complete. Keep the host disclosure beside submission. Give the privacy explanation a full row below the saved status and participation. Place the result thumbnail beside the title unless the text needs more room or the host has the all-votes-in sticker. Lead results with participation and the overall average when allowed. Use score colour on the overall numeral. [Ballot and result](screen-gallery.html#result)
- **Templates and people.** Use the same section heading style across My templates, Discover and Favourites. Keep the Templates banner below the full tab row. Give personal cards 40 dp thumbnails and a single options menu beside the artwork. Omit the preview chevron when the menu is present. In the directory, use 32 dp thumbnails for plain rows and the shared heading and section type sizes for the first two highlights. Keep 48 dp action targets and let the cards grow for longer text. Show Unrated until a listing receives a rating. Keep Report in the expanded listing. Show questions and Use in a round before the personal rating. Offer Show all after three questions in long inline previews. Keep Use in a round visible in the full preview when space permits. Keep tabs reachable while scrolling and restore each tab’s filters and position. Pair Discover loading placeholders with a single spoken status. Offer Resume draft in My templates after an interruption. Keep the editor save action pinned when it fits. Ask before discarding changed templates. Offer phone and account destinations under Save a copy. Apply draft filter changes only on Apply filters. Open More by this creator in Discover without carrying over the current filters. Describe the selected save location and identify public saves. Use space for group cards and hairlines between plain friend or member rows. Keep the member count with Save group. [Templates](screen-gallery.html#templates) · [People](screen-gallery.html#groups)

### Haptic feedback

Align switches on the trailing edge. Place Try just before each pattern switch and keep them independently tappable. Give intensity choices room to stack, and preserve the saved choices visibly when the main switch is off. [Native settings](../../apps/mobile/app/settings/haptics.tsx) · [Device rehearsal](../runbooks/android-push-release-check.md#haptic-feedback-on-a-phone)

## Checking the layout

Review populated screens and their immediate transitions in both appearances. Check the narrow layout at 320 dp with a wrapped title and an open keyboard. Check alignment, line ownership and access to primary actions after scrolling. Exercise native Back and permission sheets on Android on any supported host or in the iOS Simulator on Mac. Keep the workstation backend unchanged. Run dedicated accessibility checks such as 160% text, touch-target measurement, TalkBack or VoiceOver only when requested. Refresh the linked previews from the local HTML after visual changes. [Native review procedure](../runbooks/android-push-release-check.md#device-rehearsal)

### Checking edge states across the app

Check empty, singleton, multi-section, loading, filtered, failed and recovered lists. Open and dismiss a dialog, repeat a long form with the keyboard open, and verify a linked destination after sign-in. [Screen journeys](screen-gallery.html) · [Route map and open gaps](../adr/done/mobile-rehearsal-evidence.md#mobile-route-and-recovery-audit)

### Verify feedback on a release candidate

Inject an initial read failure, a later-page failure and a lost acknowledgement in a disposable environment. Verify that Retry remains reachable, the original action is recoverable and a screen reader announces each update once. Record the device, build and result in the release evidence. [Candidate checklist](../../TODO.md#private-beta-follow-ups)
