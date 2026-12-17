# GDPR access and erasure requests

## Download first

1. In the app, open **Profile → Settings and privacy → Download my data**. Choose **Request download** and enter the code from **Your GDPR data download code for how u liking?**. After this fresh verification the app calls `POST /v1/me/data-export`. A new request queues a receipt email with the request reference and a link to contact support if the account holder did not make the request. A repeat submission returns the same active request, including after a lost response.
2. PostgreSQL queues the request. The worker snapshots the account’s selected records, builds the offline ZIP and uploads it to a private export bucket. Once the upload completes, the worker marks the export ready, creates one Activity item and queues the ready email. The app remains usable while the worker prepares the export.
3. Open the link in the ready email on your phone, sign in to the requesting account and select **Download ZIP**. The private download API requires both the signed-in owner and the secret from the email. You can reopen the same link to retry a transfer. If the email is missing, use **Resend download email**. A resend uses the same archive, keeps its expiry and leaves the new-request quota available. Links expire 72 hours after the archive is ready. The ready notification disappears from Activity as soon as the export expires or is revoked, even before cleanup runs. Account erasure and verified support revocation disable all links for the affected export.
4. To request a new snapshot after expiry or an exhausted infrastructure retry, return to **Download my data**. Each account can start up to **two new self-service exports in a rolling seven days** with one active at a time. If both slots are used, the screen shows the next eligible time and offers support. The API returns `429 DATA_EXPORT_LIMIT` and `Retry-After` if a submission reaches the cap.

The sender looks up the current verified address in Kratos and checks the account and mail claim before sending either message. It attempts the receipt first, with retries for up to 15 minutes from the request. The ready email can go out after that window and any active receipt claim has ended. If the current address is unverified, the Activity item stays visible and the app prompts the owner to verify their email. The worker retries the ready email while the ZIP is available. Earlier links remain valid through the same export expiry. The database stores hashes of download secrets. The link carries its secret in the fragment so the initial web request omits it. Keep SMTP click tracking off for ready email links.

On the invited workstation, open **Moderation → GDPR → Exports** and look up the reference from **Download my data**. The browser console uses Cloudflare Access. The private desktop reports desk uses the standard Kratos sign-in email. The timeline shows the request, receipt, ZIP preparation, ready email, first signed-in link open and completed server transfers. Use the recorded stage and retry time to distinguish a build failure, email retry or unverified address. An SMTP acceptance records the handoff to the mail server. A completed transfer records the bytes sent by the API before the app offers to save or share the ZIP.

