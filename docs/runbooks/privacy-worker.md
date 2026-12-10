# GDPR workers

The API requires a signed-in account and a freshly verified email code before committing a job to PostgreSQL. It also serves completed downloads. The API and worker use the same job records and queue operations from [privacy-jobs](../../privacy-jobs/pom.xml). Worker instances connect through the application's PgDog pool, with one scheduler thread and a limit of two database connections each.

[privacy-worker](../../privacy-worker/pom.xml) builds an executable Spring Boot JAR in the same Maven project as the notification service. Build it with `backend/mvnw -pl privacy-worker -am package` or build the `privacy-worker` Docker target. That image starts the worker directly and exposes only health and authenticated metrics. The same image runs in two roles. The archive role polls once a minute and builds one ZIP at a time. The maintenance role checks for deletion every 10 seconds by default and handles email and cleanup.

For a transferable native K3s backend bundle, use `scripts/workstation-images build --with-privacy-worker DIRECTORY`. The bundle imports one worker image for both roles and supplies its digest in the Helm values. For an existing site, set `production.privacyWorkerImage` to its immutable digest and keep that pin across API-only releases. The chart starts both private worker roles and disables privacy scheduling on the API. A production chart with no worker image explicitly enables the legacy API scheduler for rollback. Both local Compose and the host API workflow start the separate workers. If the private origin uses a site CA, set `production.privacyWorkerCaConfigMap` to the ConfigMap containing the CA in `root.crt`.

PostgreSQL stores request state, leases, retry times, attempted archive object keys and mail receipts. A worker rollout gives an active task up to four minutes to finish. After a sudden exit, the maintenance worker removes the abandoned object once its ten-minute lease expires. A replacement archive worker then starts a fresh attempt with a new object key. Interrupted attempts count toward the three-attempt limit. Deletion resumes from the last committed batch. SMTP delivery can repeat if a worker stops after relay acceptance and before saving the receipt.

The maintenance worker claims up to two expired archive objects together and acknowledges successful removals in a single database operation. It also acknowledges cleaned staging objects in one operation per batch. Storage calls run outside database transactions. A failed removal keeps its claim and retry time so the next pass can finish it.

## Monitor the workers

The **GDPR workers** dashboard shows scrape health, the age of the last successful database check, queue counts and ages, job outcomes and poll duration. The workers sample aggregate queue state in the background. Prometheus scrapes those cached samples with the configured bearer token. Logs retain only allowlisted signals, and job traces use fixed operation names.

Alerts cover a missing worker, a stale queue snapshot, recurring failures, and work waiting more than 30 minutes for an archive, one hour for erasure or two hours for email. Check the matching queue and worker status before retrying an operation.

Check that both worker deployments are ready and that the API scheduler is disabled after rollout. To reverse the split, restore the API scheduler before removing the workers. Use disposable storage, PostgreSQL and a mail sink to test requests and receipts.
