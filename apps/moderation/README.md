# Moderator desktop

Run `python3 apps/moderation/review.py` with Python 3, Tk and Pillow. The default uses the invited beta’s HTTPS API and Kratos. Pass `--local` for the local Compose services.

## Private beta owner

The invited site accepts one explicitly allowlisted owner. An empty list keeps review access closed. Invite the owner's account and set its Kratos subject UUID in the private `secret/howuliking-beta/app-api` field `RATING_MODERATOR_IDS`. Use the current OpenBao KV version and preserve the other fields. After External Secrets reports a successful refresh, roll the API to pick up the new value. To revoke access, clear the field, sync and roll again. [Secret rotation](../../docs/runbooks/production-secrets.md#rotation-and-recovery)

Sign in with the owner account's email code. Private-beta review opens at `aal1`. Other signed-in users receive a denial. Sites using the standard moderator configuration require an authenticator code after email sign-in. Those reviewers can choose **Set up an authenticator**, enter the displayed key in their authenticator, confirm a code, then sign in again. The verified support account-deletion endpoint always requires MFA.

## Review

**Reports** contains unresolved user reports and cases the owner opened. In the invited beta a single user report appears in the queue. Reports of threats or photos shared without permission appear first. Repeated reports about the same target share one case. Open it to read the individual reasons and resolve the submissions you reviewed together. Large cases show up to 100 submissions per batch, with urgent submissions included first. Unread reports and new arrivals stay in the queue for follow-up. **Model flags** lists current flagged rounds, public templates and profile photos. **Open review case** opens the selected report or starts or resumes a case for the model evidence. A new content or evidence version can return to the queue after an earlier case was dismissed.

Check the queue daily during the beta. The private Alertmanager inbox shows **BetaUrgentModerationReports** while an urgent report is open. The alert contains no report text, photos, or account details. [Private alert inbox](../../docs/runbooks/workstation-observability.md#private-alert-inbox)

In a case, read the source, report reason, audience, and available automated checks alongside the content. The round audience counts recorded recipients. **View main photo** and **View generated thumbnail** open audited previews. Older reports may show **View submitted thumbnail**. **Technical details** shows the stored observations, including any SingGuard verdict score for the main JPEG. The score is informational. **Keep content** closes the case and keeps the item. The removal action names its effect and asks for confirmation. Removing a flagged profile photo detaches it from the profile. Suspending an account is a separate action on an account report. After an interrupted decision, reload the queue to check its current state.

The desktop keeps the session and previews in memory. Sign out when finished.

## Text rules

The private-beta owner has a **Rules** tab when the site is in observation-only mode. The starting ruleset includes **Imported phrase rules**, which uses the site's configured wording and keeps its original substring matching. It also includes two English starter rules for targeted insults and direct threats in **Count matches** mode. Sites that already activated a revision can choose **Add starter rules** to copy missing starter rules into their draft. The insult phrases are a small sample of a community dataset. The direct threat phrases were written for the app. [Surge AI dataset](https://github.com/mod-tc/profanity/blob/main/profanity_en.csv) · [MIT license](https://github.com/mod-tc/profanity/blob/main/LICENSE)

New rules match whole normalized phrases within a title, question, or template description. Choose where each rule applies and whether to **Count matches**, **Send to review**, or turn it **Off**. One text observation can contain several matches. Any **Send to review** match flags the item.

Use **Test wording** to check one synthetic title or question. **Evaluate filters** compares the active and draft rules against 60 synthetic wording examples. The summary shows matches, examples that would enter review, missed reviews, and benign examples sent to review. A count-only match can still miss a review expected by the fixture. The examples include appearance rankings, compliments, and direct, indirect, or quoted threats. Keep the separate challenge fixtures for release checks. Evaluation stays out of the review queue and match counts. [Desktop evaluation examples](../../backend/src/main/resources/moderation/filter-evaluation.json) · [Held-out challenge examples](../../scripts/fixtures/moderation-text-challenge.json)

Edits, including **Remove from draft**, take effect when you choose **Activate draft**. Activation clears the publication rules cache and notifies the other API replicas. A replica that misses the notification checks PostgreSQL on its next publication after the refresh interval, five seconds by default. Keep up to 32 rules with at most 256 phrases across the ruleset. If another session changes the rules, refresh the active revision before applying your draft. **Load previous as draft** opens the preceding rules. Activate that draft to restore those rules for future submissions. Existing observations and open review cases keep their original evidence.

Match counts show current recorded round and public-template observations from the last seven days. Edits replace the observation for an item. The case view shows which rules matched and which revision produced the finding. Keep using the separate reporting flow for issues that require context, such as a photo shared without permission.
