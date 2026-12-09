# GDPR access and erasure requests

## Download first

1. In the app, open **Profile → Settings and privacy → Download my data**. The app verifies a fresh code sent to the account’s verified email address, then calls `POST /v1/me/data-export`. **Preparing** covers both generation and review. A repeat submission returns the same active request, including after a lost response.
2. PostgreSQL queues the request. Spring builds a snapshot of selected application records, packages an offline ZIP and uploads it to a private export bucket at the configured S3 endpoint. The app remains usable while the request is queued.
3. An allowlisted moderator with MFA lists candidates at `GET /v1/moderation/data-exports`, downloads the exact candidate at `GET /v1/moderation/data-exports/{id}`, and reviews ownership, completeness and third-party information. Approve with `POST /v1/moderation/data-exports/{id}` and `{"decision":"APPROVE"}`. Use `{"decision":"REFER_TO_SUPPORT"}` if disclosure needs additional records, manual redaction or a different delivery arrangement. Delete any working copy from the review device after the review.
4. Approval creates one Activity item and queues a ready email through SMTP. Settings and Activity show the status. Open the link in the ready email on your phone, sign in to the requesting account and select **Download ZIP**. The private download API requires both the signed-in owner and the secret from the email. You can reopen the same link to retry a transfer. The link expires 72 hours after approval, and erasure revokes it immediately.
5. To request a new snapshot after expiry or an exhausted infrastructure retry, return to **Download my data**. Each account can start up to **two new self-service exports in a rolling seven days** with one active at a time. If both slots are used, the screen shows the next eligible time and offers support. The API returns `429 DATA_EXPORT_LIMIT` and `Retry-After` if a submission reaches the cap.

The sender looks up the current email in Kratos, checks that the current address is verified, then rechecks the export claim, expiry and account before sending. If the current address is unverified, the Activity item stays visible and the app prompts the owner to verify their email. The worker retries delivery while the ZIP is available. If delivery still fails, direct the owner to the privacy contact. Use the most recent ready email if a delivery retry generates a new link. The database holds only a hash of the download secret. The link carries the secret in its fragment so the initial web request omits it. Keep SMTP click tracking off for ready email links.