[API contract](../../backend/openapi/openapi.yaml) · [Storage and SMTP configuration](../configuration.md#personal-data-exports)

The browser GDPR console opens on **Needs attention**, with overdue support cases, export failures, email issues and support referrals. **Exports** includes routine requests and exact reference lookup. Expand **Request timeline** for delivery events and download activity. The support case shows the current response target and the outcomes available at its present stage.

## ZIP format and scope

New archives show inactive invitations as `INACTIVE` and omit the time of a private block. A sender sees a declined request when the recipient declines and blocks. Previously generated ZIPs keep their original contents until expiry.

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

The standalone privacy worker runs in two roles. The archive role uses one scheduler thread in its own process. The maintenance role handles erasure, email and cleanup. The API can host the schedulers while the workers are unconfigured. A PostgreSQL lease admits one archive build across schedulers, with at least one minute between a completed attempt and the next claim. The ten-minute lease expires after an interrupted build. Only the current build may publish the ZIP. The archive worker polls every minute by default and can start up to three attempts, including interrupted builds. The maintenance worker clears the previous attempt's S3 object before the archive worker starts fresh. Infrastructure failures that exhaust retries and jobs that wait more than 72 hours release the active slot. Archives that exceed export limits go to support. During an upgrade, maintenance automatically publishes still-available archives held in the former review queue. [Worker setup, recovery and monitoring](gdpr-requests.md#gdpr-workers)

Generation reads a 30-second repeatable-read snapshot on the primary. It uses a read/write transaction for PgDog routing with a two-second limit per statement and a 250 ms lock timeout. The snapshot caps each section at 5,000 rows, disables parallel database query workers and uses 2 MiB of work memory per query operation. The compressed ZIP is capped at 64 MiB and uses fast ZIP compression. The snapshot includes the photo storage variant, so ZIP creation streams each photo directly without a database lookup per photo. Each replica removes its temporary ZIP after a build and sweeps export ZIPs older than the build lease at startup and once a minute. Storage and SMTP run outside database transactions. Export maintenance updates or removes up to 50 queue rows per statement and attempts up to two S3 object removals per pass. Each replica allows two simultaneous ZIP downloads, with one active transfer per account on that replica. ZIP responses disable Nginx response buffering. A busy response is `429 DATA_EXPORT_TRANSFERS_BUSY` with a five-second `Retry-After`. The app keeps the ready download available for retry. Monitor queue age and provider failures before enabling exports or increasing throughput. The download screen polls only while preparing and refreshes on foreground or at an expiry or eligibility deadline.

For an operator queue check on the primary, use counts and age only. Compare ordinary API latency with the export queue idle and while it generates a representative archive on the target placement.

```sql
select state, count(*) as requests, now() - min(requested_at) as oldest_request_age
from data_exports
where state in ('QUEUED', 'READY', 'CONTACT_SUPPORT')
group by state;
```

Keep the Hetzner export bucket private, unversioned and outside backups. Configure seven-day lifecycle expiry as a fallback to the maintenance worker's cleanup. The lifecycle fallback is independent of the user’s 72-hour download window. [Hetzner lifecycle rules](https://docs.hetzner.com/storage/object-storage/howto-protect-objects/manage-lifecycle/) · [Export worker](../../privacy-jobs/src/main/java/app/howuliking/DataExportJobs.java)

On the invited workstation, the private origin routes UUID-named ZIPs in the `privacy-exports` SeaweedFS bucket. Use bucket-scoped read and write permissions for the API, and keep the photo backup scoped to the `photos` bucket. Check the expiration rule and confirm the public API and auth hosts deny direct bucket access.

## Delete after saving

1. After saving the ZIP, open **Settings and privacy → Delete account**. The screen offers to download first. The user can also delete immediately, including while an export is preparing.
2. Verify a fresh email code and confirm deletion. `DELETE /v1/me` accepts one erasure per account. The database transaction immediately revokes account and export access, removes linked live records and refreshes affected round summaries in one set-based call. The same transaction removes queued export email eligibility. The privacy scheduler removes owned photos in groups of eight and waits for staging and export cleanup. It then verifies and temporarily saves the current address before removing the Kratos identity. Reconcile mirrored Umami data separately.
3. After cleanup finishes, the mail worker sends the account-deletion receipt. It retries every 30 minutes for up to 72 hours and clears the address after SMTP acceptance or expiry. The email describes live app deletion and backup retention. If there is no verified address, continue through the existing support process.
4. When handling erasure through support, verify the requester and use the existing moderator erasure procedure. Check provider cleanup and grant withdrawal as applicable. The app removes its temporary ZIP after the share sheet closes or the transfer fails, and clears interrupted transfers from its cache at app launch. Users manage any copies they saved. Apply completed erasures before reopening traffic after a backup restore.

[Erasure service and retention](../adr/done/0007-relational-integrity-and-deletion.md) · [Support and moderation](releases.md#support-and-moderation) · [Umami restore](umami.md#backup-and-restore-rehearsal)

## Formal requests and operational checks

Use the privacy contact in the app or on `/privacy` when someone cannot sign in, reaches the self-service limit, requests additional records, or needs another accessible delivery method. Receive requests through the published support channels and continue from the original receipt date when the app refers a request. The self-service quota is a workload limit. A decision under Article 12(5) requires an individual assessment and rationale. [GDPR Article 12](https://eur-lex.europa.eu/eli/reg/2016/679/oj/eng) · [EDPB access guidance](https://www.edpb.europa.eu/documents/guideline/guidelines-012022-on-data-subject-rights-right-of-access_en)

1. In **Moderation → GDPR → Support cases**, record the request type, channel and original receipt date. Link an export or erasure reference when available, or record the identifier from the secure support system. Keep correspondence, verification material, data copies and reasons for the response in that system under the support retention policy. The GDPR console keeps the references and recorded steps.
2. Verify the requester through the signed-in account or the approved support verification process. Record the method and time. For a reported unexpected export, use **Revoke export** after verifying the account against the linked request. Check the revocation record and respond through the original case. A revoked ZIP becomes inaccessible and enters storage cleanup.
3. Work from the displayed response target and the request's scope. The console uses the original Amsterdam receipt date plus one calendar month. Record any applicable calendar or identity-verification timing adjustment in the original support case. An access response can require records or processing information beyond the self-service ZIP. Check applicable limitations and the privacy of other people before disclosure. If an extension is necessary because of complexity or request volume, notify the requester within the original period, include the reason, then record the notification and new target. [GDPR Articles 12 and 15](https://eur-lex.europa.eu/eli/reg/2016/679/oj/eng) · [EDPB access guidance, §§157–162](https://www.edpb.europa.eu/system/files/documents/2023-04/edpb_guidelines_202201_data_subject_rights_access_v2_en.pdf#page=50)
4. Send the substantive response through the secure support channel. For a partial response or a refusal, record the basis and provide the applicable complaint and remedy information. Record the response date and close the case after responding. For an erasure request, use **Account erasure** to check database cleanup, live-app completion and queued or accepted receipt before recording the outcome. The existing verified erasure procedure initiates the deletion.

The case remains available independently of export cleanup. The console retains closed case metadata for 90 days by default and leaves open cases in the queue. Set `RATING_GDPR_SUPPORT_CASE_RETENTION_DAYS` to match the approved retention policy for console metadata. Keep the substantive record in the secure support system under its own retention policy.

**Needs attention** links to unexpected exports, overdue requests, today’s deadlines and the next seven days. Search **Support cases** by exact ticket before intake. An open incident for the same export or an open ticket for the same request type blocks duplicate intake. **Intake corrections** records the previous values and a reference to the correction ticket. A changed receipt date recalculates the response target and is locked after an extension. An unknown export requires a matching reference before verification. Correct it before verifying or escalate through support. Once matched, the case keeps the match record after normal export cleanup.

Verify the requester before acting on a referral. In the private desktop client, open **Export referrals**, complete the authenticator check if prompted, match the reference, then choose **Allow self-service retry**. This closes the referral and lets the requester start again in the app. It sends no archive. The browser console cannot authorize this action. Use an allowlisted operator JWT with MFA to list referrals at `GET /v1/moderation/data-exports`. When it is appropriate to reopen self-service, post `{"decision":"ALLOW_RETRY"}` to `/v1/moderation/data-exports/{id}`. This closes the referral, records the operator and time, and frees the active request slot. The original request still counts toward the rolling quota. The owner can tap **Check status** to see whether they can request another copy.

Rehearse with `./scripts/dev backend:verify -Dtest=DataExportFlowTest,DataExportTemporaryFilesTest,GdprSupportCasesTest,OwnerModerationTest`. Open the owner’s ZIP, compare HTML, JSON and CSV, and verify that another account cannot access it. Check receipt and ready delivery, resend and older links, referral resolution, a changed or unverified address, interrupted builds and transfers, and erasure or revocation before mail send. For rollout, use a synthetic account, both signed apps, the intended bucket and the target SMTP provider. Receive both messages, open the ready link while signed out, switch to the requesting account, retry a transfer, and verify the timeline and support case actions. Rehearse restore with synthetic accounts and the applicable deletion records. [Mock request tests](../../backend/src/test/java/app/howuliking/DataExportFlowTest.java)

## How other apps handle it

| App | Documented approach |
| --- | --- |
| Discord | Verified email, one request in progress, email delivery, and cancellation if the account is deleted before delivery. [Requesting a copy](https://support.discord.com/hc/en-us/articles/360004027692-Requesting-a-Copy-of-your-Data) |
| ChatGPT | One pending export, a link sent by email or SMS with a 24-hour window for settings exports, sign-in to the requesting account, a local HTML viewer and a separate privacy portal. [Export help](https://help.openai.com/en/articles/7260999-exporting-your-chatgpt-history-and-data) |
| X | Identity check, email and in-app notification, and a browser-readable archive alongside machine-readable files. [Accessing X data](https://help.x.com/en/managing-your-account/accessing-your-x-data) |
| Reddit | Signs the user in for web intake, notifies their inbox when ready, and gives people who have lost account access an email route. [Requesting Reddit data](https://support.reddithelp.com/hc/en-us/articles/360043048352-How-do-I-request-a-copy-of-my-Reddit-data-and-information) |

One active request, a verified download path and a separate support route follow these examples. The two-per-week allowance is our operating limit and leaves room to replace an expired copy.

## GDPR workers

Set `RATING_AUTH_ADMIN_URL` on every process running privacy maintenance, including the API when it hosts the scheduler. Maintenance refuses to start with a blank URL because account erasure must delete the identity before recording completion. Keep identity credentials off the archive-only worker with `RATING_PRIVACY_MAINTENANCE_ENABLED=false`.

The API requires a signed-in account and a freshly verified email code before committing a job to PostgreSQL. It also serves completed downloads. The API and worker use the same job records and queue operations from [privacy-jobs](../../privacy-jobs/pom.xml). Worker instances connect through the application's PgDog pool, with one scheduler thread and a limit of two database connections each.

[privacy-worker](../../privacy-worker/pom.xml) builds an executable Spring Boot JAR in the same Maven project as the notification service. Build it with `backend/mvnw -pl privacy-worker -am package` or build the `privacy-worker` Docker target. That image starts the worker directly and exposes only health and authenticated metrics. The same image runs in two roles. The archive role polls once a minute and builds one ZIP at a time. The maintenance role checks for deletion every 10 seconds by default and handles email and cleanup.

For a transferable native K3s backend bundle, use `scripts/workstation-images build --with-privacy-worker DIRECTORY`. The bundle imports one worker image for both roles and supplies its digest in the Helm values. For an existing site, set `production.privacyWorkerImage` to its immutable digest and keep that pin across API-only releases. The chart starts both private worker roles and disables privacy scheduling on the API. A production chart with no worker image explicitly enables the legacy API scheduler for rollback. Both local Compose and the host API workflow start the separate workers. If the private origin uses a site CA, set `production.privacyWorkerCaConfigMap` to the ConfigMap containing the CA in `root.crt`.

PostgreSQL stores request state, leases, retry times, attempted archive object keys and mail receipts. A worker rollout gives an active task up to four minutes to finish. After a sudden exit, the maintenance worker removes the abandoned object once its ten-minute lease expires. A replacement archive worker then starts a fresh attempt with a new object key. Interrupted attempts count toward the three-attempt limit. Deletion resumes from the last committed batch. SMTP delivery can repeat if a worker stops after relay acceptance and before saving the receipt.

The maintenance worker claims up to two expired archive objects together and acknowledges successful removals in a single database operation. It also acknowledges cleaned staging objects in one operation per batch. Storage calls run outside database transactions. A failed removal keeps its claim and retry time so the next pass can finish it.

### Monitor the workers

The **Background jobs → GDPR workers** section shows scrape health, the age of the last successful database check, queue counts and ages, job outcomes and poll duration. The workers sample aggregate queue state in the background. Prometheus scrapes those cached samples with the configured bearer token. Logs retain only allowlisted signals, and job traces use fixed operation names.

Alerts cover a missing worker, a stale queue snapshot, recurring failures, and work waiting more than 30 minutes for an archive, one hour for erasure or two hours for email. Check the matching queue and worker status before retrying an operation.

Check that both worker deployments are ready and that the API scheduler is disabled after rollout. To reverse the split, restore the API scheduler before removing the workers. Use disposable storage, PostgreSQL and a mail sink to test requests and receipts.
