# Mobile redesign reference

[Open the interactive gallery](screen-gallery.html) · [Try the photo editor](photo-framing.html) · [Open the implementation ADR and checklist](../adr/0009-mobile-redesign-and-photo-framing.md#implementation-checklist)

Open the HTML files directly in a browser. The entire interactive reference travels with this folder, including styles, scripts, illustrations and the sample photo. It needs no install, build, login, network or API. Each gallery phone is an independent synthetic scenario. Pick a starting screen to reset it, or select the same screen twice in **Mixed** appearance to compare light and dark.

| Start here | What to exercise | Implementation item |
| --- | --- | --- |
| [Home and the bell](screen-gallery.html#home) · [Saved ballot](screen-gallery.html#result) | Find the specific invite, choose zero, review, submit and distinguish the average from participation. | D02 |
| [Frame the microphone photo](photo-framing.html) · [Framing preview](photo-framing.png) | Choose a shape, zoom or drag to position the photo, adjust the square feed thumbnail, save, then cancel a second edit. The preview renders the selected pixels locally. Native file encoding, lifecycle and upload are D03–D05. | D03–D05 |
| [Composer](screen-gallery.html#draft) · [Interrupted send](screen-gallery.html#pendingSend) | Import questions, choose overlapping recipients and confirm the status of a pending send. The demo starts mid-draft. New production drafts start empty. | D04 |
| [Friends and groups](screen-gallery.html#groups) · [Return from a link](screen-gallery.html#landing) | Respond to a request, edit membership, then follow an invite through sign-in to the right destination. The sample verification code is **246810**. | D06 |
| [Profile](screen-gallery.html#profile) · [New template](screen-gallery.html#newTemplate) | Find a past vote, save prompts with an explicit audience and reuse them. | D07 |
| [Settings and privacy](screen-gallery.html#settings) | Review device settings, individual preferences, blocked accounts and the exit from account deletion. | D08 |

## Review error recovery

| Start here | What to try | What to look for |
| --- | --- | --- |
| [Verification code](screen-gallery.html#verifyCode) | Enter **000000** and choose **Verify email**. Correct it to **246810**. | The message appears under the code and focus returns there. Editing clears that message. Verification opens profile setup. |
| [Notifications](screen-gallery.html#bell) | Choose **Load earlier notifications**. This sample fails the first request. Select **Try again**. | Today’s invitations stay usable. The error and retry sit where the next page belongs. Recovery adds the earlier item once. |
| [Unconfirmed send](screen-gallery.html#pendingSend) | Choose **Check delivery**, then **Go to My rounds**. | The sample confirms the original round. The list contains one copy. |
| [Unavailable invitation](screen-gallery.html#unavailable) | Read the message, then choose **Go to Home**. | The landing screen reveals no private photo, title or sender and has a visible way out. |
| [New template](screen-gallery.html#newTemplate) | Empty the name and a question, choose **Save template**, then fill each field. | Each message names its correction. Focus lands on the first invalid field. The other questions and the sharing choice stay in place. |

Use the appearance controls to repeat a case in dark mode. The [ADR message catalogue](../adr/0009-mobile-redesign-and-photo-framing.md#beta-message-copy) also covers connectivity, permissions, storage, photo checks, voting, settings and account recovery.

## Android implementation review

The November 25 voter build runs on the Pixel 10 Pro XL emulator with Android 16. The screenshots use synthetic accounts authenticated through local Kratos and Mailpit. The release-mode APK has SHA-256 prefix `5e92fe66711dbe28`. Captures use the default text size. Both host metrics were also reachable at 1.6× font scale.

| Try this on the installed app | Observed on Android |
| --- | --- |
| Open **Home → To vote**. Find the host, photo and **Vote now**. Tap the top-right bell to open the same invitation through Notifications. | The photo keeps its frame in light and dark, and the invite identifies the host. The featured photo in the small review fixture transferred 217,094 bytes. The ballot preview used the 7,452-byte thumbnail. Long-feed measurements are still due. [Home and ballot](android-voter-slice.webp) |
| Choose **0** for Song choice, leave the next rating empty, then finish with **5** and **4**. Review, edit, submit, and reopen the ballot under **Profile → Your activity**. | An unanswered question keeps Review disabled. The zero survives editing and appears in the saved ballot. With one ballot, the host sees **3.0 / 5** and **1 of 1**. The voter sees their scores and the three-vote threshold. [Voter and host results](android-round-results.webp) |
| Interrupt an inbox read or a ballot submission. Follow a private round link as an unrelated signed-in account. | A failed older page leaves the current invitation usable and offers retry at the bottom. **Check submission** reads the server. A ballot that never arrived can be explicitly resubmitted after relaunch. A committed ballot whose reply was lost opens the saved result. The outsider sees **Round unavailable** and a way Home. [Recovery screens](android-voter-recovery.webp) |
| Open a private history link while signed out, sign in and choose **Done**. | The app returns to **Your activity** after email verification and **Done** takes the voter to Profile. |

To repeat the signed-in walkthrough, start `./scripts/dev up`, seed the synthetic accounts with `node scripts/test-local-auth.mjs --seed-review`, then build and install with `./scripts/dev android:apk` and `./scripts/dev android:install` on a running emulator. The failure rehearsal used a temporary loopback proxy to split authorized inbox rows into two pages, fail requests before receipt and replace a successful ballot response with a gateway timeout. The real local API handled authorization and the vote. The mobile typecheck and all 66 mobile tests passed, including the 11 focused feed, return-path and round-access tests. [Previous Android build](android-voter-baseline.webp) · [Remaining D01 and D02 checks](../adr/0009-mobile-redesign-and-photo-framing.md#implementation-checklist)

## Source and evidence

- **Main design.** Edit the six journeys, sample states and interactions in [screen-gallery.js](screen-gallery.js). The gallery uses [shared components](social-study.js), [shared styles](social-study.css) and [gallery styles](screen-gallery.css). Directory and result previews are [Friends and groups](friends-and-groups.png) and [Rounds](screen-gallery.png).
- **Photo framing.** The [editor](photo-framing.html), [styles](photo-framing.css) and [interaction code](photo-framing.js) define the additional framing proposal. The same source rectangles paint both previews. The bundled [microphone photo](assets/karaoke.webp) is a WebP derivative of the repository’s synthetic store artwork. The [sticker sheet](social-stickers.webp) is also bundled.
- **Earlier decisions.** Keep the [Profile comparison](social-flow-study.html) and [original invitation and ballot study](beta-ui-study.html) for the design choices they record. The [native baseline](native-round-review.webp) shows the Expo app on iPhone and Android. Compare future native candidates with the matching gallery scenario.
- **Evidence from November 25.** A standalone copy opened in headless Chrome via local files. All 38 gallery starting states rendered at 320 CSS pixels in both appearances. The two older studies loaded their bundled artwork. The framing check exercised all four shapes, crop containment, pointer drag, simulated two-finger pinch, square placement, save/cancel/reset and narrow layout. This verifies the prototype. Signed-in device evidence and candidate qualification have their own checkboxes in the ADR.

The error walkthrough was also exercised in headless Chrome at 320 CSS pixels in both appearances. The check covered code correction, profile and template field focus, page retry without losing existing rows, recovery of one sent round, and the exit from an unavailable invitation. Error text measured **6.96:1** contrast on the light surface and **9.95:1** on the dark surface. Native screen-reader and signed-in recovery checks remain open under D09.

## Updating the reference

Keep these filenames and the gallery’s screen IDs stable so existing research, TODOs and agent handoffs open the same layouts. Change the editable prototype first when an interaction changes. Check the relevant route at narrow width and in dark appearance, then update its preview if the visible design changed. Record the design decision and implementation evidence under the same ADR item. Keep real account data and unpublished private media out of examples.
