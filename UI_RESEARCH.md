# Mobile UI research for how u liking?

- **BeReal** puts camera capture first and asks users to choose their audience before posting. The round composer uses the same sequence. Pick a photo, choose questions, then preview the round and see the unique recipient count before sending. [BeReal audience](https://help.bereal.com/hc/en-us/articles/10444893090205-Audience), [Time to BeReal](https://help.bereal.com/hc/en-us/articles/7350386715165--Time-to-BeReal)
- **Locket** keeps photo sharing centered on a small circle of friends and lets a tap on its widget open the camera. The round composer stays one tap away from the bottom bar on Home and Profile. [Locket on the App Store](https://apps.apple.com/us/app/locket-widget/id1600525061)
- **Snapchat** lets authors choose viewers for a Private Story and makes its limited audience visible with a lock. For rating rounds, the recipient preview and private link permissions keep the audience explicit. [Snapchat Private Stories](https://help.snapchat.com/hc/en-us/articles/7012308988820-How-do-Private-Stories-on-Snapchat-work)
- **Apple and Android** describe bottom navigation as a way to move between primary destinations. Material Design gives the main action its own prominent button. Home and Profile are the two destinations, and the centered **New round** button opens the existing composer. [Apple tab bars](https://developer.apple.com/design/human-interface-guidelines/tab-bars?changes=_5), [Android navigation patterns](https://developer.android.com/design/ui/mobile/guides/layout-and-content/layout-and-nav-patterns), [Material floating action buttons](https://m2.material.io/design/components/buttons-floating-action-button.html/)
- **Baymard’s mobile list research** found that an applied filter summary helped people understand their results without reopening the controls. Home shows the current view as its heading and puts applied round criteria below it. A labeled slider icon opens one sheet for the feed view, date, sort, and hidden rounds. People can apply their changes together or dismiss the sheet to keep their current view. [Baymard applied filters research](https://baymard.com/research-articles/how-to-design-applied-filters)
- **Apple and Android accessibility guidance** recommends comfortably sized tap targets. The filter trigger, sheet choices, and bottom navigation controls have a minimum height of 48 logical units and expose their labels and selection states to assistive technology. VoiceOver and larger text still need a dedicated pass in both appearances. [Apple interface design tips](https://developer.apple.com/design/tips/), [Android minimum touch targets](https://developer.android.com/develop/ui/compose/accessibility/api-defaults#minimum-touch-target-sizes)

Home combines voting and activity. It opens on **Active voting**, with pending round invites first and open rounds you host below. **My rounds** includes closed rounds and retains sorting and visibility controls. **To do** includes friend requests and pending invites, and **History** includes completed activity and updates. Hosted cards keep the title, average, and participation beneath the photo. The feed and filters use the shared light and dark palette in [theme.ts](apps/mobile/src/theme.ts).

## Second review of ratings, discovery and accessible feedback

The comparisons draw on first-party product documentation. The last column applies those patterns to how u liking?.

| Experience | Documented pattern | Implication for how u liking? |
| --- | --- | --- |
| **Apple Photos** | Photos supports one-to-five-star ratings, shows them on the photo grid, lets people change or remove a rating, and can filter by rating. [Apple Support: rate photos](https://support.apple.com/en-euro/guide/iphone/c64zplz6wcgr/ios) | Show filled, partial and empty stars next to the numeric average on the results detail. **P0** |
| **Google Maps** | Place screens show the average rating and its distribution. The contribution flow starts with five empty stars and shows the sharing scope beside the submitted rating. [Google Maps Help](https://support.google.com/maps/answer/6230175?co=GENIE.Platform%3DAndroid) | Keep the response count next to the average. Keep “The host can see your name and scores” visible during review. **P1** |
| **YouTube** | People can undo a like or dislike by tapping the selected icon again. [YouTube Help](https://support.google.com/youtube/answer/6083270?co=GENIE.Platform%3DAndroid&hl=en) | Give each question a clear selected or unanswered state. The review step gives voters a chance to edit all answers before submitting. **P0** |
| **BeReal** | The audience is selected as part of sharing, and the product makes the time-sensitive capture flow prominent. [BeReal audience](https://help.bereal.com/hc/en-us/articles/10444893090205-Audience), [Time to BeReal](https://help.bereal.com/hc/en-us/articles/7350386715165--Time-to-BeReal) | Keep recipient selection and the unique-recipient count visible in the final round preview. A fast **New round** action belongs in the bottom center, while audience confirmation belongs immediately before submit. **P1** |
| **Locket** | Locket centers sharing on a small circle of friends and makes camera capture reachable from its widget. [Locket on the App Store](https://apps.apple.com/us/app/locket-widget/id1600525061) | Keep the composer one tap from Home. **P1** |
| **Snapchat Private Stories** | Authors choose viewers for a private story, and Snapchat communicates the limited audience with a lock. [Snapchat Private Stories](https://help.snapchat.com/hc/en-us/articles/7012308988820-How-do-Private-Stories-on-Snapchat-work) | Show audience scope, recipient count, and the privacy state on the preview and round detail. This is especially important when a private link opens a neutral landing page. **P1** |
| **Signal** | Group links live under group settings, and admins can require approval in the link flow. [Signal Support](https://support.signal.org/hc/en-us/articles/360051086971-Group-Link-or-QR-code) | Explain who can open a round link beside **Share invite link** and give the denied screen a clear route back to Home. **P1** |
| **Apple Reminders** | Smart Lists put recurring views such as Today, Scheduled and Completed within reach and support custom filters. [Apple Support](https://support.apple.com/en-gb/guide/iphone/iphe882772ed/27/ios/27) | Use the current view's name at the top of Home and make the pending-vote count visible when it helps users decide where to go. **P1** |
| **iPhone Photos filtering** | Photos offers a sort and filter control, supports multiple filters and has a single action to clear them. [Apple Support: sort and filter photos](https://support.apple.com/en-ie/guide/iphone/iph2e66e2f2c/ios) | Keep one filter sheet with Apply and Reset, and show active criteria below the feed heading. **P1** |
| **Apple feedback guidance** | Show routine status near the affected content and reserve alerts for important, actionable interruptions. [Apple HIG: feedback](https://developer.apple.com/design/human-interface-guidelines/feedback) | Give voters a visible and spoken confirmation after submission. Put retry feedback beside the submit control. **P0** |

### Voting and results

The current ballot is star-based. Each question has a 0–5 choice, the user can review the selections, and submission is a separate final action in [round-ratings.tsx](apps/mobile/src/components/round-ratings.tsx). Zero is a valid rating and must remain distinct from unanswered. That two-step interaction is a good fit for a multi-question round: it gives users a chance to catch an accidental tap before sending.

The results detail now shows the overall and per-question averages as numbers and stars, including fractional fills. Assistive technology receives one score label per average. The ballot gives each option a rating and question label and exposes the selected radio state.

### Store accessibility and debug-tag review

Apple’s accessibility nutrition labels cover VoiceOver, Voice Control, Larger Text, Dark Interface, Differentiate Without Color Alone, Sufficient Contrast, Reduced Motion, and other capabilities. Support depends on whether users can complete the app’s common tasks. [Accessibility nutrition labels](https://developer.apple.com/help/app-store-connect/manage-app-accessibility/overview-of-accessibility-nutrition-labels/)

The [release checklist](apps/mobile/store/README.md#accessibility-verification) covers the complete core path in light/dark appearance and with VoiceOver and TalkBack: open Home, change the active filter, create a round, choose recipients, select every score including zero, review, submit, and inspect the average. Also test larger text through the largest supported size and check that labels do not truncate or overlap. Apple’s evaluation guidance calls for testing all text sizes and supporting at least 200% or the maximum available size. [Larger Text evaluation criteria](https://developer.apple.com/help/app-store-connect/manage-app-accessibility/larger-text-evaluation-criteria), [VoiceOver HIG](https://developer.apple.com/design/human-interface-guidelines/voiceover)

The [test ID catalog](apps/mobile/src/test-ids.ts) covers the primary sign-in, navigation, filter, creation, ballot and average controls. Add stable IDs for specific filter choices, recipient selection and error states as automated coverage grows.

### Prioritized gaps

- **P0 · Accessible ballot** Verify focus order and announcements with VoiceOver and TalkBack for unanswered, selected, zero and submitted scores.
- **P0 · Submission feedback** Announce success after every submission and surface retry feedback next to the submit control.
- **P1 · Filter discovery** The sheet already has a Reset action and applied criteria appear under My rounds. Test whether users notice the active view and understand how many results match.
- **P1 · Creation and privacy** Keep New round in the bottom center and show who can see the round on its detail screen.
- **P1 · Mobile resilience** Test larger text, dark mode, reduced motion and 44–48 logical-unit hit regions on every primary control. [Apple interface design tips](https://developer.apple.com/design/tips/), [Android minimum touch targets](https://developer.android.com/develop/ui/compose/accessibility/api-defaults#minimum-touch-target-sizes)
- **P2 · Store prompt timing** If a store rating prompt is added, show it after meaningful engagement such as a completed round. [Apple HIG: ratings and reviews](https://developer.apple.com/design/human-interface-guidelines/ratings-and-reviews)

### Screen review

| Screens | Follow-up |
| --- | --- |
| Sign-in, verification and profile setup | Exercise a delayed or expired code, resend, invalid username and recovery after backgrounding. Check focus after inline errors and while the keyboard is open. |
| Home, Activity and filters | Test that pending votes and friend requests are discoverable from the default Active voting view. Check opening, cancelling and applying the filter sheet with a screen reader. |
| New round, question editor and recipient picker | Test camera denial, a restored draft, reordering via buttons, and overlapping friend and group recipients. Put upload retry feedback beside Send. |
| Round details, ballot, results and incoming links | Make invite scope explicit beside Share invite link. Check zero, fractional averages and privacy states with assistive technology. The round photo has a label based on its title. An author-supplied description would let a voter understand meaningful visual details. |
| Friends, friend invitations and groups | Show routine success beside the changed item. The Friends screen currently interrupts a successful request with an alert. Check actionable error copy and focus when the group editor closes. |
| Templates and public template links | Prioritize Use on each card and keep edit, share, publish and delete in a secondary menu as screen width narrows. Check that the public link explains which details will be visible. |
| Profile, profile editing, settings and notifications | Group account, privacy and notification actions by purpose. Test the path from denied notification permission to phone settings and back. Exercise blocked accounts and account deletion with the release checklist. |
