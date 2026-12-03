# Mobile redesign reference

[Open the interactive gallery](screen-gallery.html) · [Try the photo editor](photo-framing.html) · [Edit the icon family](icon-taxonomy.md) · [Open the implementation ADR and checklist](../adr/done/0009-mobile-redesign-and-photo-framing.md#implementation-checklist)

Open the HTML files directly in a browser. The entire interactive reference travels with this folder, including styles, scripts, illustrations and the sample photo. It needs no install, build, login, network or API. Each gallery phone is an independent synthetic scenario. Pick a starting screen to reset it, or select the same screen twice in **Mixed** appearance to compare light and dark.

The November 26 review adds visible sample times in [Notifications](screen-gallery.html#bell) and the existing native **Share invite link** action in [Add friends](screen-gallery.html#friends). The gallery explains where the system share sheet opens. The native inbox uses local time for today’s items and a local date for earlier ones. Notification settings explains the beta’s phone-alert setting alongside its disabled switch. [Current behavior and decisions](../../UI_RESEARCH.md#notifications-feedback-friends-and-the-launcher) · [Compare launcher colors and themed treatment](app-icon-review.png)

| Start here | What to exercise | Implementation item |
| --- | --- | --- |
| [Home and the bell](screen-gallery.html#home) · [Saved ballot](screen-gallery.html#result) | Find the specific invite, choose zero, review, submit and distinguish the average from participation. | D02 |
| [Frame the microphone photo](photo-framing.html) · [Framing preview](photo-framing.png) | Drag the photo in its wide frame, choose another shape, position the square thumbnail, save, then cancel a second edit. The focused canvas also accepts arrow keys. The preview renders the selected pixels locally. Native file encoding, lifecycle and upload are D03–D05. | D03–D05 |
| [Composer](screen-gallery.html#draft) · [Interrupted send](screen-gallery.html#pendingSend) | Import questions, choose overlapping recipients and confirm the status of a pending send. The demo starts mid-draft. New production drafts start empty. | D04 |
| [Friends and groups](screen-gallery.html#groups) · [Return from a link](screen-gallery.html#landing) | Respond to a request, edit membership, then follow an invite through sign-in to the right destination. The sample verification code is **246810**. | D06 |
| [Profile](screen-gallery.html#profile) · [New template](screen-gallery.html#newTemplate) | Find a past vote, save prompts with an explicit audience and reuse them. | D07 |
| [Settings and privacy](screen-gallery.html#settings) | Review device settings, individual preferences, blocked accounts and the exit from account deletion. | D08 |

## Banners and alignment

- **Section headings.** Use `Header` with a `banner` section key. Set `mainBanner` on the destination’s main screen. Child screens use its quieter detail tint. Keep the title at the leading edge and the editable SVG at the trailing edge, centered vertically. Allow the title to wrap and drop decorative art when space is tight. Back and toolbar actions sit outside the artwork. [Banner components](../../apps/mobile/src/components/gallery-art.tsx) · [Theme colours](../../apps/mobile/src/theme.ts)
- **Template layout.** Use a large pink poster, a shorter lavender banner, and a slim accented row for the first three items. In **My templates**, apply the layout to personal templates and **Starter templates** separately. Keep personal templates first and put the featured starter first by stable ID. In **Favourites**, use the same layout in the current sort order. Keep later rows compact. Text search and bulk selection use regular rows.
- **Template stickers.** Use the same sticker in library rows, discovery results, and previews. Built-in artwork follows the starter ID. A custom template’s first tag supplies the illustration or topic seal. Untagged copies can inherit starter artwork, and other untagged sets use the question-card sticker. [Template artwork](../../apps/mobile/src/components/template-art.tsx)
- **Discover rankings.** Use one **From the directory** heading and the same podium and compact rows for every sort, title or author search, and tag filter. Show the first three results with ordinals and measured use counts, including zero. The ordinals describe the current result order. Use compact rows with question and use counts for later results. **Favourites → Most used** uses medal artwork for measured ranks. Use server order across pages. [Directory](../../apps/mobile/src/components/template-discovery.tsx) · [Podium](../../apps/mobile/src/components/listing-podium.tsx)
- **Horizontal alignment.** Let `Screen` own the 16 dp side gutter. Align banner edges with full-width fields and buttons. Apply `listRowInsets` once inside list rows so labels and trailing controls line up across siblings. Let the text column flex and wrap while switches and chevrons keep their space.
- Use the shared `OptionsButton` for menus. When a trailing control changes with row state, give both states the same space so titles and artwork stay aligned. A destination row can keep its smaller navigation chevron when that is its only control. [Shared controls](../../apps/mobile/src/components/ui.tsx)
- **Vertical alignment.** Center trailing controls against the whole label-and-detail block. Use minimum heights so wrapped rows can grow. Give each gap one owner and keep touch targets at least 48 dp. Check a two-line title in light and dark at standard and 160% text size. [Spacing and footer rules](#implementing-vertical-spacing)

### Control colours

Use the destination’s banner fill on primary actions and active selections. Main screens use the main fill and detail screens use the detail fill. Home uses its gold brand surface. Screens without a destination accent use the shared blue primary action.

| Control | Appearance on accented screens |
| --- | --- |
| Primary button, selected segment, selected chip, or active filter button | Use the accent fill with dark ink and a thin ink edge in both appearances. Inactive choices and filter buttons use neutral surfaces. |
| Checkbox or radio row | Apply the accent behind the checked indicator. Keep the rest of the row neutral. |
| Switch | Use the accent track and dark thumb when on. Use a neutral track when off. Preserve the visible state during a save. A disabled switch uses neutral colours and retains its saved thumb position. |
| Disabled selection | Keep the current segment, radio, or checkbox state visible in neutral colours. |
| Secondary or text action | Use theme ink on a neutral or transparent surface. **Try** and **Use a template** are examples. |
| Destructive action, rating, or template cover | Use the danger palette for destructive actions, gold for rating stars, and the template’s own artwork palette for covers. |

Set the same section key as `accent` on `Screen` or `ScrollScreen` and as `banner` on `Header`. Pair `mainAccent` with `mainBanner` on a main screen. Children and dialogs inherit the accent. Use the shared `Button`, `Segments`, `ToggleRow`, and `ChoiceRow` where they fit. Custom selection controls use `useSelectionColors`. Match the route’s palette when updating the gallery. [Shared controls](../../apps/mobile/src/components/ui.tsx) · [Choice rows](../../apps/mobile/src/components/action-row.tsx) · [Banner palette](../../apps/mobile/src/theme.ts) · [Gallery palette](screen-gallery.js)

| Screen | What to check |
| --- | --- |
| Home → My rounds | Change the sort or date filter. The selected chips and **Apply filters** use gold. The toolbar filter button uses gold after applying changes and returns to neutral when defaults are restored. |
| Friends | **Add friends** and the selected **Your friends** or **Requests** segment use rose. |
| Haptic feedback | Change the selected intensity, then turn off **In-app haptics**. The saved intensity and pattern switch positions remain visible in neutral colours while disabled. |
| Notification settings | Check the mint detail fill when a switch is on and the neutral track when it is off. |
| Templates | The selected library tab and active **Filter and sort** button use the main sky fill. Selected tags, sort options, and save choices follow their screen’s main or detail fill. |
| Groups and Send to | Toggle one group member and one round recipient. Their checked indicators use lavender and coral detail fills. |

Run these checks in light and dark appearance, including inherited colours in sheets and dialogs. Confirm that selection has a visible cue such as an outline, check mark, or thumb position and that the screen reader announces selected, checked, and disabled states. [Control layout and selection tests](../../apps/mobile/test/responsive-layout.test.mjs) · [Switch tests](../../apps/mobile/test/toggle-row.test.mjs) · [Tag tests](../../apps/mobile/test/template-tags.test.mjs)

### Haptic feedback

The Settings entry and its lavender detail banner share a vibrating-phone icon. Leave 24 dp between settings groups and 8 dp between a heading and its controls. At large text sizes, stack the intensity choices when they no longer fit side by side. Give each pattern switch and its **Try** button a separate 48 dp touch target, with room above and below wrapped labels. [Settings screen](../../apps/mobile/app/settings/haptics.tsx)

**Try** previews a pattern even when that category is off. Turning off **In-app haptics** silences previews and all four in-app events. The default intensity is Medium. On the host’s results screen, the **All votes in** sticker remains visible when participation is complete. Reopening completed results leaves the sticker still and quiet. [Haptic preferences](../../apps/mobile/src/haptics.ts) · [Round completion](../../apps/mobile/src/round-celebration.ts)

On 2 December 2026, the Android emulator showed aligned podium cards at the 16 dp gutter, independently tappable haptic controls, and a coral results banner above the photo. The narrow dark-mode check used 160% text. Changing emulator resolution, theme and font scale together briefly clipped labels until relaunch. Changing font scale alone laid them out correctly. iOS layout and vibration strength on hardware still need verification. [Android captures](android-beta-spacing.webp) · [Phone rehearsal](../runbooks/extended-device-rehearsal.md#haptic-feedback-on-a-phone)

### Independent toggle rows

- Use `ToggleRow` as one accessible switch and one tap handler. Its outlined track and thumb display the controlled value in both appearances. Keep the row mounted while saving so tapping the label or thumb produces one change. [Shared control](../../apps/mobile/src/components/ui.tsx)
- Key each row by preference ID. Track the pending value, busy state and error per ID. Merge only the acknowledged key into the latest state. An uncertain write calls for a read before retrying. [Notification preference handling](../../apps/mobile/app/notifications.tsx)
- To isolate renders, memoize the preference row and pass its ID, scalar values and a stable change handler. Bind the ID inside the row. Passing the entire settings object or a fresh callback from the parent’s loop defeats memoization. Profile one tap through save completion. Unchanged siblings should skip rendering. Also test two rapid changes with replies arriving in reverse order. [Interaction tests](../../apps/mobile/test/toggle-row.test.mjs) · [Save-order tests](../../apps/mobile/test/notification-preferences.test.mjs)

## Error feedback across mobile

Use the shared feedback components on every screen. Float action failures and recoverable loading errors at the top, within the safe area and below the screen toolbar. Keep the content and its controls in place. [Shared UI components](../../apps/mobile/src/components/ui.tsx)

Use a gold warning badge across error treatments. Floating warnings use a pale gold surface, field corrections use theme ink and a gold input outline, and screen recovery uses a neutral outlined card with the same badge and rounded corners. Reserve the danger palette for destructive controls. [Feedback styles](../../apps/mobile/src/components/feedback.tsx)

| Scope | Component | Recovery |
| --- | --- | --- |
| An upload, action, refresh, or later page fails | Floating `Notice` | Show the error and its retry or recovery together. Keep the bubble visible while it carries a recovery action. Brief messages dismiss themselves when the original control is available for retry. |
| A confirmation | Floating `Notice` | Show a brief mint bubble for completed actions. |
| An input needs correction | `FieldError` beside the input | Name the correction and keep valid entries in place. |
| A screen whose initial data is unavailable | `ErrorState` | Give the user a retry or a way back. Show empty-state copy after a successful load. |
| A decision that must interrupt the flow | `Dialog` or `AppDialog` | Name the decision and show the available choices. |

Show progress while an action is pending. On a lost response, check the saved result before offering another write. If the operation uses a saved idempotency key and retry is the recovery path, keep the same key and payload. The mobile API error formatter supplies user-facing copy and a support reference when available. Shared feedback announces changes to screen readers. Floating notices follow the system’s motion preference and Android’s accessibility timeout. [Mobile API error formatter](../../apps/mobile/src/api-errors.ts) · [Feedback bubbles](../../apps/mobile/src/components/feedback.tsx)

### Shared button, icon, and step layouts

| Pattern | Where to use it |
| --- | --- |
| `Button` and `ButtonRow` | Use for labeled actions on screens and in dialogs. Shared buttons scale their icon and padding with text size, keep a 48 dp minimum touch target, and center wrapped labels. Inline and floating feedback actions use the same button implementation. `ButtonRow` stacks when its measured width and the current text size require it. [Controls](../../apps/mobile/src/components/ui.tsx) · [Button styles](../../apps/mobile/src/components/button.tsx) |
| `IconLabel` | Use for a leading glyph that belongs to a label, status, or message. It aligns the glyph to the first line and gives wrapped text a consistent inset. Settings and Profile actions, template tags, notice types, and step markers use this component. Use `ActionRow`, `ChoiceRow` or `ToggleRow` for the whole interactive row so navigation, selection and switch behavior stay consistent. Photos, avatars and icon-only controls use their own alignment and sizes. [Icon and text](../../apps/mobile/src/components/icon-label.tsx) · [Shared rows](../../apps/mobile/src/components/action-row.tsx) |
| `StepList` | Use on a screen with a meaningful sequence. The component presents completed, current, and waiting steps visually and to screen readers. **Change email** shows both addresses’ verification steps. **Sending round** shows **Prepare photo** followed by **Upload and send round**, with measured progress when available. The round photo preview carries a filling ring while the send runs. Use the shared busy button for short actions such as saving a draft or verifying a code. [Step list](../../apps/mobile/src/components/step-list.tsx) · [Photo progress](../../apps/mobile/src/components/photo-progress-bar.tsx) |

Pass state, labels, icons and callbacks from routes. Put reusable insets, gaps, wrapping and alignment in the owning component's named styles. Calculate only values that depend on runtime inputs such as font scale or the active palette inside the component. Reuse an existing variant when it fits. Add a shared variant when several screens need the same treatment.

### Verify feedback on a release candidate

1. **Notification settings.** Tap the switch and its label. Reject a save and check that the prior value stays visible with a bubble above the settings. Drop a save response and check that **Check saved settings** reads the result and leaves one change on the server.
2. **Lists.** Fail the initial load, then retry. With visible results, fail refresh and confirm that the bubble leaves the list usable. Fail a later page and confirm that retry continues from that page without duplicate rows.
3. **Account and round actions.** Fail a photo upload and check that **Retry upload** floats above the composer while the form keeps its position. Reject a field and verify that the answer stays in place. Drop a response after a friend request or round is committed and confirm the original result. Revoke access to a private item and verify that its content clears. Use a disposable local environment for injected failures.
4. **Accessibility.** Repeat a field error and a banner with large text, light and dark appearance, TalkBack and VoiceOver. Verify each message is announced once and its action is reachable.

The 1 December implementation passed `node --test --test-concurrency=4 apps/mobile/test/*.test.mjs`, mobile TypeScript and targeted lint checks. An isolated Android emulator build accepted direct taps on all three notification switches and their labels. The signed update and the two-platform accessibility run remain release checks. [Directory recovery tests](../../apps/mobile/test/directory-feedback.test.mjs) · [Notification recovery tests](../../apps/mobile/test/notification-preferences.test.mjs)

## Review error recovery

| Start here | What to try | What to look for |
| --- | --- | --- |
| [Verification code](screen-gallery.html#verifyCode) | Enter **000000** and choose **Verify email**. Correct it to **246810**. | The message appears under the code and focus returns there. Editing clears that message. Verification opens profile setup. |
| [Change email](screen-gallery.html#changeEmail) | Try the existing address, then a new one. Enter **246810** for the current address, then the new address. Try a wrong code on either step. | The checklist marks the current address complete and shows it below the step while the new address is active. A rejected code keeps focus on its field and leaves the same step active. Completing both steps returns to Settings with **Email changed**. |
| Notifications in the test app | Interrupt the connection and choose **Load earlier notifications**. Reconnect and select **Try again**. | Today’s invitations stay usable. The error and retry appear as a top bubble. Recovery adds earlier items once. |
| [Unconfirmed send](screen-gallery.html#pendingSend) | Choose **Check delivery**, then **Go to My rounds**. | The sample confirms the original round. The list contains one copy. |
| [Unavailable invitation](screen-gallery.html#unavailable) | Read the message, then choose **Go to Home**. | The landing screen reveals no private photo, title or sender and has a visible way out. |
| [New template](screen-gallery.html#newTemplate) | Empty the name and a question, choose **Save template**, then fill each field. | Each message names its correction. Focus lands on the first invalid field. The other questions and the sharing choice stay in place. |

Use the appearance controls to repeat a case in dark mode. The [ADR message catalogue](../adr/done/0009-mobile-redesign-and-photo-framing.md#beta-message-copy) also covers connectivity, permissions, storage, photo checks, voting, settings and account recovery.

## Vertical layout in the round flow

The draft preview groups actions with the content they edit. **Edit round details** follows the photo and closing time. **Edit questions** sits with the question heading. In the editor, **Use a template** precedes the question list and **Add a question** follows it. **Choose friends** opens the picker. The footer has a short privacy and selection status. During an unconfirmed send, **View audience** opens the locked selection and **Check delivery** reconciles the original attempt.

The shared question editor gives the header 16 dp of space before the first question or the add controls. Hold the arrows beside a text box to drag the question, or tap them to move it up or down. Edit directly in the text box. Clearing a question that had text prompts for removal. **Keep editing** returns focus to the empty box so you can write a replacement. [Question editor](../../apps/mobile/src/components/question-editor.tsx)

**Voting closes** offers a **Timer** and **Date and time**. The timer starts at publication. Presets populate editable days, hours and minutes. For an exact deadline, use the date and time controls or the 5, 10 and 15 minute shortcuts. Recheck that an exact deadline is still in the future at send and publication. [Draft mock](screen-gallery.html#draft) · [Closing controls](../../apps/mobile/src/components/round-deadline-field.tsx)

In the native photo editor, keep **Text**, **Emoji**, and **Layers** below the photo. Reopen a selected text layer to change its wording, and use **Style** for appearance. Resizing is quiet. Save framing and overlay edits to the local draft. The standalone framing study covers crop and thumbnail behavior. [Native photo editor](../../apps/mobile/src/components/photo-framing-editor.tsx)

**Send to** keeps the selection status, field error, and primary action together. It pins the footer when there’s room and lets it scroll with the picker in a short viewport. The count is the server-confirmed number of distinct friends. Show remaining capacity when five or fewer slots are available. The results toolbar holds Back and round actions. The compact coral results banner sits 8 dp below it, with 16 dp before the photo card. The three-vote privacy explanation sits under **Participation**.

### Feedback in the core flows

| Flow | Expected behavior |
| --- | --- |
| Empty Home | Explain a round with an example such as “How’s this outfit?” **To vote** offers **Add friends**. **My rounds** lets someone start a draft before they have recipients. |
| Required input | Let **Choose friends**, **Send round**, and submit actions explain missing input. Put the message beside the photo, title, question, recipient selection, verification code, required report details, or rating. Keep valid entries in place. Zero is a valid round rating. |
| Friend lookup and requests | Search partial display names and usernames as the person types. Show the display name and @username together. After acceptance, use a short confirmation such as “Added Jeta to your friends” and show the friend in the list. |
| Photo progress | Show local photo processing during draft edits. Start the staged upload after **Send round**. On the send screen, use a filling ring over the photo and place **Prepare photo** and **Upload and send round** below it. Show measured progress when available and keep retry or delivery recovery near the steps. [Photo progress](../../apps/mobile/src/components/photo-progress-bar.tsx) |
| Notifications | Describe the Home bell as the place for friend requests, acceptances, and round updates. **Notification settings** explains the phone’s alert status and whether the build can send phone alerts. |

### Implementing vertical spacing

- Use the screen's 16 dp horizontal gutter for headings, fields and full-width actions. Add row padding once when text sits inside a list or card. Align the heading, first field and section divider to the same edge.
- Keep 4 dp between a field and its hint or error, 8 dp between a label and its control, 16 dp between fields, and 24 dp between major content groups. Let one component own each gap. Keep related help copy inside its group.
- Use `FormSection` for titled form groups. Allow 24 dp before a group divider and 16 dp from the divider to the new heading or content. Use hairline rules between repeated rows, omitting the final row rule when a section divider follows. Use `FormField`, `SectionHeading`, `ButtonRow` and `ActionFooter` for recurring layouts. [Mobile theme](../../apps/mobile/src/theme.ts) · [Shared UI](../../apps/mobile/src/components/ui.tsx)
- In the template editor, show **Name**, **Questions**, **Save location**, and **Description and tags** in that order. Keep the edition note with **Save location** and use the Templates accent and shared button variants for editor and management actions. Keep the primary **Save template** in the footer.
- Give a listed template its own heart control on collapsed Discover and Favourites cards, including podium cards. The owner can also reach the heart from the template preview and options in **My templates**. Opening the preview and toggling the heart are separate actions.
- In Discover, center the preview chevron vertically at the far right, aligned with the artwork. Put the heart in the top-right corner of a podium card and beside the chevron on compact rows. Give short podium cards enough height to keep the chevron below the heart’s touch target. Show the average out of five and rating count below the template metadata on every card. Put **Your rating** directly below the questions and before the actions in the expanded preview and shared template. Show how to save before the stars become available. Use a success banner after the server confirms the rating or removal. From a saved copy in **My templates**, link to **Rate original template** while the original is listed. [Discover mock](screen-gallery.html#discover)
- Place one primary action at each step. Put edit actions beside the section they change. Keep validation recovery beside the selection or field it affects.
- Use **ErrorState** for screen-level recovery. Its action aligns with the leading edge inside the recovery card. **Notice** centers its compact recovery action within the message. **Button** centers every line of a wrapped label. Back, row actions, and section edits use their own layout beside the content they control.
- Use the measured width of the control and the system text size to decide when button pairs, segmented controls, and heading actions should stack. Check controls inside cards and sheets as well as full-width screens. Align persistent tab icons to the same top edge so a wrapped label keeps its neighbors in place.
- Let long list headers, search inputs, and related messages scroll when the keyboard reduces the available height. Keep a single retry state during a failed request. Show a no-match state after a successful search and put **Clear search** beside it.
- For a fixed footer inside **KeyboardLayout**, use **ActionFooter** with `pinned` for space below the action. Let **Screen** apply the system safe area once. Use **ActionFooter** on its own for actions that scroll with the content.
- Update a screen’s own route parameters through its mounted navigator. On Android a display configuration change can remount the root navigator while a screen still handles a tap.

### Checking the layout

For a UI change, open the populated route and its matching [gallery mock](screen-gallery.html) in light and dark. Compare the screen gutter, section dividers, spacing below controls, button variants and placement of row actions. Follow the adjacent screens and dialogs to make sure their controls and spacing still match. Update the mock in the same change when the intended design changes. Record the platform and any checks left open.

For templates, start in [Template options](screen-gallery.html#templateOptions), toggle the heart, and open [Edit template](screen-gallery.html#editTemplate). Check the dividers and the Save template footer after scrolling. In [Discover](screen-gallery.html#discover), switch sorts and apply a tag. Check the same podium, compact rows, filter button, and measured-use labels. Favourite a collapsed card and check it in Favourites. Save another author’s listed template, rate it below the questions, and reopen it from **Rate original template**. Confirm that rating changes update the count and that submission and removal each show a confirmation.

1. Start the local stack with `./scripts/dev up` and seed synthetic rounds with `node scripts/test-local-auth.mjs --seed-social-review`. Use the printed accounts and local Mailpit. The iPhone and Android sections below list the build and install commands.
2. Open a populated draft preview. Check that edits sit with their content, the question order is preserved, and **Choose friends** opens **Send to**. Select a group and an overlapping friend. Confirm that the count reflects distinct recipients. Tap **Send round** with no selection to check the inline error. Leave the search keyboard open and make sure you can reach the error and action by scrolling when the screen is short.
3. Open voter results below the three-vote threshold and after voting ends. Check the privacy explanation under **Participation**, the voter’s own ratings including a zero, and the action at the bottom. Check host results with an average and voter results at the threshold to confirm the privacy explanation clears when averages are available.
4. Repeat with long titles and questions, standard and 160% text size, and light and dark appearance. Capture the populated screen and the keyboard-open picker. Record the platform and build used.
5. On a disposable device, sign in with a synthetic account, disconnect its local identity endpoint, and cold-launch the app. Check **Try again** and **Sign out** share the same horizontal center. Reconnect and verify **Try again** opens Home. With the session active, interrupt a local directory request and verify its inline **Retry** stays centered inside the notice. Repeat the alignment checks at 160% text size.

### Checking edge states across the app

Use a narrow portrait viewport and repeat at standard and 160% text size in light and dark. Open the keyboard in each searchable list and at the bottom of longer forms. Check that the user can scroll to the related action and error, and that changing text size or dismissing the keyboard keeps entered values and selections.

| Screens | Edge states to exercise |
| --- | --- |
| Sign in, verification, profile setup, and edit profile | Cold saved-session failure, invalid code, long status text, and field-level errors after submit. Check that retry and companion actions share a center. |
| Home, Notifications, and Your activity | First load, empty account, no matching search, offline retry, stale rows, and failed load more. Check that a failure has one explanation and recovery action. Change Android display and text size while Home is open, then select **My rounds** and open filters. Reach both **Reset** and **Apply filters**. |
| Friends, Groups, and Blocked accounts | Try a partial name, a long display name and handle, and an unmatched search. Check that the name stays beside its handle and that acceptance, cancellation, save, and unblock actions stay reachable. Reconnect after a directory retry to verify the list returns. |
| Templates and shared links | Check empty search, library selection, and unavailable or offline previews. Verify that selection errors stay with **Delete selected** and that a public template retry is full width. |
| Round composer, recipient picker, framing, voting, and results | Check a missing photo, title, question, or recipient, a failed audience check, and a long selection or question list. On a short keyboard-open screen, scroll the recipient list until **Send round** and its feedback are visible together. Confirm that upload labels and saved results still explain what happened. |
| Settings and dialogs | Check long messages, a report with missing input, and account confirmation. Verify that dismiss and confirmation controls stay reachable with large text and that an inline retry aligns to its notice. |
| Change email and round sending | Verify the current email, then check that it is marked complete while the new email is current. Enter an invalid code and confirm the current step stays selected. Check round sending at preparation, 0% and partway through upload, and confirmation. With narrow or large text, verify the markers align with the first line and the waiting state remains distinct. |

### Verification on 1 December 2026

The source review covered account and profile, Home and activity, Friends and Groups, templates and shared links, round creation and voting, and settings and dialogs. The Android emulator walkthrough used signed-in local fixtures at standard and 160% text size, including a 320 dp wide viewport and both appearances.

| Check | Result |
| --- | --- |
| Android layout and recovery | Filter actions aligned side by side at standard text size and shared one center when stacked. Blocked-account search cleared with the keyboard open. On the short **Send to** screen, scrolling kept **Send round** and its validation reachable above the keyboard. Home tabs responded after changing display size, text size, and appearance. |
| Android saved session and directory failures | **Try again** and **Sign out** shared a center during a failed session restore. Reconnecting and tapping **Try again** reopened Home. In Friends, a centered inline **Retry** reloaded the directory after reconnecting. |
| Android screen coverage | The walkthrough also opened the activity feeds, Friends, Groups, Templates, a shared template, profile and account settings. It reached saved voter ratings at 160%. At standard text size in dark appearance, the vote threshold explanation appeared under **Participation**. |
| Automated checks | `pnpm --filter @howuliking/mobile typecheck`, `node --test apps/mobile/test/*.test.mjs`, and Android and iOS bundle exports passed. The partial people-search integration test passed against disposable PostgreSQL. |

The Android follow-up used the current API with disposable PostgreSQL migrated through V51. **Add friends** matched “sey Bri” to Casey Bright at standard text size and matched “set_ar” inside the same account’s username at 160% and 320 dp wide. Both results showed the display name and @username together with the keyboard open. At 160% the request action sat below the name and handle. An unmatched query replaced the result with **No matching accounts** and **Clear search** restored the input prompt.

Native iPhone layout verification remains under **M6** in the release tracker. [Release tracker](../../TODO.md)

## Android review follow-up

The [photo and artwork captures](android-photo-selection-vectors.webp) show the borderless Back chevron, the rounded framing viewport and selected thumbnail, and the template illustrations rendered from editable SVGs. [Artwork inventory](icon-taxonomy.md#editing-and-delivery)

The November 26 [native presentation captures](android-presentation-review.webp) show interrupted sends, keyboard-open Friends errors and the restored earlier inbox page. The [Pixel Home captures](android-pinned-launcher.webp) show the same pinned app with themed icons off and on. [Build and verification details](../adr/done/mobile-rehearsal-evidence.md#android-presentation-review--november-26-2026)

The [whole-flow Android review](../../ARCHITECTURE_REVIEW.md#android-whole-flow-follow-up) records current implementation and verification. The captures below identify the builds used for visual comparison.

The [light and dark ballot](android-star-ballot.webp) shows three filled stars on the first question and unanswered rows underneath. A signed-in voter saved 3, 0 and 5. The host opened **View ballots → Sam** and returned with Android Back through the roster to results.

The dark tag picker shows the directory categories and their editable glyphs. In Edit profile, the host dragged the picture, checked the circular preview and saved the new avatar. The Android walkthrough also covered the diagnostics switches and focus on the first invalid name or new email address. [Tag picker, avatar and saved ballot](android-tags-avatar-ballot.webp) · [Editable icon sources](icon-taxonomy.md)

On the APK used for that capture, the host dragged the separate feed thumbnail and sent **Friday soundcheck** to one friend. The receipt confirmed one invitation, and **Go to My rounds** showed the new round with **0 of 1 voted**. An unavailable shared template offered **Go to Templates**. The local release APK has SHA-256 prefix `24939bfecf1e39fa`. The full project check passed, including 81 mobile tests. [Framing, receipt and link recovery](android-framing-delivery-recovery.webp)

## iPhone gallery comparison

The earlier iPhone comparison used the iPhone 17 Pro simulator on this Mac. Its 402-point viewport, iOS system font, light and dark appearances, native keyboard and reproducible touch input make it practical to compare the shipping React Native screens with the editable gallery. These captures use the local release-mode app on iOS 26.5 at default text size. In each comparison the gallery is above the matching native screen. Both are shown at 402 points with the system bars excluded. Names, list order, invitation deadlines and available account actions come from the signed-in fixture.

| Journey | What to compare |
| --- | --- |
| [Friends, Groups and Add friends](iphone-social-comparison.webp) | Open Friends in light appearance, Groups in dark, then look up the seeded account. Compare the star and dice banners, 48-point actions, segments, avatars and the result action. |
| [Home and Profile](iphone-home-profile-comparison.webp) | Compare the full-width invite photo, host, question count, closing time, upper-right bell and tab bar. On Profile, compare the yellow identity poster, shortcuts and account rows. |
| [Notifications and voting](iphone-round-comparison.webp) | Follow the upper-right bell into the dark inbox. In the light ballot, choose zero, complete the other questions, review and return to edit the scores. |
| [Templates and New template](iphone-template-comparison.webp) | Open the library, start a template and try an empty save. Enter a name and a prompt, then choose **Add a question**. The next numbered field receives keyboard focus. The gallery uses sample template names. The installed app shows the titles stored in the library. |
| [Single-finger photo alignment](iphone-photo-drag.webp) | In **New round → Adjust framing**, drag the microphone up in its wide frame. Switch to **Feed thumbnail** and drag left. Compare the pairs before and after dragging. Applying the edit and reopening it reproduced the same square pixels. |

The final installed JavaScript bundle has SHA-256 prefix `3165a0339336`. The social, template and framing captures were taken on bundle `6a1068bc3576`. The last change adjusted the short activity list toolbar and spacing. The round comparison uses the final bundle.

To repeat this review, run `./scripts/dev up`, then `node scripts/test-local-auth.mjs --seed-social-review`. Install the local build with `./scripts/dev ios:release <booted-simulator-udid>` and sign in as the printed voter using local Mailpit. The gallery can be opened directly from this folder. The [ADR checklist](../adr/done/0009-mobile-redesign-and-photo-framing.md#implementation-checklist) tracks the remaining states, accessibility and release checks.

## Android gallery comparison

[Approved Friends and Groups layout](friends-and-groups.png) · [Installed Android screens](android-friends-and-groups.webp) · [Opposite appearances](android-friends-and-groups-alternate.webp) · [Interactive Friends and Groups journey](screen-gallery.html#friends)

The three Android captures use a signed-in local account, four actual friends, two saved groups and an exact-username search. Compare the rose star banner, segmented control and row spacing on Friends, the lavender dice banner and member cards in dark mode, and the hierarchy of lookup, result and request on Add friends. Groups follow the API’s alphabetical ordering. These historical captures include top-bar search and sharing. Uploaded avatars appear in place of initials when available.

| Signed-in Android journey | What the review showed |
| --- | --- |
| Home → Profile → Friends → Add friends | Search returns Casey, sending moves the request into **Requests → Sent**, and group editing saves the real member list. [Social screens](android-friends-and-groups.webp) |
| Profile → Templates → Karaoke → Use 3 questions | The yellow identity card leads to the illustrated library. The preview displays the three stored questions in order and the action imports them into New round. [Light appearance](android-home-profile-templates.webp) · [Dark appearance](android-home-profile-templates-dark.webp) |
| New round → Frame your photo → Send to → My rounds | The host applied Wide, positioned the thumbnail at 80%, cancelled a later edit and force-stopped the app. After relaunch both settings survived. The group and an individual member produced two invitations, three questions and a published round. [Installed editor, audience and confirmation](android-frame-and-send.webp) |
| Signed-out round invitation → Continue with email | The landing showed the invitation heading and sign-in action. The signed-in voter returned to the intended ballot. |
| Template form and account settings | An empty save focuses the name and shows a correction for each missing field. After adding a name and a question, the user saved the template on the phone. In dark mode, account preferences and **Keep account** were reachable from Settings. [Errors and account screens](android-forms-and-privacy.webp) |
| Home → ballot, saved result and bell | Zero is a selected answer. The other questions remain unanswered. The saved result shows **1 of 1** and the voter's own **0 / 5**. The group average stays private below three votes. The top-right bell opens Notifications. [Ballot, receipt and inbox](android-ballot-receipt-inbox.webp) |

For the microphone fixture, the approved JPEGs from local S3Mock measured **1200 × 666** and **160 × 160**. The thumbnail measured 33.1 dB PSNR against the expected off-center square and 15.1 dB against a centered square. This comparison uses the actual downloaded files and a separate crop of the source. The receipt shows the API-confirmed headcount. The preview count alone cannot tell the host who ultimately received the round.

Use `./scripts/dev up` and `node scripts/test-local-auth.mjs --seed-social-review` to create the local review accounts, groups, invitations and lookup target. Build and install using `./scripts/dev android:apk` and `./scripts/dev android:install`. Sign in with the printed voter at local Mailpit, then open **Profile → Friends** or **Profile → Groups**. The captures use a 374 dp-wide Pixel 10 Pro XL Android 16 emulator at the default font scale. The final release-mode APK has SHA-256 prefix `7281095bdc06ba96`. Android was the only device target for this pass. The mobile TypeScript check and all 70 mobile tests passed.

## First Android voter build

The November 25 voter build runs on the Pixel 10 Pro XL emulator with Android 16. The screenshots use synthetic accounts authenticated through local Kratos and Mailpit. The release-mode APK has SHA-256 prefix `5e92fe66711dbe28`. Captures use the default text size. Both host metrics were also reachable at 1.6× font scale.

| Try this on the installed app | Observed on Android |
| --- | --- |
| Open **Home → To vote**. Find the host, photo and **Vote now**. Tap the top-right bell to open the same invitation through Notifications. | The photo keeps its frame in light and dark, and the invite identifies the host. The featured photo in the small review fixture transferred 217,094 bytes. The ballot preview used the 7,452-byte thumbnail. Long-feed measurements are still due. [Home and ballot](android-voter-slice.webp) |
| Choose **0** for Song choice, leave the next rating empty, then finish with **5** and **4**. Review, edit, submit, and reopen the ballot under **Profile → Your activity**. | An unanswered question keeps Review disabled. The zero survives editing and appears in the saved ballot. With one ballot, the host sees **3.0 / 5** and **1 of 1**. The voter sees their scores and the three-vote threshold. [Voter and host results](android-round-results.webp) |
| Interrupt an inbox read or a ballot submission. Follow a private round link as an unrelated signed-in account. | A failed older page leaves the current invitation usable and offers retry at the bottom. **Check submission** reads the server. A ballot that never arrived can be explicitly resubmitted after relaunch. A committed ballot whose reply was lost opens the saved result. The outsider sees **Round unavailable** and a way Home. [Recovery screens](android-voter-recovery.webp) |
| Open a private history link while signed out, sign in and choose **Done**. | The app returns to **Your activity** after email verification and **Done** takes the voter to Profile. |

To repeat the signed-in walkthrough, start `./scripts/dev up`, seed the synthetic accounts with `node scripts/test-local-auth.mjs --seed-review`, then build and install with `./scripts/dev android:apk` and `./scripts/dev android:install` on a running emulator. The failure rehearsal used a temporary loopback proxy to split authorized inbox rows into two pages, fail requests before receipt and replace a successful ballot response with a gateway timeout. The real local API handled authorization and the vote. The mobile typecheck and all 66 mobile tests passed, including the 11 focused feed, return-path and round-access tests. [Previous Android build](android-voter-baseline.webp) · [Remaining D01 and D02 checks](../adr/done/0009-mobile-redesign-and-photo-framing.md#implementation-checklist)

## Source and evidence

- **Main design.** Edit the six journeys, sample states and interactions in [screen-gallery.js](screen-gallery.js). The gallery uses [shared components](social-study.js), [shared styles](social-study.css) and [gallery styles](screen-gallery.css). Directory and result previews are [Friends and groups](friends-and-groups.png) and [Rounds](screen-gallery.png).
- **Photo framing.** The [editor](photo-framing.html), [styles](photo-framing.css) and [interaction code](photo-framing.js) define the additional framing proposal. The same source rectangles paint both previews. The bundled [microphone photo](assets/karaoke.webp) is a WebP derivative of the repository’s synthetic store artwork. The [editable stickers and poster texture](icon-taxonomy.md#editing-and-delivery) are bundled as SVG in the gallery stylesheet. The editor rounds the visible photo edges while preserving the rectangular crop that gets saved.
- **Earlier decisions.** Keep the [Profile comparison](social-flow-study.html) and [original invitation and ballot study](beta-ui-study.html) for the design choices they record. The [native baseline](native-round-review.webp) shows the Expo app on iPhone and Android. Compare future native candidates with the matching gallery scenario.
- **Evidence from November 25.** A standalone copy opened in headless Chrome via local files. All 38 gallery starting states rendered at 320 CSS pixels in both appearances. The two older studies loaded their bundled artwork. The original framing prototype exercised all four shapes, crop containment, pointer gestures, square placement, save/cancel/reset and narrow layout. This verifies the prototype. Signed-in device evidence and candidate qualification have their own checkboxes in the ADR.

The error walkthrough was also exercised in headless Chrome at 320 CSS pixels in both appearances. The check covered code correction, profile and template field focus, page retry without losing existing rows, recovery of one sent round, and the exit from an unavailable invitation. Error text measured **6.96:1** contrast on the light surface and **9.95:1** on the dark surface. Native screen-reader and signed-in recovery checks remain open under D09.

## Updating the reference

Keep these filenames and the gallery’s screen IDs stable so existing research, TODOs and agent handoffs open the same layouts. Change the editable prototype first when an interaction changes. Check the relevant route at narrow width and in dark appearance, then update its preview if the visible design changed. Record the design decision and implementation evidence under the same ADR item. Keep real account data and unpublished private media out of examples.
