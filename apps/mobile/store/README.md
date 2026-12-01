# how u liking? store materials

The Local Android 17 build passed the 160% dark and standard-size light heading checks. TalkBack initial focus was observed on the emulator. Spoken traversal, participant use and the exact Play build still require qualification. [Handset ledger](../../../docs/runbooks/extended-device-rehearsal.md#fedora-continuation--30-november-2026)

## English listing

**App name**

how u liking?

**Apple subtitle**

Rate things with friends

**Google Play short description**

Rate food, games, and other things you try with friends in private rounds.

**Description**

How was the homemade pizza? Would you play that game again? Turn food, games, and things you try into private rating rounds with friends.

Take or choose a photo, add your own questions, and invite friends to score each one from zero to five stars. See who voted and how the round scored. Save a set of questions as a template so you can run another round in a few taps.

Round photos and ballots stay with the host and invited participants. Public template links share the template title and questions. You can report a round, account, or public template and block accounts from the app.

**Apple keywords**

party,game,friends,karaoke,score,photos,rounds,group,questions

**Suggested categories**

Entertainment on Apple and Google Play.

## Links and art

Use the production HTTPS origin with `/support` as the support URL, `/privacy` as the privacy policy URL, and `/delete-account` as the Google Play account deletion URL. The in-app terms are served from `/terms`. The release candidate adds the public homepage at `/` and named reporting standards at `/child-safety`. The homepage uses the app display name **how u liking?** as its public operator label. Set `RATING_OPERATOR_NAME` to use a different display name. Support and deletion use the configured support mailbox. Verify both new paths at the public origin after deploying the candidate.

- [App icon](../assets/app-icon.png) · [Play icon](artwork/google-play-icon.png) · [Play feature graphic](artwork/google-play-feature.png). Re-export listing graphics from the [launcher SVG](../assets/vectors/app-mark.svg) and [banner SVG](../assets/vectors/google-play-feature.svg) using the [artwork commands](../../../docs/design/icon-taxonomy.md#editing-and-delivery).
- iPhone screenshots from the local build at 1206 × 2622 px. [Home](artwork/screenshots/iphone/iphone-01-home.png) · [Host results](artwork/screenshots/iphone/iphone-02-results.png) · [New round](artwork/screenshots/iphone/iphone-03-create.png) · [Apple screenshot sizes](https://developer.apple.com/help/app-store-connect/reference/app-information/screenshot-specifications/).
- Android screenshots from the local build at 1344 × 2992 px. [Activity](artwork/screenshots/android/android-01-activity.png) · [Ballot](artwork/screenshots/android/android-02-vote.png) · [Saved ratings](artwork/screenshots/android/android-03-results.png) · [Google Play listing artwork](https://support.google.com/googleplay/android-developer/answer/9866151).

The standard launcher and Play listing use **#FFE600**. Android’s adaptive and monochrome foregrounds share the vector master and platform-safe inset. Regenerate and compare all four exports when the master changes. [Source and export commands](../../../docs/design/icon-taxonomy.md#launcher-mark)

The screenshots use synthetic accounts and a [karaoke photo](artwork/review-karaoke.jpg) made with the built-in image generation tool.

Refresh the Home, ballot and results screenshots from the current build before uploading the listing. Include the centered New round action and an average with a partial star.

> Photorealistic editorial lifestyle photo for a synthetic private karaoke round in a mobile app. A single handheld karaoke microphone resting on the corner of a wooden stage stool in a small warm karaoke room, with softly defocused amber and magenta stage lights in the background. Candid phone-camera feel, recognizable silhouette, clean detail, warm and playful. Landscape 3:2 composition with the microphone centered so it survives a center crop. No people, text, brand marks, or watermark.

## Privacy declarations

Reconcile this inventory against the actual production build, service agreements, support practices and SDK configuration before certifying either form.

| Data | Apple App Privacy | Google Play Data safety | Purposes and visibility |
| --- | --- | --- | --- |
| Email, display name, username, account identifier | Email Address, Name, User ID | Email address, Name, User IDs | Core account management and app functionality. Display name and username support friend lookup. |
| Round photos and optional profile avatars | Photos or Videos | Photos | Round images are shared with invited accounts. Optional profile pictures are shared with accepted friends. The app prepares both on the device before upload. Hosted image screening sends the prepared images to the configured moderation provider. |
| Round titles, questions, ballots, templates, and report text | Other User Content; Customer Support for support requests | Other user-generated content | App functionality, safety and moderation. Scores and participation are visible according to the round's access rules. Public template links show the title and questions. |
| Friend graph, group names and membership, rounds joined, preferences, and terms acceptance | Other User Content or Product Interaction, as applicable | App interactions or Other actions, as applicable | App functionality and account management. The app stores in-app friendships and groups. |
| FCM installation identifier and push token when push is configured | Device ID | Device or other IDs | App functionality. The backend uses the registered token to deliver opted-in notifications. Check SDK-level collection for the enabled Firebase build. |

Treat data associated with the account as linked. Review service-provider and user-directed disclosure exceptions against actual contracts and data flows when deciding what counts as shared on Play. Photo screening, push, email, hosting and storage providers may process data. The app uses neither advertising SDKs nor cross-app tracking. Use the public deletion URL and verify transport encryption against the hosted build before marking either claim in Play.

[Apple App Privacy](https://developer.apple.com/app-store/app-privacy-details/) · [Google Play Data safety](https://support.google.com/googleplay/android-developer/answer/10787469) · [Firebase disclosure guidance](https://firebase.google.com/docs/ios/app-store-data-collection).

## Age and content questionnaire

Declare user-generated content, accepted friends, invited photo rounds, numerical ballots, and user-published templates accessible through links. Describe these features in the direct-communication and social-media questions as defined by each form. The app has no free-form direct or group chat, public photo feed, ads, purchases, or wagering. Starter prompts cover things and experiences. The terms prohibit rating people’s appearance and abusive content. The app provides reporting, blocking, and a support contact. Record the console-generated ratings for the intended territories once the forms are completed.

[Apple age rating definitions](https://developer.apple.com/help/app-store-connect/reference/app-information/age-ratings-values-and-definitions/) · [Apple review guidelines](https://developer.apple.com/app-store/review/guidelines/) · [Google Play UGC rules](https://support.google.com/googleplay/android-developer/answer/18265346).

## Accessibility verification

Run the following checks on the intended release build. Record the build, device, OS, settings and outcome for each check before selecting Apple Accessibility Nutrition Labels or signing off on the Play release.

| Check | Common tasks and expected behavior |
| --- | --- |
| iOS VoiceOver and Android TalkBack | Sign in by email, create a round, open an invitation from Home, select a rating including zero, review and submit, read an available average, and find privacy and reporting controls. Check focus order, selected rating announcements, one announcement per score, and focus when filters or dialogs open and close. |
| Larger Text | Use at least 200% scaling or the device maximum where applicable. Complete the same tasks with readable labels, scrollable content and reachable actions, including the rating picker and its submit control. |
| Dark appearance and contrast | Check both appearances, including focus, selected and empty stars, text, filter controls and disabled actions. Confirm rating state is conveyed through shape and text as well as color. |
| Reduced Motion and alternative input | Run the main flows with Reduce Motion and check navigation with the platform's switch controls. Keep essential actions available without motion or gestures. |
| Google Play | Review local Accessibility Scanner results and the Play pre-launch accessibility report for labeling, touch targets, contrast and implementation. Repeat any affected flows manually with TalkBack. |

[Apple Accessibility Nutrition Labels](https://developer.apple.com/help/app-store-connect/manage-app-accessibility/overview-of-accessibility-nutrition-labels/) · [Apple Larger Text criteria](https://developer.apple.com/help/app-store-connect/manage-app-accessibility/larger-text-evaluation-criteria/) · [Android accessibility testing](https://developer.android.com/guide/topics/ui/accessibility/testing) · [Google Play pre-launch report](https://support.google.com/googleplay/android-developer/answer/9844487).

## UI automation

Use the [test ID catalog](../src/test-ids.ts) to select controls independently of their visible or spoken labels. For example, `round-ballot-question-1-score-0` identifies the zero option for the first question. IDs use the one-based position displayed in the ballot and omit account, round and response content.

## Reviewer notes

> This app lets invited friends rate things and experiences in private rounds. Use the voter account to open **Last song of the night** in **Home → To vote**. Rate each question, then tap **Review ratings** and **Submit ratings**. Use the host account to open **Karaoke playlist** in **Home → My rounds** and see the averages as numbers and stars. Use the outsider account to open the same private round link and see the unavailable screen. To report the round, open **Round options**. To report or block a friend, open the options beside their name in **Friends**. Account deletion is under **Profile → Settings and privacy → Delete account**. Use the separate deletion test account for that check.

For local review, `node scripts/test-local-auth.mjs --seed-review` prepares the accounts and rounds. Use fresh Mailpit codes. For store review, prepare synthetic accounts with reusable access as required by the stores, verify the sign-in procedure from a clean install, and provide the credentials privately in the review forms. Google expects reusable access when the normal sign-in flow uses one-time codes. The production reviewer access mechanism still needs to be provisioned and tested. [Apple review access](https://developer.apple.com/help/app-review/before-submitting-for-review/complete-review/) · [Google review access](https://support.google.com/googleplay/android-developer/answer/15748846).

Use the required Firebase client file and production APNs configuration for the iOS beta. Verify push opt-in, delivery and the tap destination on a signed iPhone. [Mobile push release procedure](../../../docs/runbooks/android-push-release-check.md#private-beta-release) Verify the designated responder and backup can review, dismiss and act on a reported item using the internal desktop app before public release. [Moderator desktop](../../moderation/README.md)

The local artifacts use the loopback API and auth service. The store builds require the production profile, real HTTPS domains, distribution signing, and the matching associated-domain files. Verify the signed iPhone build in TestFlight and the signed AAB in Play testing. If the Play account falls under the new personal-account testing requirement, complete its closed test before requesting production access.

[Apple SDK requirements](https://developer.apple.com/news/upcoming-requirements/) · [Android target API](https://developer.android.com/google/play/requirements/target-sdk) · [Android 16 KB compatibility](https://developer.android.com/guide/practices/page-sizes) · [Google Play personal-account testing](https://support.google.com/googleplay/android-developer/answer/14151465).