[API contract](../../backend/openapi/openapi.yaml) · [Storage and SMTP configuration](../configuration.md#reviewing-personal-data-exports)

## ZIP format and scope

Extract the ZIP and open **index.html**. The summary works offline and groups records under labelled fields that wrap on a phone. Jump links lead to sections with records. The snapshot time is in UTC.

| File | Contents |
| --- | --- |
| `index.html` | Readable summary with links to the data files and photos. **0 out of 5** is a submitted answer. **No ballot submitted** appears on an unanswered invitation. |
| `personal-data.json` | UTF-8 data grouped by section. Use it for exact text and values. |
| `votes.csv` | One answer per row with the question position, score, scale and submission time. Formula-like text is escaped for spreadsheets. |
| `media/*.jpg` | Retained approved uploads owned by the account, under relative paths listed in the data. |
| `manifest.json` | Format version, snapshot time, scope and paths to the payload files. |

The ZIP covers selected profile, terms, round, invitation, vote, relationship, template, Activity, preference and consent records, linked analytics events and retained approved uploads. Template interactions include favourites added independently of a save. Support reviews access to additional personal data, including relevant support and moderation records, provider sign-in history, diagnostics and the parts of shared records that can be disclosed. Review third-party privacy and redactions for each case. The processing information supplied for a formal access request also covers purposes, recipients, retention and the other applicable items in Article 15. [GDPR Article 15](https://eur-lex.europa.eu/eli/reg/2016/679/oj/eng) · [EDPB access guidance](https://www.edpb.europa.eu/our-work-tools/our-documents/guidelines/guidelines-012022-data-subject-rights-right-access_en)

## Keep export load bounded

The standalone privacy worker runs in two roles. The archive role uses one scheduler thread in its own process. The maintenance role handles erasure, email and cleanup. The API can host the schedulers while the workers are unconfigured. A PostgreSQL lease admits one archive build across schedulers, with at least one minute between a completed attempt and the next claim. The ten-minute lease expires after an interrupted build. Only the current build may publish a candidate. The archive worker polls every minute by default and can start up to three attempts, including interrupted builds. The maintenance worker clears the previous attempt's S3 object before the archive worker starts fresh. Infrastructure failures that exhaust retries and jobs that wait more than 72 hours release the active slot. Archives that exceed export limits and candidates that go 72 hours without review go to support. [Worker setup, recovery and monitoring](privacy-worker.md)

Generation uses a read-only, 30-second database snapshot transaction with a two-second limit per statement and a 250 ms lock timeout. The snapshot caps each section at 5,000 rows, disables parallel database query workers and uses 2 MiB of work memory per query operation. The compressed ZIP is capped at 64 MiB and uses fast ZIP compression. The snapshot includes the photo storage variant, so ZIP creation streams each photo directly without a database lookup per photo. Each replica removes its temporary ZIP after a build and sweeps export ZIPs older than the build lease at startup and once a minute. Storage and SMTP run outside database transactions. Export maintenance updates or removes up to 50 queue rows per statement and attempts up to two S3 object removals per pass. Each replica allows two simultaneous ZIP transfers across user downloads and moderator previews, with one active transfer per account on that replica. ZIP responses disable Nginx response buffering. A busy response is `429 DATA_EXPORT_TRANSFERS_BUSY` with a five-second `Retry-After`. The app keeps the ready download available for retry. Monitor queue age and provider failures before enabling exports or increasing throughput. The download screen polls only while preparing and refreshes on foreground or at an expiry or eligibility deadline.

For an operator queue check on the primary, use counts and age only. Compare ordinary API latency with the export queue idle and while it generates a representative archive on the target placement.

```sql
select state, count(*) as requests, now() - min(requested_at) as oldest_request_age
from data_exports
where state in ('QUEUED', 'REVIEW', 'CONTACT_SUPPORT')
group by state;
```

Keep the Hetzner export bucket private, unversioned and outside backups. Configure seven-day lifecycle expiry as a fallback to the maintenance worker's cleanup. The lifecycle fallback is independent of the user’s 72-hour download window. [Hetzner lifecycle rules](https://docs.hetzner.com/storage/object-storage/howto-protect-objects/manage-lifecycle/) · [Export worker](../../privacy-jobs/src/main/java/app/howuliking/DataExportJobs.java)

On the invited workstation, the private origin routes UUID-named ZIPs in the `privacy-exports` SeaweedFS bucket. Use bucket-scoped read and write permissions for the API, and keep the photo backup scoped to the `photos` bucket. Check the expiration rule and confirm the public API and auth hosts deny direct bucket access.

## Delete after saving

1. After saving the ZIP, open **Settings and privacy → Delete account**. The screen offers to download first. The user can also delete immediately, including while an export is preparing or awaiting review.
2. Verify a fresh email code and confirm deletion. `DELETE /v1/me` accepts one erasure per account. The database transaction immediately revokes account and export access, removes linked live records and refreshes affected round summaries in one set-based call. The same transaction removes queued export email eligibility. The privacy scheduler removes owned photos in groups of eight and waits for staging and export cleanup. It then verifies and temporarily saves the current address before removing the Kratos identity. Reconcile mirrored Umami data separately.
3. After cleanup finishes, the mail worker sends the account-deletion receipt. It retries every 30 minutes for up to 72 hours and clears the address after SMTP acceptance or expiry. The email describes live app deletion and backup retention. If there is no verified address, continue through the existing support process.
4. When handling erasure through support, verify the requester and use the existing moderator erasure procedure. Check provider cleanup and grant withdrawal as applicable. The app removes its temporary ZIP after the share sheet closes or the transfer fails, and clears interrupted transfers from its cache at app launch. Users manage any copies they saved. Apply completed erasures before reopening traffic after a backup restore.

[Erasure service and retention](../adr/done/0007-relational-integrity-and-deletion.md) · [Support and moderation](../../README.md#support-and-moderation) · [Umami restore](umami.md#backup-and-restore-rehearsal)

## Formal requests and operational checks

Use the privacy contact in the app or on `/privacy` when someone cannot sign in, reaches the self-service limit, requests additional records, or needs another accessible delivery method. Record the original receipt time, verification, scope, substantive response and fulfillment in the existing support process. Continue from the original receipt date when the app refers a request to support. The Article 12 deadline is ordinarily one month from receipt. The self-service quota is a workload limit. Receipt and assessment of a formal request go through support, where any decision under Article 12(5) requires its own assessment and rationale. [GDPR Article 12](https://eur-lex.europa.eu/eli/reg/2016/679/oj/eng) · [EDPB access guidance](https://www.edpb.europa.eu/our-work-tools/our-documents/guidelines/guidelines-012022-data-subject-rights-right-access_en)

Ask for the request reference shown on **Download my data** to locate the referral after verifying the requester. List referrals with `GET /v1/moderation/data-exports?referrals=true`. When it is appropriate to reopen self-service, post `{"decision":"ALLOW_RETRY"}` to the referred request. This closes the referral, records the operator and time, and frees the active request slot. The original request still counts toward the rolling quota. The owner can tap **Check status** to see whether they can request another copy.

Rehearse with `./scripts/dev backend:verify -Dtest=DataExportFlowTest,DataExportTemporaryFilesTest`. Open the owner’s ZIP, compare HTML, JSON and CSV, and verify that the other account cannot access it. Check approvals and referral resolution, a changed verified address, an unverified address, Activity without the email secret, the quota, competing builds and transfers, interrupted build cleanup, and deletion between email claim and send. Before enabling for real accounts, repeat with a fresh signed app, the intended Hetzner bucket and SMTP provider. Open a received email link while signed out on both platforms and verify that it survives sign-in and that a transfer can be retried. Rehearse restore with synthetic accounts and the applicable deletion records. [Mock request tests](../../backend/src/test/java/app/howuliking/DataExportFlowTest.java)

## How other apps handle it

| App | Documented approach |
| --- | --- |
| Discord | Verified email, one request in progress, email delivery, and cancellation if the account is deleted before delivery. [Requesting a copy](https://support.discord.com/hc/en-us/articles/360004027692-Requesting-a-Copy-of-your-Data) |
| ChatGPT | One pending export, a link sent by email or SMS with a 24-hour window for settings exports, sign-in to the requesting account, a local HTML viewer and a separate privacy portal. [Export help](https://help.openai.com/en/articles/7260999-exporting-your-chatgpt-history-and-data) |
| X | Identity check, email and in-app notification, and a browser-readable archive alongside machine-readable files. [Accessing X data](https://help.x.com/en/managing-your-account/accessing-your-x-data) |
| Reddit | Signs the user in for web intake, notifies their inbox when ready, and gives people who have lost account access an email route. [Requesting Reddit data](https://support.reddithelp.com/hc/en-us/articles/360043048352-How-do-I-request-a-copy-of-my-Reddit-data-and-information) |

One active request, a verified download path and a separate support route follow these examples. The two-per-week allowance is our operating limit and leaves room to replace an expired copy.
