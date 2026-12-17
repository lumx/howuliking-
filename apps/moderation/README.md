# Moderation console

For the invited beta, open [the moderation console](https://howuliking-moderation.zhaveli.com) and sign in through Cloudflare Access with the designated owner email and the one-time PIN it sends. The console includes reports, model flags, audited photo previews, and text rule evaluation. Its pages and forms use the private Spring review logic. The public mobile API accepts tester reports at `/v1/reports` and returns `404` for `/v1/moderation/*`.

## Public beta reviewers

Use one Cloudflare Access application for the entire reviewer hostname. Require [MFA in Access](https://developers.cloudflare.com/cloudflare-one/access-controls/access-settings/independent-mfa/) or the identity provider for every allowed reviewer. Exclude bypass and service-token policies. An email PIN alone is insufficient. Verify refusal without the second factor. The application validates the signed Access identity. The MFA requirement belongs to the upstream policy.

| Host | Routes and authentication |
| --- | --- |
| Reviewer | `/moderation-console`, `/moderation-console/gdpr` and their subpaths, plus `/v1/moderation/**` for staff actions. Use the same Access session for both dashboards and the administrative API. |
| App API | Ordinary application authentication. Includes `/v1/reports`, `/v1/me/moderation-decisions`, `/v1/me/data-export` and self-service deletion. Administrative routes return 404. |
| Identity | Kratos sign-in and the existing registration policy. No reviewer challenge. |

1. Keep registration closed during setup. Point the private Helm values and the [tunnel renderer](../../config/workstation/render-moderation-tunnel.py) at the same reviewer host, team and application audience. Use the dedicated TLS certificate and the existing connector restrictions. Keep the public API and identity hosts outside the Access application.
2. In the private API secret, set `RATING_MODERATOR_IDS` to comma-separated active account UUIDs and `RATING_MODERATION_WEB_REVIEWERS` to comma-separated `email=UUID` pairs. Each mapping must be unique and allowlisted. Each mapped reviewer can use both dashboards. The public profile ignores the invited owner's email setting. Missing, invalid or ambiguous mappings stop startup. Keep these values outside Git and logs.
3. Use two synthetic reviewers to check audit attribution during rehearsal. For same-origin JSON writes, GET `/moderation-console/csrf` and return the response's `X-XSRF-TOKEN` header with the secure CSRF cookie. Browser forms already include the token. Never copy assertions into a client or log.
4. Revoke a synthetic reviewer during rehearsal. Remove their Access permission, revoke their Access sessions and remove the private mapping and UUID on the next authorized secret refresh and API rollout. Verify the other reviewer still works. A suspended or deleted account must lose access even with an unexpired assertion.
5. Run the [anonymous route probes and staffed checks](../../docs/runbooks/releases.md#running-candidate-checks). Keep the browser sign-in, MFA, audit and revocation results in private release evidence.

## Cloudflare setup

These steps describe the invited single-owner profile. Public reviewers use the policy above.

1. In Cloudflare Zero Trust, create a self-hosted application for the entire moderation hostname before publishing DNS. Allow only the owner's email and set a short application session. The invited beta uses the email one-time PIN provider and a one-hour session. If the site enables Cloudflare independent MFA, configure it for the moderation app. The origin sends `Cache-Control: private, no-store` and any edge cache rule must honor that policy.
2. Set `production.moderationWeb.enabled`, `team`, and `audience` in the private Helm site values. Use the same team name and Access application AUD tag for the tunnel. Set `RATING_MODERATION_WEB_EMAIL` and `RATING_MODERATOR_IDS` in the private `app-api` bundle. The UUID must belong to the owner's active app account. Include the moderation hostname in the origin TLS certificate and confirm the synchronized secrets. An empty owner configuration denies access.
3. Check the existing release's backup and migration status. Render the intended API and origin changes with the site's effective values. Deploy the API, verify its readiness, and deploy the origin route. The public origin denies moderation API routes from that rollout onward. [Existing beta deployment checks](../../docs/runbooks/README.md#existing-persistent-k3d-beta)
4. Generate the moderation route with the command below. In the release bundle the renderer sits beside `tunnel.json` in the top-level directory. Add the generated hostname rule before the existing tunnel's `404` fallback and publish its DNS record through the tunnel. Retain the rule's verified origin TLS and `access.required` settings. [Cloudflare self-hosted applications](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/self-hosted-public-app/) · [Tunnel token validation](https://developers.cloudflare.com/tunnel/reference/origin-parameters/#access)

```sh
python3 config/workstation/render-moderation-tunnel.py --team "$ACCESS_TEAM" --audience "$ACCESS_AUDIENCE"
```

Verify that an unauthenticated browser sees the Cloudflare sign-in prompt and that a non-owner is denied. With a synthetic tester, file a report using the mobile app, sign in as the owner, open the case and resolve it. Check that the public API host returns `404` for `/v1/moderation/reports/page` and repeat the check on the moderation host after sign-in. Revoke access by removing the owner from the Cloudflare policy and revoking their Access sessions. Clear `RATING_MODERATION_WEB_EMAIL` or `RATING_MODERATOR_IDS`, sync and roll the API to withdraw application access. Before rolling back to an ingress revision that served moderation API routes publicly, clear the app's moderator allowlist and verify the corresponding secret sync.

## Private desktop client

Use `python3 apps/moderation/review.py --local` with Python 3, Tk and Pillow for the local Compose services. The desktop connects only to a loopback API. Its default uses beta Kratos and requires a separately authorized private connection on loopback.

## Private beta owner

The invited site accepts one explicitly allowlisted owner. An empty list keeps review access closed. Invite the owner's account and set its Kratos subject UUID in the private `secret/howuliking-beta/app-api` field `RATING_MODERATOR_IDS`. Use the current OpenBao KV version and preserve the other fields. After External Secrets reports a successful refresh, roll the API to pick up the new value. To revoke access, clear the field, sync and roll again. [Secret rotation](../../docs/runbooks/production-secrets.md#rotation-and-recovery)

The private reports desk requests the owner account's standard Kratos sign-in code. The browser GDPR console uses the Cloudflare Access session. Private-beta desktop review opens at `aal1`. Other signed-in users receive a denial. Sites using the standard desktop moderator configuration require an authenticator code after email sign-in. Those reviewers can choose **Set up an authenticator**, enter the displayed key in their authenticator, confirm a code, then sign in again. The private verified support account-deletion endpoint requires Kratos MFA.

## Review

The browser opens on **Review queue**. Use **User reports** or **Model flags** to filter by source. A single user report appears immediately. Threats and photos shared without permission appear first. Repeated user reports about one target share a case. Large cases show up to 100 submissions per batch. A decision closes the reviewed submissions, leaving unread reports and new arrivals for follow-up.

**Urgent** and **Follow-up** filter the grouped queue. In the case view, use the browser access keys Q for the queue and D for the decision panel. The newest desktop client and browser send the reviewed batch ID. If the material changes, another decision overlaps, or the hour expires, reopen the case. **Open next case after saving** keeps the queue filter.

Choose a rationale and optionally rate individual automated findings. **Follow up** keeps the case open with a private note. **Warn creator** delivers only the creator message under **Settings → Moderation decisions**. Keep identifying details out of both fields. For an account report with a photo, **Remove profile photo only** leaves the rest of the account active. Suspending an account deletes rounds, unpublishes public templates and removes push devices.

Use **History** to reopen a dismissal, withdraw a warning, lift an unappealed restriction or restore account access while the event is retained. Restoring access cannot recover deleted rounds, listings or devices. Corrections require a reason and keep the original event. Use **Quality** to check dismissal rates, disputes, missed findings and decided appeals by report category and finding. Check the sample size before changing a rule.

**Open review case** moves a new model finding into the open cases above it. A new content or evidence version can return after an earlier decision. The private desktop provides separate Reports and Model flags views.

Check the queue daily during the beta. The private Alertmanager inbox shows **BetaUrgentModerationReports** while an urgent report is open. The alert contains no report text, photos, or account details. [Private alert inbox](../../docs/runbooks/workstation-observability.md#private-alert-inbox)

In a case, read the source, report reason, audience, and available automated checks alongside the content. The round audience counts recorded recipients. **View main photo** and **View generated thumbnail** open audited previews. Older reports may show **View submitted thumbnail**. **Technical details** shows the stored observations, including any SingGuard verdict score for the main JPEG. The score is informational. **Keep content** closes the case and keeps the item. The removal action names its effect and asks for confirmation. If the server receives a removal without confirmation, it reopens the current case with the checkbox clear and shows the message beside it. Current clients apply an appealable restriction to a flagged profile photo. Suspending an account is a separate action on an account report. After an interrupted decision, reload the queue to check its current state.

In the browser console, **Verdict details** shows the recorded reasons for review alongside SingGuard's main-photo verdict. Expand **More details** for SingGuard's confidence in its verdict, individual check states, the text ruleset revision and matched rules. OpenModerate reports a separate cutoff for each scored category. Its **Flagged** badges identify the provider's recorded findings. The rule badges distinguish matches sent to review from count-only matches. **Full evidence JSON** holds the complete stored observation. The store beta blocks flagged uploads before publication. The flag queue can still contain earlier observations. The photo and thumbnail viewers include **Back to case** and use the case’s audited image previews.

The counter `rating_moderation_review_decisions_total` records committed reviewer actions by source, category and action. Compare `dismiss` and `remove` within each source and category to identify frequent dismissals. A case with several distinct findings contributes to each applicable category once. The measurement starts with this version. Assess missed findings on a separate labeled sample that includes unflagged content before changing admission criteria.

The desktop keeps the session and previews in memory. Sign out when finished.

The flag queue's `result` and the case view's `evidence` use the same OpenAPI `ModerationEvidence` shape. The API reads the stored observations directly into these generated models, including older evidence fields. [OpenAPI contract](../../backend/openapi/openapi.yaml)

## Beta settings

In store beta mode, open **Beta settings** in the private owner console. Observation-only sites omit this page. The defaults allow private self-ratings and apply the targeted insult filter in Discover. Choose **Block everywhere** to reject recognized self-rating requests in private rounds too. You can extend the insult filter to all online templates or to templates, rounds and text detected in photos. Discover always checks for targeted insults.

Under **Photo thresholds**, enter a whole percentage from 1 to 100 for any OpenModerate category. A score at or above the threshold blocks sharing even if the provider allows the image. Lower numbers block more. An empty field or an unavailable category score leaves that category to the provider. Provider flags always block. SingGuard reports confidence in its verdict and has no separate category threshold here. OCR and built-in safety checks remain active.

Use **Review changes** to compare the draft with live values. **Load defaults** and **Load previous revision** only fill the form. **Save beta settings** applies changes to future checks and keeps the current phrases. This shares revision history with **Text rules**, so the previous revision may have identical settings. Reload after a conflict. Replicas refresh after commit or when their rules cache expires. Existing posts stay unchanged.

## Text rules

By default, the store beta allows an adult host to ask invited friends to score their own appearance in a solo photo. Try “Rate my face” in **Test wording**. The round rule permits this text on a private round or its photo. Online templates and profile photos block that request. Explicit comparisons, requests to rate other people, direct threats and selected abuse or coercion phrases remain subject to built-in blocking. Ordinary profanity alone passes.

First-person wording cannot establish identity or consent. The filter recognizes some underage wording alongside a request. It cannot verify age or establish that a photo shows only the host. Review reports for context, including attempts to pass off someone else’s photo as a selfie. Check the urgent queue for child safety concerns.

Discover adds a targeted insult check when a template is listed or edited while listed. A failed listing leaves the previous visibility and content unchanged. Link-only templates are available to anyone signed in with the link.

Built-in safety checks appear in active and draft results and remain in effect when an editable rule is off. The browser’s template wording test shows the extra Discover restriction separately. The batch evaluation covers the common checks. These patterns are mostly English with limited additional phrases. They can flag quotations and miss implied abuse. Use reports to investigate context, including harassment and private photos shared without permission. **Child safety concern** reaches the urgent safety queue.

The private-beta owner can manage rules in both observation and store beta modes. The starting ruleset includes **Imported phrase rules**, which uses the site's configured wording and keeps its original substring matching. This rule starts off on fresh store sites unless the operator sets `RATING_SCREENED_TERMS`. Existing revisions keep their phrases and modes. It also includes two English starter rules for targeted insults and direct threats in **Count matches** mode. Sites that already activated a revision can choose **Add starter rules** to copy missing starter rules into their draft. The insult phrases are a small sample of a community dataset. The direct threat phrases were written for the app. [Surge AI dataset](https://github.com/mod-tc/profanity/blob/main/profanity_en.csv) · [MIT license](https://github.com/mod-tc/profanity/blob/main/LICENSE)

New rules match whole normalized phrases within a title, question, or template description. Set the **Draft mode** to **Off** to skip the filter, **Count matches** to record matches for measurement, or **Block before sharing** to reject matching submissions in the store beta. The desktop calls this **Flag**. Round rules cover recognized text on round and profile photos. Observation-only sites label this mode **Send to review** in the browser and send matches to **Model flags**. The browser card shows the live mode alongside a different draft mode until activation.

In the browser, expand a draft rule to edit it. Each collapsed card shows its action, where it applies, and the number of phrases and recorded matches. Expand **New rule** to add a filter. Use **Test draft** for checks and **Publish rules** to activate edits. The editor labels the imported rule's substring matching alongside its phrase list.

Use **Test wording** to check one synthetic title or question. **Evaluate filters** compares the active and draft rules against 64 synthetic wording examples. The summary shows matches, examples that would enter review, missed reviews, and benign examples sent to review. A count-only match can still miss a review expected by the fixture. The examples include appearance rankings, compliments, and direct, indirect, or quoted threats. Keep the separate challenge fixtures for release checks. Evaluation stays out of the review queue and match counts. [Desktop evaluation examples](../../backend/src/main/resources/moderation/filter-evaluation.json) · [Held-out challenge examples](../../scripts/fixtures/moderation-text-challenge.json)

Edits, including **Remove from draft**, take effect when you choose **Activate draft**. Activation clears the publication rules cache and notifies the other API replicas. A replica that misses the notification checks PostgreSQL on its next publication after the refresh interval, five seconds by default. Keep up to 32 rules, each with a name of at most 60 UTF-16 code units and at most 128 phrases of up to 120 UTF-16 code units, with at most 256 phrases across the ruleset. The API wire validator, browser form, and desktop editor use the same length units. If another session changes the rules, refresh the active revision before applying your draft. **Load previous as draft** opens the preceding rules. Activate that draft to restore those rules for future submissions. Existing observations and open review cases keep their original evidence.

The owner API activates a draft with `PUT /v1/moderation/rules`. Send the current `expectedRevision` and the complete `rules` list with each rule's `mode`. The OpenAPI values for Disabled, Evaluation, and Enabled are `OFF`, `COUNT`, and `FLAG`. The API, browser form, and publication services use the generated rule types for modes and surfaces. [OpenAPI contract](../../backend/openapi/openapi.yaml)

PostgreSQL stores each ruleset revision as JSONB using the same generated rule model. The service derives the response's matching strategy from the rule ID and compiles normalized phrases for the publication cache.

Match counts show current recorded round and public-template observations from the last seven days. Edits replace the observation for an item. The case view shows which rules matched and which revision produced the finding. Keep using the separate reporting flow for issues that require context, such as a photo shared without permission.


## Appeals and incomplete checks

Creators see the policy reason in Activity and under **Settings → Moderation decisions**. They have 90 days to request review and can include an explanation. On the private moderation host, open **Appeals**, select the decision, and inspect the reviewed revision. Opening photo evidence records reviewer access. Enter a reason the creator can understand, then uphold or overturn the removal. An overturned decision lifts that hold. Voting resumes for eligible participants until the original deadline. Deleted content and separately held content stay unavailable.

The same page lists checks that exhausted their retries. Correct the provider or storage failure and retry the check. The worker claims it again from the primary.
