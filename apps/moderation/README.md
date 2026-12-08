# Moderator desktop

Run `python3 apps/moderation/review.py` with Python 3, Tk and Pillow. The default uses the invited beta’s HTTPS API and Kratos. Pass `--local` for the local Compose services.

## Private beta owner

The invited site accepts one explicitly allowlisted owner. An empty list keeps review access closed. Invite the owner's account and set its Kratos subject UUID in the private `secret/howuliking-beta/app-api` field `RATING_MODERATOR_IDS`. Use the current OpenBao KV version and preserve the other fields. After External Secrets reports a successful refresh, roll the API to pick up the new value. To revoke access, clear the field, sync and roll again. [Secret rotation](../../docs/runbooks/production-secrets.md#rotation-and-recovery)

Sign in with the owner account's email code. Private-beta review opens at `aal1`. Other signed-in users receive a denial. Sites using the standard moderator configuration require an authenticator code after email sign-in. Those reviewers can choose **Set up an authenticator**, enter the displayed key in their authenticator, confirm a code, then sign in again. The verified support account-deletion endpoint always requires MFA.

## Review

**Reports** contains unresolved user reports and cases the owner opened. **Model flags** lists current flagged rounds, public templates and profile photos. Select an item to read the report or the recorded checks beside the queue. **Open review case** opens the selected report or starts or resumes a case for the model evidence. A new content or evidence version can return to the queue after an earlier case was dismissed.

In a case, read the source, report reason, audience, and available automated checks alongside the content. The round audience counts recorded recipients. **View main photo** and **View submitted thumbnail** open audited previews. **Technical details** shows the stored observations, including any SingGuard verdict score. The score is informational. **Keep content** closes the case and keeps the item. The removal action names its effect and asks for confirmation. Removing a flagged profile photo detaches it from the profile. Suspending an account is a separate action on an account report. After an interrupted decision, reload the queue to check its current state.

The desktop keeps the session and previews in memory. Sign out when finished.
