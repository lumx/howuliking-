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

## Review error recovery

| Start here | What to try | What to look for |
| --- | --- | --- |
| [Verification code](screen-gallery.html#verifyCode) | Enter **000000** and choose **Verify email**. Correct it to **246810**. | The message appears under the code and focus returns there. Editing clears that message. Verification opens profile setup. |
| [Change email](screen-gallery.html#changeEmail) | Try the existing address, then a new one. Enter **246810** for the current address, then the new address. Try a wrong code on either step. | Only the current address shows **Verified** during the second step. A rejected code keeps focus on its field. Completing both steps returns to Settings with **Email changed**. |
| [Notifications](screen-gallery.html#bell) | Choose **Load earlier notifications**. This sample fails the first request. Select **Try again**. | Today’s invitations stay usable. The error and retry sit where the next page belongs. Recovery adds the earlier item once. |
| [Unconfirmed send](screen-gallery.html#pendingSend) | Choose **Check delivery**, then **Go to My rounds**. | The sample confirms the original round. The list contains one copy. |
| [Unavailable invitation](screen-gallery.html#unavailable) | Read the message, then choose **Go to Home**. | The landing screen reveals no private photo, title or sender and has a visible way out. |
| [New template](screen-gallery.html#newTemplate) | Empty the name and a question, choose **Save template**, then fill each field. | Each message names its correction. Focus lands on the first invalid field. The other questions and the sharing choice stay in place. |

Use the appearance controls to repeat a case in dark mode. The [ADR message catalogue](../adr/done/0009-mobile-redesign-and-photo-framing.md#beta-message-copy) also covers connectivity, permissions, storage, photo checks, voting, settings and account recovery.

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
